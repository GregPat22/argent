export type RunStatus =
  | "queued"
  | "running"
  | "cancelling"
  | "completed"
  | "failed"
  | "cancelled"
  | "needs_attention";

/** A full Git object ID: SHA-1 (40 hex digits) or SHA-256 (64). */
export const GIT_OBJECT_ID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

/**
 * A full local branch ref as recorded at workspace creation. The shape check
 * here is a store invariant; Git's own `check-ref-format` runs before recording.
 */
export function isBaseRef(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 1024 &&
    /^refs\/heads\/[^\0-\x20\x7f~^:?*[\\]+$/.test(value) &&
    !value.endsWith("/") &&
    !value.endsWith(".lock") &&
    !value.includes("..") &&
    !value.includes("//") &&
    !value.includes("@{")
  );
}

export type WorkspaceProvider = "local-simulation" | "local-worktree";

/** Real local execution details; present only for `local-worktree` workspaces. */
export interface LocalWorktree {
  repositoryPath: string;
  branch: string;
  baseSha: string;
  worktreePath: string;
  /** Element slug fixed at creation (`silver`); absent on older workspaces. */
  element?: string;
  /**
   * The full local branch ref the repository was on at creation
   * (`refs/heads/main`), when its tip was the base commit. Absent on older
   * workspaces and when the repository was on a detached HEAD.
   */
  baseRef?: string;
  /** The branch tip verified when the worktree was archived. */
  archivedTip?: string;
}

export function isCodexThread(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value)
  );
}

export type LocalAgent = "claude-code" | "codex";

export function localAgent(value: unknown): LocalAgent {
  if (value === undefined || value === "claude-code") return "claude-code";
  if (value === "codex") return value;
  throw new DomainError(400, "Choose Claude Code or Codex");
}

export interface Workspace {
  agent?: LocalAgent;
  id: string;
  repository: string;
  provider: WorkspaceProvider;
  state: "running" | "stopped";
  commitNeedsAttention?: true;
  archiveStatus?: "archived" | "needs_attention";
  /** A restore was started and its outcome could not be confirmed. */
  restoreNeedsAttention?: true;
  createdAt: number;
  local?: LocalWorktree;
  /** Display name a person can change; local workspaces only. */
  name?: string;
  /** The element's symbol, fixed at creation (`Ag`). */
  symbol?: string;
}

/** `edits`: no blanket command grant. `full`: commands without approval. */
export type PermissionMode = "edits" | "full";

/** Only plain model identifiers from the matching CLI initialization event. */
export function isReportedModel(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 128 &&
    /^[A-Za-z0-9][A-Za-z0-9._-]*$/.exec(value)?.[0] === value
  );
}

export interface ObservedAgentContext {
  permissionMode: PermissionMode;
  reportedModel: string | null;
}

export const effortLevels = ["low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof effortLevels)[number];
export interface RunOptions {
  model?: string;
  effort?: Effort;
}

export function runOptions(value: unknown): RunOptions {
  if (value === undefined) return {};
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => key !== "model" && key !== "effort")
  )
    throw new DomainError(400, "Invalid run options");
  const { model, effort } = value as Record<string, unknown>;
  if (
    model !== undefined &&
    (typeof model !== "string" ||
      !/^[a-zA-Z0-9._:][a-zA-Z0-9._:-]{0,63}$/.test(model))
  )
    throw new DomainError(
      400,
      "Use a model name of up to 64 letters, numbers, dots, underscores, colons or hyphens, starting without a hyphen.",
    );
  if (effort !== undefined && !effortLevels.includes(effort as Effort))
    throw new DomainError(400, "Unknown reasoning effort level");
  return {
    ...(model === undefined ? {} : { model }),
    ...(effort === undefined ? {} : { effort: effort as Effort }),
  };
}

export interface Run extends RunOptions {
  agent?: LocalAgent;
  id: string;
  workspaceId: string;
  task: string;
  status: RunStatus;
  simulation: boolean;
  permissionMode: PermissionMode;
  maxRuntimeMs: number;
  createdAt: number;
  deadlineAt: number | null;
  leaseToken: string | null;
  leaseExpiresAt: number | null;
}

export interface RunEvent {
  cursor: number;
  runId: string;
  type: string;
  data: Record<string, unknown>;
  createdAt: number;
}

export interface PermissionRequest {
  id: string;
  command: string;
}

export type RunView = Omit<Run, "leaseToken"> & {
  /** A snapshot of a live request. Never recover one from history. */
  permissionRequest?: PermissionRequest;
};

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface SimulationEvidence {
  kind: "simulation-artifact-check";
  passed: true;
  artifact: string;
  sha256: string;
  simulation: true;
}

/**
 * Argent's own inspection of a worktree after a real agent run. It records what
 * changed; it is not a test result and says so with `tested: false`.
 */
export interface WorktreeEvidence {
  kind: "worktree-record";
  passed: true;
  simulation: false;
  tested: false;
  branch: string;
  baseSha: string;
  headSha: string;
  changedFiles: number;
  diffSha256: string;
  /** Version 2 also binds untracked file contents and types. */
  contentHashVersion?: 2;
}

export type Evidence = SimulationEvidence | WorktreeEvidence;

export class DomainError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Cleanup could not establish that external execution has stopped. */
export class UncertainExecutionError extends DomainError {
  constructor() {
    super(
      409,
      "Local process termination is unconfirmed; workspace remains blocked",
    );
  }
}

/**
 * The longest message a run accepts, in UTF-16 units like the composer counts.
 * A local message goes to the agent's stdin, so nothing but the size of the
 * history that the window reads every second bounds it. Simulated history
 * exports keep their own fixed bound (`continuity.ts`).
 */
export const TASK_CHARACTERS = Object.freeze({ local: 20000, simulated: 4000 });

/**
 * The longest recorded log line. A local agent's reply is what the person
 * reads to decide, so it gets room; every other line is a short label or error.
 */
export const LOG_CHARACTERS = Object.freeze({ reply: 65536, line: 2048 });

export function requireString(
  value: unknown,
  name: string,
  max = 4000,
): string {
  if (
    typeof value !== "string" ||
    value.trim().length === 0 ||
    value.length > max ||
    value.includes("\0")
  ) {
    throw new DomainError(
      400,
      `${name} must be a non-empty string of at most ${max} characters`,
    );
  }
  return value;
}

export function requireInteger(
  value: unknown,
  name: string,
  min: number,
  max: number,
): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < min ||
    value > max
  ) {
    throw new DomainError(
      400,
      `${name} must be an integer from ${min} to ${max}`,
    );
  }
  return value;
}

/** Untrusted live display data; not persisted execution or test evidence. */
export interface WorkspaceChange {
  path: string;
  previousPath: string | null;
  status: "added" | "modified" | "deleted" | "renamed" | "typechanged";
  oldMode: string | null;
  newMode: string | null;
  binary: boolean;
  diff: string;
}

export interface WorkspaceChanges {
  kind: "workspace-changes";
  workspaceId: string;
  baseSha: string;
  headSha: string;
  simulation: false;
  tested: false;
  consistency: "live";
  files: WorkspaceChange[];
}
