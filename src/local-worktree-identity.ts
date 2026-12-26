import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { lstat, realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import { DomainError, type LocalWorktree } from "./domain.js";
import { git } from "./git.js";
import { managedBranch } from "./workspace-names.js";

const refused = () =>
  new DomainError(409, "Cannot confirm the original linked worktree");

/** A path as one argument of a command a person pastes into a shell. */
const shellArgument = (path: string) => `'${path.replaceAll("'", "'\\''")}'`;

/**
 * Says which folder is gone before Git is asked. Git's own failure in a
 * worktree whose repository moved names neither the folder nor the cause.
 */
export function requireWorktreeFolders(local: LocalWorktree): void {
  const { repositoryPath, worktreePath, branch } = local;
  if (!statSync(repositoryPath, { throwIfNoEntry: false })?.isDirectory())
    throw new DomainError(
      409,
      `The repository folder ${repositoryPath} is missing. If you moved or renamed it, put it back at that path. If it is on another disk, connect the disk. Then try again. Nothing was changed.`,
    );
  if (!existsSync(join(repositoryPath, ".git")))
    throw new DomainError(
      409,
      `${repositoryPath} is no longer a Git repository. Put the original repository back at that path, then try again. Nothing was changed.`,
    );
  if (!statSync(worktreePath, { throwIfNoEntry: false })?.isDirectory())
    throw new DomainError(
      409,
      `This workspace's worktree folder is missing: ${worktreePath}. If you deleted it, put it back from the Trash, then try again. Its commits are on the branch ${branch} in ${repositoryPath}.`,
    );
}

/** The branch a person sees when the worktree is not on the workspace's own. */
export function wrongBranch(actual: string, branch: string): DomainError {
  return new DomainError(
    409,
    `Worktree is on ${actual.replaceAll("refs/heads/", "")}, expected ${branch}. Switch it back with "git switch ${branch}", then try again.`,
  );
}

export async function directoryIdentity(path: string): Promise<string> {
  if ((await realpath(path)) !== path) throw refused();
  const stat = await lstat(path, { bigint: true });
  if (!stat.isDirectory()) throw refused();
  return [stat.dev, stat.ino, stat.birthtimeNs].join("/");
}

/**
 * The branch ref HEAD names, read both without and with following symbolic
 * refs. When the two differ (HEAD names an alias of a branch, or a branch
 * that is itself an alias), the result names both and matches no branch.
 */
export async function headRef(
  cwd: string,
  signal?: AbortSignal,
): Promise<string> {
  const read = async (follow: boolean) =>
    (
      await git(
        cwd,
        ["symbolic-ref", ...(follow ? [] : ["--no-recurse"]), "HEAD"],
        16384,
        signal,
      )
    )
      .toString("utf8")
      .trim();
  const direct = await read(false);
  const resolved = await read(true);
  return direct === resolved ? direct : `${direct} -> ${resolved}`;
}

/** Bind the created directory to its registration in the source repository. */
export async function worktreeIdentity(
  root: string,
  id: string,
  local: LocalWorktree,
  signal?: AbortSignal,
): Promise<string> {
  const directory = local.worktreePath;
  if (
    directory !== join(root, id) ||
    local.branch !== managedBranch(id, local.element)
  )
    throw refused();
  requireWorktreeFolders(local);
  const worktree = await directoryIdentity(directory);
  const repository = await directoryIdentity(local.repositoryPath);
  if (!(await lstat(join(directory, ".git"))).isFile()) throw refused();
  const locations = async (cwd: string) => {
    const bytes = await git(
      cwd,
      [
        "rev-parse",
        "--path-format=absolute",
        "--show-toplevel",
        "--git-common-dir",
        "--absolute-git-dir",
      ],
      16384,
      signal,
    );
    const [top, common, admin, end, ...extra] = new TextDecoder("utf-8", {
      fatal: true,
    })
      .decode(bytes)
      .split("\n");
    if (top !== cwd || !common || !admin || end !== "" || extra.length)
      throw refused();
    return { common, admin };
  };
  const source = await locations(local.repositoryPath);
  const linked = await locations(directory);
  if (
    linked.common !== source.common ||
    dirname(linked.admin) !== join(source.common, "worktrees") ||
    linked.admin === source.admin
  )
    throw refused();
  const listing = await git(
    local.repositoryPath,
    ["worktree", "list", "--porcelain", "-z"],
    1 << 20,
    signal,
  );
  const records = new TextDecoder("utf-8", { fatal: true })
    .decode(listing)
    .split("\0\0")
    .map((record) => record.split("\0"))
    .filter((fields) => fields[0] === `worktree ${directory}`);
  const expected = `branch refs/heads/${local.branch}`;
  const fields = records.length === 1 ? records[0]! : [];
  const branch = fields.find((field) => field.startsWith("branch "));
  if (branch && branch !== expected)
    throw wrongBranch(branch.slice("branch ".length), local.branch);
  if (fields.includes("detached"))
    throw new DomainError(
      409,
      `The worktree is not on a branch. Finish any rebase or bisect there, or return with "git switch ${local.branch}", then try again.`,
    );
  if (fields.some((field) => /^locked( |$)/.test(field)))
    throw new DomainError(
      409,
      `Git has this worktree locked. Unlock it with "git worktree unlock ${shellArgument(directory)}" in ${local.repositoryPath}, then try again.`,
    );
  if (
    records.length !== 1 ||
    records[0]!.length !== 3 ||
    !records[0]!.includes(expected)
  )
    throw refused();
  return createHash("sha256")
    .update(
      JSON.stringify([
        id,
        directory,
        worktree,
        local.repositoryPath,
        repository,
        local.branch,
        linked.common,
        await directoryIdentity(linked.common),
        linked.admin,
        await directoryIdentity(linked.admin),
      ]),
    )
    .digest("hex");
}
