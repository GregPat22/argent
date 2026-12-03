// The roadmap card's repository reads (spec 0020, "Roadmap file rules"): the
// listing of candidate files at a workspace's base commit, the stored choice
// per repository and the chosen file's blob at the base. Everything is read
// from Git objects named by the recorded base, through Argent's hook-free Git
// commands with fixed bounds. The file is untrusted text for display: it is
// never executed, never obeyed, never sent to an agent and decides nothing.
import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  readAtBase,
  type BaseReader,
  type DirectoryIdentity,
} from "./base-commit.js";
import { DomainError } from "./domain.js";
import type { Store } from "./store.js";

export const ROADMAP_LIMITS = Object.freeze({
  /** The largest file offered, read or shown. */
  fileBytes: 256 << 10,
  /** The most candidates one listing offers. */
  entries: 500,
  /** The longest path offered, in UTF-8 bytes. */
  pathBytes: 1024,
  /** The base tree's whole recursive listing. */
  listingBytes: 8 << 20,
  timeoutMs: 10000,
});
export const ROADMAP_SUGGESTION = "ROADMAP.md";
const EXTENSION = /\.(?:md|markdown|txt)$/i;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const REGULAR = ["100644", "100755"];

export interface RoadmapCandidate {
  path: string;
  size: number;
}
export interface RoadmapCandidates {
  kind: "roadmap-candidates";
  workspaceId: string;
  baseSha: string;
  entries: RoadmapCandidate[];
  /** More files qualified than one listing offers. */
  truncated: boolean;
}

/** Why a chosen file could not be shown. */
export type RoadmapRefusal =
  "too-large" | "not-utf8" | "link" | "submodule" | "directory";
export type RoadmapFile =
  | { path: string; state: "absent" }
  | { path: string; state: "refused"; reason: RoadmapRefusal }
  | { path: string; state: "read"; text: string };

export interface RoadmapReading {
  kind: "workspace-roadmap";
  workspaceId: string;
  baseSha: string;
  choice: { path: string; chosenAt: number } | null;
  /** A root ROADMAP.md that can be followed, offered only while nothing is chosen. */
  suggestion: string | null;
  /** The chosen file at the base; null while nothing is chosen. */
  file: RoadmapFile | null;
  /** Shown as written; nothing here was checked by Argent. */
  checked: false;
}

const unsafe = () =>
  new DomainError(409, "The roadmap file's source is unsafe or changed");
const corrupt = () => new DomainError(409, "Invalid stored roadmap choice");
const options = {
  textBytes: 64 << 10,
  timeoutMs: ROADMAP_LIMITS.timeoutMs,
  timedOut: () => new DomainError(408, "Reading the roadmap file timed out"),
  unsafe,
};

/**
 * A name the listing may offer: a relative path of plain parts, valid
 * UTF-8 in composed (NFC) form, within the path bound, ending in .md,
 * .markdown or .txt, with no control, format, line-separator or
 * default-ignorable character (zero-width, bidirectional, soft hyphen,
 * variation selector, filler, tag) that could hide inside a name. Letters
 * that merely look alike in different scripts are still allowed.
 */
export function roadmapName(path: unknown): path is string {
  return (
    typeof path === "string" &&
    path.length > 0 &&
    Buffer.byteLength(path) <= ROADMAP_LIMITS.pathBytes &&
    !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u.test(path) &&
    // A lone surrogate has no UTF-8 form: it would not survive a round trip.
    Buffer.from(path).toString("utf8") === path &&
    // One spelling per name: a decomposed é would show like a composed one,
    // and Git on macOS composes the name it is asked for.
    path.normalize("NFC") === path &&
    !path.startsWith("/") &&
    path
      .split("/")
      .every(
        (part) =>
          part !== "" &&
          part !== "." &&
          part !== ".." &&
          part.toLowerCase() !== ".git",
      ) &&
    EXTENSION.test(path)
  );
}

/** Root first, then by depth, then by path in code-unit order. */
function order(a: RoadmapCandidate, b: RoadmapCandidate): number {
  const depth = a.path.split("/").length - b.path.split("/").length;
  return depth || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

async function candidates(
  base: BaseReader,
): Promise<{ entries: RoadmapCandidate[]; truncated: boolean }> {
  let listed;
  try {
    listed = await base.list(ROADMAP_LIMITS.listingBytes);
  } catch (error) {
    if (error instanceof DomainError && error.message === "Git ls-tree failed")
      throw new DomainError(
        413,
        "The file list at the base commit is over its bound or could not be read",
      );
    throw error;
  }
  const eligible = listed
    .filter(
      (entry) =>
        entry.type === "blob" &&
        REGULAR.includes(entry.mode) &&
        entry.size !== null &&
        entry.size <= ROADMAP_LIMITS.fileBytes &&
        roadmapName(entry.path),
    )
    .map((entry) => ({ path: entry.path, size: entry.size! }))
    .sort(order);
  return {
    entries: eligible.slice(0, ROADMAP_LIMITS.entries),
    truncated: eligible.length > ROADMAP_LIMITS.entries,
  };
}

/** The repository as the command approval identifies it: its Git common directory. */
export function roadmapRepositoryKey(repository: DirectoryIdentity): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        "argent-roadmap-repository-v1",
        repository.path,
        repository.device,
        repository.inode,
      ]),
    )
    .digest("hex");
}

class TooLarge extends Error {}

async function fileAtBase(
  base: BaseReader,
  path: string,
): Promise<RoadmapFile> {
  const entry = await base.entry(path);
  if (!entry) return { path, state: "absent" };
  if (entry.type === "tree")
    return { path, state: "refused", reason: "directory" };
  if (entry.type === "commit")
    return { path, state: "refused", reason: "submodule" };
  if (!REGULAR.includes(entry.mode))
    return { path, state: "refused", reason: "link" };
  let bytes: Buffer;
  try {
    bytes = await base.blob(entry.oid, ROADMAP_LIMITS.fileBytes, () => {
      throw new TooLarge();
    });
  } catch (error) {
    if (error instanceof TooLarge)
      return { path, state: "refused", reason: "too-large" };
    throw error;
  }
  try {
    return {
      path,
      state: "read",
      text: new TextDecoder("utf8", { fatal: true, ignoreBOM: false }).decode(
        bytes,
      ),
    };
  } catch {
    return { path, state: "refused", reason: "not-utf8" };
  }
}

async function suggestion(base: BaseReader): Promise<string | null> {
  const entry = await base.entry(ROADMAP_SUGGESTION, true);
  // Offered only when Choose… would list it too.
  return entry &&
    entry.type === "blob" &&
    REGULAR.includes(entry.mode) &&
    entry.size !== null &&
    entry.size <= ROADMAP_LIMITS.fileBytes
    ? ROADMAP_SUGGESTION
    : null;
}

type Choice = { path: string; chosenAt: number };

/** The chosen roadmap file per repository; a preference, never a permission. */
export class RoadmapChoiceStore {
  constructor(private readonly db: DatabaseSync) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const version = db
        .prepare(
          "SELECT version FROM schema_versions WHERE component = 'roadmap-choices'",
        )
        .get();
      if (version && version.version !== 1)
        throw new Error("Unsupported roadmap choice schema");
      db.exec(`
        CREATE TABLE IF NOT EXISTS roadmap_choices (
          repository_key TEXT PRIMARY KEY,
          path TEXT NOT NULL,
          workspace_id TEXT NOT NULL REFERENCES local_worktrees(workspace_id),
          chosen_at INTEGER NOT NULL
        ) STRICT;
      `);
      db.prepare(
        "INSERT INTO schema_versions (component,version) VALUES ('roadmap-choices',1) ON CONFLICT(component) DO NOTHING",
      ).run();
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  get(repositoryKey: string): Choice | null {
    const row = this.db
      .prepare(
        "SELECT path, chosen_at FROM roadmap_choices WHERE repository_key = ?",
      )
      .get(repositoryKey);
    if (!row) return null;
    // A stored path is checked again before Git sees it.
    if (
      !roadmapName(row.path) ||
      typeof row.chosen_at !== "number" ||
      !Number.isSafeInteger(row.chosen_at) ||
      row.chosen_at < 0
    )
      throw corrupt();
    return { path: row.path, chosenAt: row.chosen_at };
  }

  set(
    repositoryKey: string,
    path: string,
    workspaceId: string,
    chosenAt: number,
  ): Choice {
    if (!roadmapName(path) || !UUID.test(workspaceId)) throw corrupt();
    this.db
      .prepare(
        `INSERT INTO roadmap_choices (repository_key, path, workspace_id, chosen_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(repository_key) DO UPDATE SET
           path = excluded.path, workspace_id = excluded.workspace_id,
           chosen_at = excluded.chosen_at`,
      )
      .run(repositoryKey, path, workspaceId, chosenAt);
    return { path, chosenAt };
  }
}

async function reading(
  workspaceId: string,
  base: BaseReader,
  choice: Choice | null,
): Promise<RoadmapReading> {
  return {
    kind: "workspace-roadmap",
    workspaceId,
    baseSha: base.baseSha,
    choice,
    suggestion: choice ? null : await suggestion(base),
    file: choice ? await fileAtBase(base, choice.path) : null,
    checked: false,
  };
}

/** The files Choose… offers, at the workspace's base commit. */
export function listRoadmapCandidates(
  store: Store,
  worktreeRoot: string,
  workspaceId: string,
  signal?: AbortSignal,
): Promise<RoadmapCandidates> {
  return readAtBase(
    store,
    worktreeRoot,
    workspaceId,
    options,
    async (base) => ({
      kind: "roadmap-candidates",
      workspaceId,
      baseSha: base.baseSha,
      ...(await candidates(base)),
    }),
    signal,
  );
}

/** The stored choice and the chosen file as written at the base commit. */
export function readRoadmap(
  store: Store,
  worktreeRoot: string,
  workspaceId: string,
  signal?: AbortSignal,
): Promise<RoadmapReading> {
  return readAtBase(
    store,
    worktreeRoot,
    workspaceId,
    options,
    (base) =>
      reading(
        workspaceId,
        base,
        store.roadmapChoices.get(roadmapRepositoryKey(base.repository)),
      ),
    signal,
  );
}

/**
 * Stores a choice only when `path` exactly matches an entry the listing
 * offers for this repository and base, after every identity check of the
 * read has passed; then returns the reading of that file.
 */
export async function chooseRoadmap(
  store: Store,
  worktreeRoot: string,
  workspaceId: string,
  path: unknown,
  now: () => number = Date.now,
  signal?: AbortSignal,
): Promise<RoadmapReading> {
  if (!roadmapName(path))
    throw new DomainError(400, "Expected a file the listing offered");
  const chosenAt = now();
  const { key, result } = await readAtBase(
    store,
    worktreeRoot,
    workspaceId,
    options,
    async (base) => {
      const { entries } = await candidates(base);
      if (!entries.some((entry) => entry.path === path))
        throw new DomainError(409, "That file is not one the listing offered");
      return {
        key: roadmapRepositoryKey(base.repository),
        result: await reading(workspaceId, base, { path, chosenAt }),
      };
    },
    signal,
  );
  store.roadmapChoices.set(key, path, workspaceId, chosenAt);
  return result;
}
