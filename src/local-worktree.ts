import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, realpathSync, statSync } from "node:fs";
import { mkdir, rmdir } from "node:fs/promises";
import {
  directoryIdentity,
  worktreeIdentity,
} from "./local-worktree-identity.js";
import { isAbsolute, join, relative } from "node:path";
import { git } from "./git.js";
import { untrackedManifest } from "./worktree-evidence.js";
import type { WorkspaceAdapter } from "./adapters.js";
import {
  GIT_OBJECT_ID,
  isBaseRef,
  localAgent,
  type LocalAgent,
  DomainError,
  UncertainExecutionError,
  requireString,
  type Run,
  type Workspace,
  type WorktreeEvidence,
} from "./domain.js";
import type { Store } from "./store.js";
import {
  chooseElementName,
  managedBranch,
  nameKey,
  type ElementName,
} from "./workspace-names.js";

const ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

async function text(
  cwd: string,
  args: string[],
  signal?: AbortSignal,
): Promise<string> {
  return (await git(cwd, args, undefined, signal)).toString("utf8").trim();
}

/** Inspect only tree/index entries: never recurse into a submodule worktree. */
async function rejectSubmodules(
  directory: string,
  revisions: string[],
  signal?: AbortSignal,
): Promise<void> {
  const commands = [
    ["ls-files", "--stage", "-z"],
    ...[...new Set(revisions)].map((revision) => [
      "ls-tree",
      "-r",
      "-z",
      "--full-tree",
      revision,
    ]),
  ];
  for (const args of commands) {
    const entries = await git(directory, args, 32 << 20, signal);
    if (
      entries
        .toString("utf8")
        .split("\0")
        .some((entry) => entry.startsWith("160000 "))
    )
      throw new DomainError(
        409,
        "Submodules are not supported in local workspaces; no checkout or worktree evidence is produced",
      );
  }
}

/** Validates a local repository and returns its real top-level path and HEAD. */
export async function inspectRepository(path: unknown): Promise<{
  path: string;
  head: string;
}> {
  const requested = requireString(path, "path", 1024);
  if (!isAbsolute(requested))
    throw new DomainError(400, "Repository path must be absolute");
  let real: string;
  try {
    real = realpathSync(requested);
    if (!statSync(real).isDirectory()) throw new Error("not a directory");
  } catch {
    throw new DomainError(400, "Repository path is not an existing directory");
  }
  let top: string;
  try {
    top = realpathSync(await text(real, ["rev-parse", "--show-toplevel"]));
  } catch {
    throw new DomainError(400, "Path is not inside a Git working tree");
  }
  if (top !== real)
    throw new DomainError(
      400,
      "Choose the repository's top-level folder, not a subfolder",
    );
  if ((await text(real, ["rev-parse", "--is-bare-repository"])) !== "false")
    throw new DomainError(400, "Bare repositories are not supported");
  let head: string;
  try {
    head = await text(real, ["rev-parse", "--verify", "HEAD^{commit}"]);
  } catch {
    throw new DomainError(400, "Repository has no commits yet");
  }
  if (!GIT_OBJECT_ID.test(head))
    throw new DomainError(409, "Unexpected HEAD format");
  await rejectSubmodules(real, [head]);
  return { path: real, head };
}

/**
 * The local branch the repository is on, recorded only when it is a direct
 * `refs/heads/` ref whose tip is the base commit. A detached HEAD, a symbolic
 * branch ref, a ref Git cannot list or a tip that moved since HEAD was read
 * records nothing, and a later Restore or Delete then has no base evidence
 * to rely on.
 */
async function baseRefAt(
  repositoryPath: string,
  head: string,
): Promise<string | undefined> {
  try {
    const ref = await text(repositoryPath, [
      "symbolic-ref",
      "-q",
      "--no-recurse",
      "HEAD",
    ]);
    if (!isBaseRef(ref)) return undefined;
    await git(repositoryPath, ["check-ref-format", ref]);
    // One listing that succeeds whether or not the ref is symbolic: a Git
    // failure records nothing instead of reading as "not symbolic".
    const listed = (
      await text(repositoryPath, [
        "for-each-ref",
        "--format=%(refname)%00%(symref)",
        ref,
      ])
    )
      .split("\n")
      .filter((line) => line.startsWith(`${ref}\0`));
    if (listed.length !== 1 || listed[0] !== `${ref}\0`) return undefined;
    const tip = await text(repositoryPath, [
      "rev-parse",
      "--verify",
      `${ref}^{commit}`,
    ]);
    return tip === head ? ref : undefined;
  } catch (error) {
    if (error instanceof UncertainExecutionError) throw error;
    return undefined;
  }
}

function inside(root: string, path: string): boolean {
  const child = relative(root, path);
  return child !== "" && !child.startsWith("..") && !isAbsolute(child);
}

// Names chosen by creations still in progress in this service, so that two
// concurrent creations never pick the same one before either is recorded.
const reservedSlugs = new Set<string>();
const reservedNames = new Map<string, Set<string>>();

async function reserveName(
  store: Store,
  repositoryPath: string,
): Promise<{ element: ElementName; release: () => void }> {
  const refs = await text(repositoryPath, [
    "for-each-ref",
    "--format=%(refname)",
    "refs/heads/argent/",
    "refs/remotes/",
  ]);
  const taken = store.takenNames(repositoryPath);
  // Never adopt an existing branch, whoever created it. A name whose branch a
  // known remote already has would also be refused at publication.
  for (const ref of refs.split("\n")) {
    const at = ref.indexOf("/argent/");
    if (
      ref.startsWith("refs/heads/argent/") ||
      (ref.startsWith("refs/remotes/") && at > "refs/remotes".length)
    )
      taken.slugs.add(ref.slice(at + "/argent/".length));
  }
  for (const slug of reservedSlugs) taken.slugs.add(slug);
  for (const name of reservedNames.get(repositoryPath) ?? [])
    taken.names.add(name);
  const element = chooseElementName(taken);
  const key = nameKey(element.name);
  const names = reservedNames.get(repositoryPath) ?? new Set<string>();
  reservedNames.set(repositoryPath, names);
  reservedSlugs.add(element.slug);
  names.add(key);
  return {
    element,
    release: () => {
      reservedSlugs.delete(element.slug);
      names.delete(key);
      if (!names.size) reservedNames.delete(repositoryPath);
    },
  };
}

/**
 * Creates branch `argent/<element>` at the repository's current commit in a
 * private worktree, then records it with its readable name. A failure removes
 * what it created.
 */
export async function createLocalWorkspace(
  store: Store,
  worktreeRoot: string,
  path: unknown,
  requestedAgent?: unknown,
): Promise<Workspace> {
  const agent = localAgent(requestedAgent);
  const repository = await inspectRepository(path);
  mkdirSync(worktreeRoot, { recursive: true, mode: 0o700 });
  const root = realpathSync(worktreeRoot);
  if (
    root === repository.path ||
    inside(repository.path, root) ||
    inside(root, repository.path)
  )
    throw new DomainError(
      400,
      "Repository and Argent's data directory must not contain each other",
    );
  const id = randomUUID();
  const baseRef = await baseRefAt(repository.path, repository.head);
  const { element, release } = await reserveName(store, repository.path);
  try {
    return await createReserved(
      store,
      root,
      { ...repository, baseRef },
      id,
      element,
      agent,
    );
  } finally {
    release();
  }
}

async function createReserved(
  store: Store,
  root: string,
  repository: { path: string; head: string; baseRef: string | undefined },
  id: string,
  element: ElementName,
  agent: LocalAgent,
): Promise<Workspace> {
  const branch = managedBranch(id, element.slug);
  const worktreePath = join(root, id);
  const local = {
    repositoryPath: repository.path,
    branch,
    baseSha: repository.head,
    worktreePath,
    element: element.slug,
    ...(repository.baseRef ? { baseRef: repository.baseRef } : {}),
  };
  // Git also accepts an existing empty directory. Reserve it ourselves first.
  await mkdir(worktreePath, { mode: 0o700 });
  const created = await directoryIdentity(worktreePath);
  let branchCreated = false;
  let registration: string | undefined;
  try {
    await git(repository.path, ["branch", branch, repository.head]);
    branchCreated = true;
    await git(repository.path, [
      "worktree",
      "add",
      "--quiet",
      "--no-checkout",
      worktreePath,
      branch,
    ]);
    registration = await worktreeIdentity(root, id, local);
    if ((await directoryIdentity(worktreePath)) !== created)
      throw new DomainError(409, "Worktree directory changed during creation");
    await git(worktreePath, ["reset", "--hard", repository.head]);
    if ((await worktreeIdentity(root, id, local)) !== registration)
      throw new DomainError(
        409,
        "Worktree registration changed during creation",
      );
    return store.createLocalWorkspace(
      id,
      local,
      randomUUID(),
      Date.now(),
      registration,
      agent,
    );
  } catch (error) {
    if (error instanceof UncertainExecutionError) throw error;
    // On failed registration remove at most the empty directory we reserved.
    // A replaced or unconfirmed registration is left for manual inspection.
    try {
      const remaining = await directoryIdentity(worktreePath).catch(
        (inspectionError: unknown) => {
          if ((inspectionError as NodeJS.ErrnoException).code === "ENOENT")
            return null;
          throw inspectionError;
        },
      );
      if (remaining !== null && remaining !== created) throw error;
      if (remaining !== null && registration) {
        if ((await worktreeIdentity(root, id, local)) !== registration)
          throw error;
        await git(worktreePath, [
          "worktree",
          "remove",
          "--force",
          "--",
          worktreePath,
        ]);
      } else if (remaining !== null) {
        await rmdir(worktreePath);
      }
      if (branchCreated) {
        // Compare and delete only the original tip, after its worktree is gone.
        if (
          (await text(repository.path, [
            "rev-parse",
            "--verify",
            `refs/heads/${branch}`,
          ])) === repository.head
        )
          await git(repository.path, ["branch", "-d", "--", branch]);
      }
    } catch (cleanupError) {
      if (cleanupError instanceof UncertainExecutionError) throw cleanupError;
    }
    throw error;
  }
}

/** Prepares and inspects real local worktrees for the worker. */
export class LocalWorktreeWorkspace implements WorkspaceAdapter {
  constructor(
    private readonly store: Store,
    private readonly worktreeRoot: string,
  ) {}

  async prepare(workspace: Workspace, signal?: AbortSignal): Promise<string> {
    const local = workspace.local;
    if (
      workspace.archiveStatus ||
      workspace.provider !== "local-worktree" ||
      !local ||
      !ID.test(workspace.id)
    )
      throw new DomainError(409, "Workspace is not a local worktree");
    // Never operate on a recorded path outside Argent's own worktree folder.
    if (
      local.worktreePath !== join(realpathSync(this.worktreeRoot), workspace.id)
    )
      throw new DomainError(409, "Worktree is outside Argent's data directory");
    if (!existsSync(local.worktreePath))
      throw new DomainError(409, "Worktree folder is missing");
    // Full names: --short would print heads/<branch> beside a same-named tag.
    const branch = await text(
      local.worktreePath,
      ["symbolic-ref", "--no-recurse", "HEAD"],
      signal,
    );
    if (branch !== `refs/heads/${local.branch}`)
      throw new DomainError(
        409,
        `Worktree is on ${branch.replace(/^refs\/heads\//, "")}, expected ${local.branch}`,
      );
    await rejectSubmodules(local.worktreePath, ["HEAD", local.baseSha], signal);
    return local.worktreePath;
  }

  /**
   * Argent's own record of what changed, read from Git after the agent exits.
   * It does not trust anything the agent said, and it is not a test result.
   */
  async verify(
    directory: string,
    run: Run,
    signal?: AbortSignal,
  ): Promise<WorktreeEvidence> {
    const local = this.store.getWorkspace(run.workspaceId).local;
    if (!local || local.worktreePath !== directory)
      throw new DomainError(409, "Run does not belong to this worktree");
    const headSha = await text(
      directory,
      ["rev-parse", "--verify", "HEAD^{commit}"],
      signal,
    );
    if (!GIT_OBJECT_ID.test(headSha))
      throw new DomainError(409, "Unexpected HEAD format");
    if (
      (await text(
        directory,
        ["symbolic-ref", "--no-recurse", "HEAD"],
        signal,
      )) !== `refs/heads/${local.branch}`
    )
      throw new DomainError(409, "Worktree branch changed during execution");
    const branch = local.branch;
    await rejectSubmodules(directory, [headSha, local.baseSha], signal);
    // Tracked changes against the base (committed or not), plus untracked files.
    const diff = await git(
      directory,
      ["diff", "--binary", "--no-ext-diff", "--no-textconv", local.baseSha],
      64 << 20,
      signal,
    );
    const untracked = await git(
      directory,
      ["ls-files", "--others", "--exclude-standard", "-z"],
      8 << 20,
      signal,
    );
    const changed = new Set(
      (
        await git(
          directory,
          [
            "diff",
            "--name-only",
            "-z",
            "--no-ext-diff",
            "--no-textconv",
            local.baseSha,
          ],
          8 << 20,
          signal,
        )
      )
        .toString("utf8")
        .split("\0")
        .filter(Boolean),
    );
    for (const file of untracked.toString("utf8").split("\0"))
      if (file) changed.add(file);
    const manifest = await untrackedManifest(directory, untracked, signal);
    await rejectSubmodules(directory, ["HEAD", local.baseSha], signal);
    signal?.throwIfAborted();
    return {
      kind: "worktree-record",
      contentHashVersion: 2,
      passed: true,
      simulation: false,
      tested: false,
      branch,
      baseSha: local.baseSha,
      headSha,
      changedFiles: changed.size,
      diffSha256: createHash("sha256")
        .update(`argent-worktree-v2:${diff.length}:`)
        .update(diff)
        .update(JSON.stringify(manifest))
        .digest("hex"),
    };
  }
}
