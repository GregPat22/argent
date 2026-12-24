import { createHash } from "node:crypto";
import { lstat, opendir, realpath } from "node:fs/promises";
import { join } from "node:path";
import { DomainError, type Workspace } from "./domain.js";
import { git } from "./git.js";
import { checkId } from "./local-checks.js";
import { LocalWorktreeWorkspace } from "./local-worktree.js";
import { worktreeIdentity } from "./local-worktree-identity.js";
import type { Store } from "./store.js";
import {
  CLEAN_COMMIT_LIMITS,
  readCleanCommit,
  readTrackedDifferences,
} from "./workspace-changes.js";

/**
 * What removing a worktree folder would delete, by what it costs the person:
 * `changes` are not in any commit, `ignored` files have no copy in Git, and
 * `rebuildable` folders are made by tools, which usually make them again.
 */
export const ARCHIVE_CLASSES = ["changes", "ignored", "rebuildable"] as const;
export type ArchiveClass = (typeof ARCHIVE_CLASSES)[number];
export interface ArchiveItem {
  /** Relative to the worktree; a folder ends in `/`. */
  path: string;
  /** Files at or below the path. Zero is an empty folder or a deleted file. */
  files: number;
  /** A tracked file that differs from the commit though Git's status omits it. */
  hidden?: true;
}
export interface ArchiveList {
  total: number;
  /** The first paths by name; `total` counts them all. */
  items: ArchiveItem[];
}
export interface ArchiveReview extends Record<ArchiveClass, ArchiveList> {
  workspaceId: string;
  branch: string;
  /** Binds a discard choice to exactly what was listed. */
  identity: string;
}
export const ARCHIVE_ITEMS_SHOWN = 50;

/**
 * Ignored names that tools recreate. Kept short on purpose: a folder such as
 * `build` or `vendor` can hold work, so it counts as ignored files.
 */
const REBUILDABLE = new Set([
  "node_modules",
  "__pycache__",
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
  ".next",
  ".turbo",
  ".parcel-cache",
  ".DS_Store",
]);
/**
 * Settings a person writes, which no install brings back, wherever they are.
 * Templates that packages ship are left out.
 */
const SETTINGS =
  /^\.env(rc|\.(?!(.*\.)?(example|sample|template|dist|defaults?)$).+)?$/i;

const dirty = () =>
  new DomainError(
    409,
    "This worktree contains uncommitted or ignored files. Review them in Archive workspace, then choose what may be deleted. Nothing was removed.",
  );
const changedSinceReview = () =>
  new DomainError(
    409,
    "The files in this worktree changed after they were listed. Nothing was removed. Review the new list before archiving.",
  );
const unsafe = () =>
  new DomainError(
    409,
    "The worktree or repository folder is not the one Argent recorded when it created this workspace. Argent removes only a folder it can recognise, so nothing was removed.",
  );
const tooLarge = () =>
  new DomainError(
    413,
    "This worktree has more than 50,000 committed files, or more than 2 GiB of them. Argent cannot compare that many with the commit, so it cannot say which work would be lost. Nothing was removed.",
  );
/** Names the entry in the way; `why` completes the sentence. */
const inTheWay = (path: string, why: string) =>
  new DomainError(409, `"${path}" ${why} Nothing was removed.`);
const repositoryInside = (path: string) =>
  inTheWay(
    path || ".",
    "is another Git repository, whose history may exist nowhere else. Move it out of the worktree, then try again.",
  );

interface Found extends ArchiveItem {
  class: ArchiveClass;
  /** A folder that only holds other listed entries is not listed itself. */
  nested: boolean;
}

const names = (bytes: Buffer) =>
  new TextDecoder("utf8", { fatal: true })
    .decode(bytes)
    .split("\0")
    .filter(Boolean);

/**
 * Lists everything in the folder that the commit does not hold. Git omits some
 * entries, such as empty folders, so the removal boundary itself is walked,
 * without following directory symlinks.
 */
async function inspectContents(
  directory: string,
  /** Every tracked byte was already compared with the commit. */
  compared: boolean,
  signal: AbortSignal,
) {
  const read = (args: string[]) =>
    git(directory, args, CLEAN_COMMIT_LIMITS.listingBytes, signal);
  const stages = await read(["ls-files", "--stage", "-z"]);
  const tracked = new Set<string>();
  for (const record of names(stages)) {
    let prefix = "";
    for (const part of record.slice(record.indexOf("\t") + 1).split("/")) {
      prefix = prefix ? prefix + "/" + part : part;
      tracked.add(prefix);
    }
  }
  // Git also prints the folders that hold only ignored entries. Only the
  // deepest path is what an ignore rule matched.
  const matched = names(
    await read([
      "ls-files",
      "--others",
      "--ignored",
      "--exclude-standard",
      "--directory",
      "-z",
    ]),
  ).sort();
  const ignored = new Set(
    matched
      .filter(
        (name, index) =>
          !name.endsWith("/") || !matched[index + 1]?.startsWith(name),
      )
      .map((name) => name.replace(/\/$/, "")),
  );
  const found: Found[] = [];
  // Content is not read: a file's size and times stand for it.
  const evidence = createHash("sha256").update(stages);
  const state = async (name: string) => {
    const stat = await lstat(join(directory, name), { bigint: true }).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
        throw error;
      },
    );
    return JSON.stringify([
      name,
      stat && [stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].map(String),
    ]);
  };
  const states: string[] = [];
  const exists = (path: string) =>
    lstat(join(directory, path)).then(
      () => true,
      () => false,
    );
  const listedByGit = new Set<string>();
  for (const record of names(
    await read([
      "status",
      "--porcelain=v1",
      "--untracked-files=no",
      "--ignore-submodules=all",
      "--no-renames",
      "-z",
    ]),
  )) {
    const path = record.slice(3);
    listedByGit.add(path);
    found.push({
      class: "changes",
      path,
      files: (await exists(path)) ? 1 : 0,
      nested: false,
    });
    states.push(record.slice(0, 2) + (await state(path)));
  }
  const device = (await lstat(directory, { bigint: true })).dev;
  const pending: { relative: string; owner?: Found }[] = [{ relative: "" }];
  let entries = 0;
  while (pending.length) {
    const { relative, owner } = pending.pop()!;
    const path = join(directory, relative);
    if (
      (await realpath(path)) !== path ||
      (await lstat(path, { bigint: true })).dev !== device
    )
      throw inTheWay(
        relative || ".",
        "is on another disk or was replaced while Argent looked. Disconnect it, then try again.",
      );
    let hasHead = false,
      hasObjects = false,
      hasRefs = false;
    for await (const entry of await opendir(path)) {
      hasHead ||= entry.name === "HEAD";
      hasObjects ||= entry.name === "objects";
      hasRefs ||= entry.name === "refs" || entry.name === "packed-refs";
      signal.throwIfAborted();
      if (++entries > 200000)
        throw new DomainError(
          413,
          "This worktree holds more than 200,000 files, too many for Argent to look through. Delete folders you can reinstall, such as node_modules, then try again. Nothing was removed.",
        );
      if (entry.name.toLowerCase() === ".git") {
        if (!relative && entry.name === ".git" && entry.isFile()) continue;
        throw repositoryInside(relative);
      }
      const child = relative ? relative + "/" + entry.name : entry.name;
      const folder = entry.isDirectory();
      if (!folder && !entry.isFile() && !entry.isSymbolicLink())
        throw inTheWay(
          child,
          "is a socket, pipe or device that a running program may use. Stop that program or remove it, then try again.",
        );
      let holder = owner;
      const settings =
        owner?.class === "rebuildable" && !folder && SETTINGS.test(entry.name);
      if (!tracked.has(child) && (!owner || ignored.has(child) || settings)) {
        if (owner) owner.nested = true;
        // A regular file that only shares a folder's name is a person's file.
        const rebuildable =
          REBUILDABLE.has(entry.name) &&
          (entry.name === ".DS_Store" || !entry.isFile());
        holder = {
          class: settings
            ? "ignored"
            : !ignored.has(child)
              ? "changes"
              : rebuildable
                ? "rebuildable"
                : "ignored",
          path: folder ? child + "/" : child,
          files: 0,
          nested: false,
        };
        found.push(holder);
      }
      if (folder)
        pending.push({ relative: child, ...(holder ? { owner: holder } : {}) });
      else if (holder) {
        holder.files++;
        // A tool may rewrite its own cache at any moment.
        if (holder.class !== "rebuildable") states.push(await state(child));
      }
    }
    if (hasHead && hasObjects && hasRefs) throw repositoryInside(relative);
    signal.throwIfAborted();
  }
  // Read last, so an edit made since Git's status is not missed either.
  const hidden = compared
    ? []
    : await readTrackedDifferences(directory, listedByGit, signal, tooLarge);
  for (const path of hidden) {
    const stat = await lstat(join(directory, path)).catch(() => null);
    const folder = stat?.isDirectory();
    found.push({
      class: "changes",
      path: folder ? path + "/" : path,
      files: stat && !folder ? 1 : 0,
      hidden: true,
      nested: false,
    });
    states.push(await state(path));
  }
  const listed = found
    .filter((item) => item.files || !item.nested)
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  evidence.update(
    JSON.stringify([
      listed.map((item) => [item.class, item.path]),
      states.sort(),
    ]),
  );
  return { listed, digest: evidence.digest("hex") };
}

/** Everything both the review and the archive must establish first. */
async function inspectArchive(
  store: Store,
  rootPath: string,
  id: string,
  discard: readonly ArchiveClass[] | "review",
  signal: AbortSignal,
) {
  const workspace = store.getWorkspace(id);
  store.requireIdleWorkspace(id);
  const local = workspace.local;
  if (workspace.provider !== "local-worktree" || !local)
    throw new DomainError(409, "Only a local worktree can be archived");
  const original = store.archiveIdentity(id);
  try {
    const root = await realpath(rootPath);
    if ((await worktreeIdentity(root, id, local, signal)) !== original)
      throw unsafe();
    await new LocalWorktreeWorkspace(store, root).prepare(workspace, signal);
    const reviewing = discard === "review";
    // Without a choice to delete changes, every tracked byte must be committed.
    const clean =
      reviewing || discard.includes("changes")
        ? undefined
        : await readCleanCommit(local.worktreePath, signal, dirty);
    const { listed, digest } = await inspectContents(
      local.worktreePath,
      !!clean,
      signal,
    );
    if (clean) await clean.recheck();
    const head = await git(
      local.worktreePath,
      ["rev-parse", "--verify", "HEAD^{commit}"],
      128,
      signal,
    );
    if (clean && head.toString() !== clean.headSha + "\n") throw dirty();
    if ((await worktreeIdentity(root, id, local, signal)) !== original)
      throw unsafe();
    if (!reviewing && !discard.length && listed.length) throw dirty();
    // Compare raw bytes so ignored or undecodable names cannot disappear in display decoding.
    if (
      !reviewing &&
      !discard.length &&
      (
        await git(
          local.worktreePath,
          ["ls-files", "--others", "-z"],
          1 << 20,
          signal,
        )
      ).length
    )
      throw dirty();
    signal.throwIfAborted();
    const identity = createHash("sha256")
      .update(JSON.stringify([id, original, head.toString().trim(), digest]))
      .digest("hex");
    return { local, original, head, listed, identity };
  } catch (error) {
    if (error instanceof DomainError) throw error;
    if (signal.aborted)
      throw new DomainError(408, "Archive inspection interrupted");
    throw unsafe();
  }
}

function inspectionSignals(disconnected?: AbortSignal) {
  const deadline = AbortSignal.timeout(CLEAN_COMMIT_LIMITS.timeoutMs);
  return {
    deadline,
    signal: disconnected ? AbortSignal.any([disconnected, deadline]) : deadline,
  };
}

/** Reads what archiving would delete. Changes nothing. */
export async function reviewLocalArchive(
  store: Store,
  rootPath: string,
  id: string,
  disconnected?: AbortSignal,
): Promise<ArchiveReview> {
  checkId(id);
  const { signal } = inspectionSignals(disconnected);
  const { local, listed, identity } = await inspectArchive(
    store,
    rootPath,
    id,
    "review",
    signal,
  );
  const list = (kind: ArchiveClass): ArchiveList => {
    const items = listed.filter((item) => item.class === kind);
    return {
      total: items.length,
      items: items
        .slice(0, ARCHIVE_ITEMS_SHOWN)
        .map(({ path, files, hidden }) => ({
          path,
          files,
          ...(hidden && { hidden }),
        })),
    };
  };
  return {
    workspaceId: id,
    branch: local.branch,
    changes: list("changes"),
    ignored: list("ignored"),
    rebuildable: list("rebuildable"),
    identity,
  };
}

/** The kinds of files a person agreed to delete, for the list they saw. */
export interface ArchiveChoice {
  discard: ArchiveClass[];
  reviewIdentity: string | null;
}
export const KEEP_EVERYTHING: ArchiveChoice = Object.freeze({
  discard: [],
  reviewIdentity: null,
});

export function archiveChoice(value: unknown): ArchiveChoice {
  const { discard, reviewIdentity, ...rest } = (value ?? {}) as Record<
    string,
    unknown
  >;
  if (
    !Array.isArray(discard) ||
    Object.keys(rest).length ||
    new Set(discard).size !== discard.length ||
    !discard.every((item) => ARCHIVE_CLASSES.includes(item)) ||
    (discard.length
      ? typeof reviewIdentity !== "string" ||
        !/^[a-f0-9]{64}$/.test(reviewIdentity)
      : reviewIdentity !== null)
  )
    throw new DomainError(
      400,
      "Expected the kinds of files to delete and the review they were chosen from",
    );
  return { discard, reviewIdentity: reviewIdentity as string | null };
}

export async function archiveLocalWorkspace(
  store: Store,
  rootPath: string,
  id: string,
  choice: ArchiveChoice,
  disconnected?: AbortSignal,
): Promise<Workspace> {
  checkId(id);
  const workspace = store.getWorkspace(id);
  if (workspace.archiveStatus === "archived") return workspace;
  const generation = store.archiveWriterGeneration(id);
  store.requireIdleWorkspace(id);
  const local = workspace.local;
  if (workspace.provider !== "local-worktree" || !local)
    throw new DomainError(409, "Only a local worktree can be archived");
  const { deadline, signal } = inspectionSignals(disconnected);
  const { discard, reviewIdentity } = archiveChoice(choice);
  const { original, head, listed, identity } = await inspectArchive(
    store,
    rootPath,
    id,
    discard,
    signal,
  );
  // A choice covers only the files it was made for.
  if (
    discard.length &&
    (identity !== reviewIdentity ||
      listed.some((item) => !discard.includes(item.class)))
  )
    throw changedSinceReview();
  // From this point the response socket is not the owner. A disconnected
  // client may read the receipt; it can never redispatch an uncertain removal.
  store.beginArchive(
    id,
    original,
    generation,
    discard.length > 0,
    head.toString().trim(),
  );
  try {
    // Run in the validated linked worktree's Git config context.
    await git(
      local.worktreePath,
      [
        "worktree",
        "remove",
        ...(discard.includes("changes") ? ["--force"] : []),
        "--",
        local.worktreePath,
      ],
      1 << 20,
      deadline,
    );
    try {
      await lstat(local.worktreePath);
      throw unsafe();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    const tip = await git(
      local.repositoryPath,
      ["rev-parse", "--verify", `refs/heads/${local.branch}^{commit}`],
      128,
      deadline,
    );
    const remaining = await git(
      local.repositoryPath,
      ["worktree", "list", "--porcelain", "-z"],
      1 << 20,
      deadline,
    );
    if (
      !head.equals(tip) ||
      remaining
        .toString("utf8")
        .split("\0\0")
        .some(
          (record) =>
            record.split("\0")[0] === `worktree ${local.worktreePath}`,
        )
    )
      throw unsafe();
    return store.finishArchive(id);
  } catch {
    throw new DomainError(
      409,
      "Archive outcome needs attention. Inspect the branch and worktree before taking further action.",
    );
  }
}
