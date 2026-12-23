import { agentName } from "./agent.js";
// The attention rule (spec 0020, "The attention rule"): each local workspace
// is in exactly one state, Needs you, Working or Ready for a decision, with
// one reason line. Everything here comes from the workspace record and its
// summary or a commit receipt seen in this window: no repository read and
// nothing the agent wrote. No DOM.
import type { WorkspaceSummary } from "../src/desktop/contracts.js";
import type { Workspace } from "../src/domain.js";
import { draftNumber, type Head, type Part } from "./cards.js";
import { isLocal, isWorking } from "./model.js";

export type AttentionState = "needs" | "working" | "ready";

export interface Attention {
  state: AttentionState;
  /**
   * Needs you's order: 0, an uncertain run or check; 1, an uncertain commit,
   * publication or archive; 2, a failed agent run; 3, a failed check.
   */
  rank: number;
  /** The newest time among the records: within a rank, most recent first. */
  at: number;
  reason: Part[];
}

const checkFailed = (check: WorkspaceSummary["check"]): boolean =>
  !!check &&
  (check.outcome === "failed" ||
    (check.status === "failed" && check.outcome === null));

/** Whole minutes since a time, as the sidebar's working line shows them. */
function minutes(since: number, now: number): string {
  return `${Math.max(0, Math.floor((now - since) / 60_000))}m`;
}

/**
 * The state and reason of one workspace, or null for a workspace the rule
 * does not cover (a scripted demo) or one whose summary is not read yet.
 */
export function attention(
  workspace: Workspace,
  summary: WorkspaceSummary | undefined,
  now: number,
  commit?: Head,
): Attention | null {
  if (!isLocal(workspace) || !summary) return null;
  const { agent, check, publication } = summary;
  const name = agentName(workspace.agent);
  const at = Math.max(
    workspace.createdAt,
    agent ? (agent.endedAt ?? agent.createdAt) : 0,
    check?.endedAt ?? 0,
    publication?.recordedAt ?? 0,
  );
  const needs = (rank: number, ...reason: Part[]): Attention => ({
    state: "needs",
    rank,
    at,
    reason,
  });

  // 1. Needs you, with the first matching reason.
  if (
    agent?.status === "needs_attention" ||
    check?.status === "needs_attention"
  )
    return needs(0, "Outcome unknown · needs inspection");
  if (workspace.commitNeedsAttention) return needs(1, "Commit outcome unknown");
  if (publication?.status === "needs_attention")
    return needs(1, "Draft publication needs inspection");
  if (workspace.archiveStatus === "needs_attention")
    return needs(1, "Archive needs inspection");
  if (workspace.restoreNeedsAttention)
    return needs(1, "Restore needs inspection");
  if (agent?.awaitingPermission) return needs(2, name + " needs permission");
  if (agent?.status === "failed") return needs(2, "Last task failed");
  if (
    check &&
    checkFailed(check) &&
    !(agent?.endedAt && check.endedAt && agent.endedAt > check.endedAt)
  )
    return needs(3, "Checks failed on ", { commit: check.headSha });

  // 2. Working: an agent run or check is queued, running or cancelling.
  const working = (...reason: Part[]): Attention => ({
    state: "working",
    rank: 9,
    at,
    reason,
  });
  if (agent && isWorking(agent.status))
    return agent.status === "queued"
      ? working(name + " queued")
      : agent.status === "cancelling"
        ? working("Stopping " + name)
        : working(`${name} working · ${minutes(agent.createdAt, now)}`);
  if (check && isWorking(check.status)) {
    const commit = { commit: check.headSha };
    return check.status === "queued"
      ? working("Check queued · ", commit)
      : check.status === "cancelling"
        ? working("Stopping the check · ", commit)
        : working("Checks running · ", commit);
  }

  // 3. Ready for a decision: the most recent of the turn, commit, check or
  // publication lines. A check's freshness is never claimed here.
  const ready = (...reason: Part[]): Attention => ({
    state: "ready",
    rank: 9,
    at,
    reason,
  });
  if (workspace.archiveStatus === "archived")
    return ready("Archived · branch kept");
  const lines: { at: number; reason: Part[] }[] = [];
  if (commit)
    lines.push({
      at: commit.at,
      reason: [{ commit: commit.sha }, " committed · not tested"],
    });
  if (agent?.endedAt) {
    if (agent.status === "completed" && agent.headSha)
      lines.push({
        at: agent.endedAt,
        reason: [{ commit: agent.headSha }, " recorded · not tested"],
      });
    else if (agent.status === "cancelled")
      lines.push({ at: agent.endedAt, reason: [name + " cancelled"] });
  }
  if (check?.endedAt) {
    const commit = { commit: check.headSha };
    lines.push({
      at: check.endedAt,
      reason:
        check.outcome === "passed"
          ? ["Checks passed on ", commit]
          : check.outcome === "failed"
            ? ["Checks failed on ", commit]
            : check.status === "cancelled"
              ? ["Check cancelled · ", commit]
              : ["Check failed before a result · ", commit],
    });
  }
  if (publication?.status === "published") {
    const number = draftNumber(publication.url, publication.repository);
    lines.push({
      at: publication.recordedAt,
      reason: [
        number === null ? "Draft · " : `Draft #${number} · `,
        { commit: publication.headSha },
      ],
    });
  }
  const newest = lines.sort((a, b) => b.at - a.at)[0];
  return ready(...(newest ? newest.reason : ["No task yet"]));
}

/** The workspaces other than the one in view that need the person, in order. */
export function needingYou(
  workspaces: readonly Workspace[],
  summaries: ReadonlyMap<string, WorkspaceSummary>,
  inView: string,
  now: number,
): { workspace: Workspace; attention: Attention }[] {
  const listed: { workspace: Workspace; attention: Attention }[] = [];
  for (const workspace of workspaces) {
    if (workspace.id === inView) continue;
    const found = attention(workspace, summaries.get(workspace.id), now);
    if (found?.state === "needs") listed.push({ workspace, attention: found });
  }
  return listed.sort(
    (a, b) =>
      a.attention.rank - b.attention.rank || b.attention.at - a.attention.at,
  );
}
