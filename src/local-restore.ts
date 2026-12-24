import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import {
  DomainError,
  UncertainExecutionError,
  type Workspace,
} from "./domain.js";
import { git } from "./git.js";
import { checkId } from "./local-checks.js";
import { inspectRepository } from "./local-worktree.js";
import {
  directoryIdentity,
  headRef,
  worktreeIdentity,
} from "./local-worktree-identity.js";
import type { Store } from "./store.js";
import { CLEAN_COMMIT_LIMITS } from "./workspace-changes.js";

const refuse = (message: string) => new DomainError(409, message);

async function text(
  cwd: string,
  args: string[],
  signal: AbortSignal,
): Promise<string> {
  return (await git(cwd, args, 1 << 20, signal)).toString("utf8").trim();
}

const unreadableState = () =>
  refuse(
    "Git's rebase or bisect state in this repository could not be read. Restore refused; nothing was changed.",
  );

/**
 * The first line of a Git state file, or nothing when it is absent. An agent
 * can write this folder, so only a regular file is read, without following a
 * link or waiting on a pipe, and only its first bytes.
 */
async function stateLine(path: string): Promise<string | undefined> {
  const file = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  ).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return undefined;
    throw unreadableState();
  });
  if (!file) return undefined;
  try {
    if (!(await file.stat()).isFile()) throw unreadableState();
    const buffer = Buffer.alloc(4096);
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    return buffer.toString("utf8", 0, bytesRead).split("\n", 1)[0];
  } catch (error) {
    if (error instanceof DomainError) throw error;
    throw unreadableState();
  } finally {
    await file.close().catch(() => undefined);
  }
}

/**
 * Whether a rebase or bisect in any worktree of the repository started from
 * the branch. Git lists such a worktree as detached, yet refuses to add
 * another worktree on that branch.
 */
async function inProgressElsewhere(
  repositoryPath: string,
  ref: string,
  signal: AbortSignal,
): Promise<boolean> {
  const common = await text(
    repositoryPath,
    ["rev-parse", "--path-format=absolute", "--git-common-dir"],
    signal,
  );
  // A file where Git keeps its worktree folders would make Git fail only
  // after the intent; it refuses here like any other unreadable state.
  const linked = await readdir(join(common, "worktrees")).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return [];
      throw unreadableState();
    },
  );
  // Git reads these files without their trailing newline and with or
  // without the refs/heads/ prefix; so does this check. Like Git, it counts a
  // bisect only while its log exists too.
  const branch = ref.slice("refs/heads/".length);
  const names = (line: string | undefined) =>
    line?.replace(/^refs\/heads\//, "") === branch;
  for (const admin of [
    common,
    ...linked.map((name) => join(common, "worktrees", name)),
  ]) {
    for (const state of [
      join("rebase-merge", "head-name"),
      join("rebase-apply", "head-name"),
    ]) {
      signal.throwIfAborted();
      if (names(await stateLine(join(admin, state)))) return true;
    }
    if (
      names(await stateLine(join(admin, "BISECT_START"))) &&
      (await stateLine(join(admin, "BISECT_LOG"))) !== undefined
    )
      return true;
  }
  return false;
}

/**
 * Brings an archived workspace back: a new managed worktree on the branch
 * that archive kept, at the tip archive recorded. It never resets or moves
 * the branch, takes over another checkout or creates a substitute; anything
 * that no longer matches the archive record refuses before Git changes.
 */
export async function restoreLocalWorkspace(
  store: Store,
  rootPath: string,
  id: string,
  disconnected?: AbortSignal,
): Promise<Workspace> {
  checkId(id);
  const workspace = store.getWorkspace(id);
  const local = workspace.local;
  if (workspace.provider !== "local-worktree" || !local)
    throw refuse("Only a local worktree can be restored");
  // A retry after a confirmed restore returns the restored entry.
  if (!workspace.archiveStatus && !workspace.restoreNeedsAttention)
    return workspace;
  if (workspace.restoreNeedsAttention)
    throw refuse(
      "Restore already requested. Inspect the branch and worktree before taking further action.",
    );
  if (workspace.archiveStatus !== "archived")
    throw refuse(
      "This archive still needs attention, so it cannot be restored. Inspect the branch and worktree.",
    );
  const tip = local.archivedTip;
  if (!tip)
    throw refuse(
      `This workspace was archived before Argent recorded its branch tip, so it cannot be restored here. Its branch ${local.branch} is kept in the repository.`,
    );
  const deadline = AbortSignal.timeout(CLEAN_COMMIT_LIMITS.timeoutMs);
  const signal = disconnected
    ? AbortSignal.any([disconnected, deadline])
    : deadline;
  const root = await realpath(rootPath);
  if (local.worktreePath !== join(root, id))
    throw refuse("Worktree is outside Argent's data directory");
  try {
    const repository = await inspectRepository(local.repositoryPath);
    if (repository.path !== local.repositoryPath) throw new Error("moved");
  } catch {
    throw refuse(
      `The repository ${local.repositoryPath} is missing, moved or no longer a Git repository. Restore refused; nothing was changed.`,
    );
  }
  const ref = `refs/heads/${local.branch}`;
  const short = tip.slice(0, 7);
  const noBranch = `The branch ${local.branch} no longer exists in ${local.repositoryPath}. To bring it back, run "git branch ${local.branch} ${short}" there, then restore again. Nothing was changed.`;
  // One listing that succeeds whether or not the ref is symbolic, so a Git
  // failure refuses instead of reading as "not symbolic".
  let listed: string[];
  try {
    listed = (
      await text(
        local.repositoryPath,
        ["for-each-ref", "--format=%(refname)%00%(symref)", ref],
        signal,
      )
    )
      .split("\n")
      .filter((line) => line.startsWith(`${ref}\0`));
  } catch (error) {
    if (error instanceof UncertainExecutionError) throw error;
    signal.throwIfAborted();
    throw refuse(
      `The branch ${local.branch} could not be read. Restore refused; nothing was changed.`,
    );
  }
  if (!listed.length) throw refuse(noBranch);
  if (listed.length !== 1 || listed[0] !== `${ref}\0`)
    throw refuse(
      `The branch ${local.branch} is now a symbolic reference. Restore refused; nothing was changed.`,
    );
  let current: string;
  try {
    current = await text(
      local.repositoryPath,
      ["rev-parse", "--verify", "-q", `${ref}^{commit}`],
      signal,
    );
  } catch (error) {
    if (error instanceof UncertainExecutionError) throw error;
    signal.throwIfAborted();
    throw refuse(noBranch);
  }
  if (current !== tip)
    throw refuse(
      `The branch ${local.branch} moved since it was archived (it was ${short}, now ${current.slice(0, 7)}). Restore brings back only what was archived. Keep the new commits on another branch, put this one back at ${short}, then restore again. Nothing was changed.`,
    );
  const listing = (
    await text(
      local.repositoryPath,
      ["worktree", "list", "--porcelain", "-z"],
      signal,
    )
  ).split("\0");
  // A registration Git kept for this folder makes Git refuse the add later.
  // Checked first: such a record can still name the branch.
  if (listing.includes(`worktree ${local.worktreePath}`))
    throw refuse(
      `Git still has a worktree registered at ${local.worktreePath}. If that folder is gone, run "git worktree prune" in ${local.repositoryPath}, then restore again. Nothing was changed.`,
    );
  const held = listing.indexOf(`branch ${ref}`);
  if (held >= 0) {
    // Each record starts with its folder, before the branch it is on.
    const folder = listing
      .slice(0, held)
      .findLast((line) => line.startsWith("worktree "))
      ?.slice("worktree ".length);
    throw refuse(
      `The branch ${local.branch} is checked out in another folder${folder ? `: ${folder}` : ""}. Switch that folder to another branch, then restore again. Nothing was changed.`,
    );
  }
  if (await inProgressElsewhere(local.repositoryPath, ref, signal))
    throw refuse(
      `The branch ${local.branch} is checked out in another folder, in a rebase or bisect. Finish or abort it there, then restore again. Nothing was changed.`,
    );
  const occupied = await lstat(local.worktreePath).then(
    () => true,
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return false;
      throw error;
    },
  );
  if (occupied)
    throw refuse(
      `A folder already exists at ${local.worktreePath}, where this workspace would be restored. Move or rename that folder, then restore again. Nothing was changed.`,
    );
  signal.throwIfAborted();
  // From here the response socket is not the owner. An uncertain outcome is
  // recorded and never repeated, like archive.
  store.beginRestore(id, tip);
  try {
    await mkdir(local.worktreePath, { mode: 0o700 });
    // --no-checkout keeps Git from filling files in the new worktree's own
    // configuration context, which the wrapper's probe does not read.
    const created = await directoryIdentity(local.worktreePath);
    await git(
      local.repositoryPath,
      [
        "worktree",
        "add",
        "--quiet",
        "--no-checkout",
        "--",
        local.worktreePath,
        local.branch,
      ],
      1 << 20,
      deadline,
    );
    const registration = await worktreeIdentity(root, id, local, deadline);
    if ((await directoryIdentity(local.worktreePath)) !== created)
      throw new Error("directory replaced");
    // Fill the files from the branch tip; with no commit named this never
    // moves the branch.
    await git(
      local.worktreePath,
      ["reset", "--hard", "--quiet"],
      1 << 20,
      deadline,
    );
    if (
      (await headRef(local.worktreePath, deadline)) !== ref ||
      (await text(
        local.worktreePath,
        ["rev-parse", "--verify", "HEAD^{commit}"],
        deadline,
      )) !== tip ||
      (await worktreeIdentity(root, id, local, deadline)) !== registration
    )
      throw new Error("restored worktree does not match");
    return store.finishRestore(id, registration);
  } catch {
    throw refuse(
      "Restore outcome needs attention. Inspect the branch and worktree before taking further action.",
    );
  }
}
