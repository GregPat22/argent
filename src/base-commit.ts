// Bounded reads of a local workspace's recorded base commit, through Argent's
// hook-free Git commands. The base never moves, so nothing here reads the
// worktree's files: only Git objects named by the base's tree. The identity
// of the worktree, its repository and the base is inspected before and after
// the caller's reads, and any change refuses the whole result.
import { createHash } from "node:crypto";
import { lstat, realpath } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import {
  GIT_OBJECT_ID,
  DomainError,
  UncertainExecutionError,
} from "./domain.js";
import { git } from "./git.js";
import { headRef, requireWorktreeFolders } from "./local-worktree-identity.js";
import { managedBranch } from "./workspace-names.js";
import type { Store } from "./store.js";

export interface DirectoryIdentity {
  path: string;
  device: string;
  inode: string;
}

/** One entry of the base tree, as `git ls-tree` reports it. */
export interface BaseEntry {
  mode: string;
  type: "blob" | "tree" | "commit";
  oid: string;
  /** Bytes for a blob in a listing; null for a tree, a submodule or `entry`. */
  size: number | null;
  path: string;
}

export interface BaseReader {
  baseSha: string;
  /** The Git common directory: what the command approval calls the repository. */
  repository: DirectoryIdentity;
  /**
   * The exact entry at `path` in the base tree, or null when there is none;
   * `sized` also reads a blob's size.
   */
  entry(path: string, sized?: boolean): Promise<BaseEntry | null>;
  /**
   * Every entry of the base tree whose name is UTF-8, recursively, within
   * `maxBytes` of listing.
   */
  list(maxBytes: number): Promise<BaseEntry[]>;
  /** The type of an object in the repository's store, such as "blob". */
  objectType(oid: string): Promise<string>;
  /** A blob's bytes, verified against its object ID. */
  blob(
    oid: string,
    maxBytes: number,
    tooLarge: () => DomainError,
  ): Promise<Buffer>;
}

export interface BaseReadOptions {
  /** The bound for the small text replies of `rev-parse` and `ls-tree`. */
  textBytes: number;
  timeoutMs: number;
  timedOut: () => DomainError;
  unsafe: () => DomainError;
}

const ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const decode = (bytes: Buffer) =>
  new TextDecoder("utf8", { fatal: true, ignoreBOM: true }).decode(bytes);
const ENTRY =
  /^(100644|100755|120000|040000|160000) (blob|tree|commit) ([a-f0-9]{40}|[a-f0-9]{64})(?: +(-|0|[1-9][0-9]*))?\t([^\0]+)$/;

async function directoryIdentity(
  path: string,
  unsafe: () => DomainError,
): Promise<DirectoryIdentity> {
  if (
    !isAbsolute(path) ||
    path.includes("\0") ||
    (await realpath(path)) !== path
  )
    throw unsafe();
  const stat = await lstat(path, { bigint: true });
  if (!stat.isDirectory()) throw unsafe();
  return { path, device: String(stat.dev), inode: String(stat.ino) };
}

/** One `ls-tree -z` record; `sized` when it was listed with `-l`. */
function parseEntry(
  record: string,
  sized: boolean,
  unsafe: () => DomainError,
): BaseEntry {
  const match = ENTRY.exec(record);
  if (!match) throw unsafe();
  const [, mode, type, oid, size, path] = match as unknown as (
    string | undefined
  )[];
  // The mode names the type; anything else is not a tree Git wrote.
  if (
    (type === "blob") !== ["100644", "100755", "120000"].includes(mode!) ||
    (type === "tree") !== (mode === "040000") ||
    (type === "commit") !== (mode === "160000") ||
    sized !== (size !== undefined) ||
    (sized && (type === "blob") === (size === "-"))
  )
    throw unsafe();
  const bytes = size === undefined || size === "-" ? null : Number(size);
  if (bytes !== null && !Number.isSafeInteger(bytes)) throw unsafe();
  return {
    mode: mode!,
    type: type as BaseEntry["type"],
    oid: oid!,
    size: bytes,
    path: path!,
  };
}

/**
 * Runs `work` with a reader of the workspace's base commit. The reader runs
 * only Argent's own Git commands, with literal paths, under one deadline.
 * Errors other than the caller's own refusals become `unsafe`.
 */
export async function readAtBase<T>(
  store: Store,
  worktreeRoot: string,
  workspaceId: string,
  options: BaseReadOptions,
  work: (reader: BaseReader, signal: AbortSignal) => Promise<T>,
  requestedSignal?: AbortSignal,
): Promise<T> {
  const { unsafe } = options;
  const controller = new AbortController();
  const signal = requestedSignal
    ? AbortSignal.any([requestedSignal, controller.signal])
    : controller.signal;
  const timer = setTimeout(
    () => controller.abort(options.timedOut()),
    options.timeoutMs,
  );
  try {
    signal.throwIfAborted();
    const workspace = store.getWorkspace(workspaceId);
    const local = workspace.local;
    if (
      workspace.archiveStatus ||
      workspace.provider !== "local-worktree" ||
      !local ||
      workspace.id !== workspaceId ||
      !ID.test(workspace.id) ||
      !GIT_OBJECT_ID.test(local.baseSha) ||
      local.branch !== managedBranch(workspace.id, local.element)
    )
      throw unsafe();
    const root = await realpath(worktreeRoot);
    const directory = join(root, workspace.id);
    if (local.worktreePath !== directory) throw unsafe();
    requireWorktreeFolders(local);
    const text = async (cwd: string, args: string[]) => {
      signal.throwIfAborted();
      const value = decode(await git(cwd, args, options.textBytes, signal));
      if (!value.endsWith("\n")) throw unsafe();
      return value.slice(0, -1);
    };
    const inspectIdentity = async () => {
      signal.throwIfAborted();
      if ((await realpath(worktreeRoot)) !== root) throw unsafe();
      const directories = await Promise.all(
        [root, directory, local.repositoryPath].map((path) =>
          directoryIdentity(path, unsafe),
        ),
      );
      for (const cwd of [directory, local.repositoryPath]) {
        if (
          (await text(cwd, ["rev-parse", "--show-toplevel"])) !== cwd ||
          (await text(cwd, ["rev-parse", "--is-bare-repository"])) !== "false"
        )
          throw unsafe();
      }
      if ((await headRef(directory, signal)) !== `refs/heads/${local.branch}`)
        throw unsafe();
      const common = async (cwd: string) =>
        directoryIdentity(
          await realpath(
            resolve(cwd, await text(cwd, ["rev-parse", "--git-common-dir"])),
          ),
          unsafe,
        );
      const repository = await common(local.repositoryPath);
      if (
        JSON.stringify(await common(directory)) !== JSON.stringify(repository)
      )
        throw unsafe();
      if (
        (await text(directory, [
          "rev-parse",
          "--verify",
          `${local.baseSha}^{commit}`,
        ])) !== local.baseSha
      )
        throw unsafe();
      return { directories, repository };
    };
    const before = await inspectIdentity();
    const reader: BaseReader = {
      baseSha: local.baseSha,
      repository: before.repository,
      async entry(path, sized = false) {
        signal.throwIfAborted();
        // Literal pathspecs: a name such as ":(glob)*" is a name, not magic.
        const listed = decode(
          await git(
            directory,
            [
              "--literal-pathspecs",
              "ls-tree",
              "-z",
              ...(sized ? ["-l"] : []),
              "--full-tree",
              local.baseSha,
              "--",
              path,
            ],
            options.textBytes,
            signal,
          ),
        );
        if (listed === "") return null;
        if (!listed.endsWith("\0")) throw unsafe();
        const records = listed.slice(0, -1).split("\0");
        if (records.length !== 1) throw unsafe();
        const entry = parseEntry(records[0]!, sized, unsafe);
        if (entry.path !== path) throw unsafe();
        return entry;
      },
      async list(maxBytes) {
        signal.throwIfAborted();
        const listed = await git(
          directory,
          ["ls-tree", "-r", "-z", "-l", "--full-tree", local.baseSha],
          maxBytes,
          signal,
        );
        if (!listed.length) return [];
        if (listed.at(-1) !== 0) throw unsafe();
        const entries: BaseEntry[] = [];
        let start = 0;
        while (start < listed.length) {
          const end = listed.indexOf(0, start);
          const record = listed.subarray(start, end);
          start = end + 1;
          let text: string;
          try {
            text = decode(record);
          } catch {
            // A name that is not UTF-8 can be neither shown nor matched.
            continue;
          }
          entries.push(parseEntry(text, true, unsafe));
        }
        return entries;
      },
      async objectType(oid) {
        if (!GIT_OBJECT_ID.test(oid)) throw unsafe();
        return text(directory, ["cat-file", "-t", oid]);
      },
      async blob(oid, maxBytes, tooLarge) {
        if (!GIT_OBJECT_ID.test(oid) || oid.length !== local.baseSha.length)
          throw unsafe();
        const sizeText = await text(directory, ["cat-file", "-s", oid]);
        if (!/^(?:0|[1-9][0-9]*)$/.test(sizeText)) throw unsafe();
        const size = Number(sizeText);
        if (!Number.isSafeInteger(size) || size > maxBytes) throw tooLarge();
        const bytes = await git(
          directory,
          ["cat-file", "blob", oid],
          maxBytes,
          signal,
        );
        if (
          bytes.length !== size ||
          createHash(oid.length === 64 ? "sha256" : "sha1")
            .update(`blob ${bytes.length}\0`)
            .update(bytes)
            .digest("hex") !== oid
        )
          throw unsafe();
        return bytes;
      },
    };
    const result = await work(reader, signal);
    if (JSON.stringify(await inspectIdentity()) !== JSON.stringify(before))
      throw unsafe();
    signal.throwIfAborted();
    return result;
  } catch (error) {
    if (error instanceof UncertainExecutionError) throw error;
    if (signal.aborted) signal.throwIfAborted();
    if (error instanceof DomainError) throw error;
    throw unsafe();
  } finally {
    clearTimeout(timer);
  }
}
