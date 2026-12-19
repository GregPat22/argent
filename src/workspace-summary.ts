// A cheap summary of a workspace for the list of every workspace (spec 0020,
// "The attention rule"). It is read from the store alone: no repository
// read, no network call, and no freshness claim for a check, so it can be
// read with the desktop's one-second poll for every listed workspace.
import type { RunStatus } from "./domain.js";
import type { PublicationStatus } from "./publication-record.js";

/** The newest agent run of a workspace. */
export interface SummaryAgentRun {
  /** Live desktop overlay. The command stays out of summaries and notifications. */
  awaitingPermission?: true;
  id: string;
  status: RunStatus;
  createdAt: number;
  /** The time of its last event once it reached a terminal state. */
  endedAt: number | null;
  /** The head in its worktree record, for a completed run. */
  headSha: string | null;
}

/** The newest check (approved setup and test), without freshness. */
export interface SummaryCheck {
  id: string;
  status: RunStatus;
  /** The recorded outcome, once a result exists. */
  outcome: "passed" | "failed" | null;
  headSha: string;
  endedAt: number | null;
}

export type SummaryPublication = Pick<
  PublicationStatus,
  "status" | "phase" | "headSha" | "url" | "repository" | "recordedAt"
>;

export interface WorkspaceSummary {
  kind: "workspace-summary";
  workspaceId: string;
  agent: SummaryAgentRun | null;
  check: SummaryCheck | null;
  publication: SummaryPublication | null;
}

/** At most this many workspaces are summarised in one request. */
export const SUMMARY_LIMIT = 100;

interface SummaryStore {
  getWorkspace(id: string): { id: string; provider: string };
  latestAgentRun(id: string): SummaryAgentRun | null;
  runEndedAt(id: string, status: RunStatus): number | null;
  publicationStatus(id: string): PublicationStatus | null;
  localChecks: {
    latestRecorded(
      workspaceId: string,
      operatorId: string,
    ): {
      id: string;
      status: RunStatus;
      headSha: string;
      result: { outcome: "passed" | "succeeded" | "failed" } | null;
    } | null;
  };
}

/**
 * The summary of one workspace. `operatorId` is the service's local command
 * operator; without it, or for a workspace that is not a local worktree, no
 * check is read.
 */
export function summarizeWorkspace(
  store: SummaryStore,
  workspaceId: string,
  operatorId: string | undefined,
): WorkspaceSummary {
  const workspace = store.getWorkspace(workspaceId);
  const local = workspace.provider === "local-worktree";
  const check =
    local && operatorId
      ? store.localChecks.latestRecorded(workspaceId, operatorId)
      : null;
  const receipt = local ? store.publicationStatus(workspaceId) : null;
  return {
    kind: "workspace-summary",
    workspaceId,
    agent: store.latestAgentRun(workspaceId),
    check: check && {
      id: check.id,
      status: check.status,
      outcome:
        check.result === null
          ? null
          : check.result.outcome === "failed"
            ? "failed"
            : "passed",
      headSha: check.headSha,
      endedAt: store.runEndedAt(check.id, check.status),
    },
    publication: receipt && {
      status: receipt.status,
      phase: receipt.phase,
      headSha: receipt.headSha,
      url: receipt.url,
      repository: receipt.repository,
      recordedAt: receipt.recordedAt,
    },
  };
}
