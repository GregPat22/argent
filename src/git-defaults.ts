import { realpath } from "node:fs/promises";
import { DomainError, UncertainExecutionError } from "./domain.js";
import { countChanges, developerIdentity, git, STATUS_ARGS } from "./git.js";
import { checkId } from "./local-checks.js";
import { commitAuthor, commitEmail } from "./local-commit.js";
import { worktreeIdentity } from "./local-worktree-identity.js";
import {
  githubRepository,
  publicationBaseRef,
  publicationTitle,
} from "./publication-record.js";
import type { Store } from "./store.js";

/**
 * What Git already knows about a workspace, offered as editable starting
 * values for the commit and draft forms. Null means Git has no usable value.
 */
export interface GitDefaults {
  workspaceId: string;
  author: string | null;
  email: string | null;
  /** Changed files by where the change is; a file can count in both. */
  files: { staged: number; unstaged: number } | null;
  /** owner/repository from `origin`, only when it is on github.com. */
  repository: string | null;
  /** The branch the workspace was created from. */
  baseBranch: string | null;
  /** The latest commit's subject, once there is a commit after the base. */
  title: string | null;
}

/** Names the repository only: a remote URL can carry a password or token. */
export function repositoryFromRemote(url: string): string | null {
  const name =
    /^(?:https:\/\/(?:[^@/\s]*@)?github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/i.exec(
      url,
    )?.[1];
  return githubRepository(name) ? name : null;
}

export async function readGitDefaults(
  store: Store,
  root: string,
  id: string,
  disconnected: AbortSignal,
): Promise<GitDefaults> {
  checkId(id);
  const signal = AbortSignal.any([disconnected, AbortSignal.timeout(10_000)]);
  const { local, archiveStatus } = store.getWorkspace(id);
  if (!local || archiveStatus)
    throw new DomainError(409, "Expected an open local workspace");
  await worktreeIdentity(await realpath(root), id, local, signal);
  const cwd = local.worktreePath;
  // Each value only fills in a form, so one that cannot be read stays empty.
  const read = async (args: string[], limit = 16384) => {
    try {
      return (await git(cwd, args, limit, signal)).toString("utf8");
    } catch (error) {
      if (error instanceof UncertainExecutionError || signal.aborted)
        throw error;
      return null;
    }
  };
  const [identity, status, remote, latest] = await Promise.all([
    developerIdentity(cwd, signal),
    read(STATUS_ARGS, 8 << 20),
    read(["config", "--get", "remote.origin.url"]),
    read(["log", "-1", "--format=%H%n%s", "HEAD"]),
  ]);
  const count = status === null ? null : countChanges(status);
  const [head, subject] = latest?.split("\n") ?? [];
  const base = local.baseRef?.replace(/^refs\/heads\//, "");
  return {
    workspaceId: id,
    author: commitAuthor(identity.name) ? identity.name : null,
    email: commitEmail(identity.email) ? identity.email : null,
    files: count && { staged: count.staged, unstaged: count.unstaged },
    repository: repositoryFromRemote(remote?.trim() ?? ""),
    baseBranch: publicationBaseRef(base) ? base : null,
    title: head !== local.baseSha && publicationTitle(subject) ? subject : null,
  };
}
