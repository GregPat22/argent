import type { Workspace } from "../domain.js";
import type { WorkspaceSummary } from "../workspace-summary.js";
import { attention } from "../../ui/attention.js";
import { lineText } from "../../ui/cards.js";

/** The desktop calls that write an intent record before they act. */
export const OPERATIONS: ReadonlySet<string> = new Set([
  "commitStagedChanges",
  "publishDraft",
  "archiveWorkspace",
  "restoreWorkspace",
]);

/**
 * Only transitions observed during this window's lifetime can raise a banner.
 *
 * The store records a commit, publication or archive as needing attention
 * before the operation runs, so that a crash leaves it uncertain. While this
 * window's own request for one is still in flight that record is not yet an
 * outcome: `busy` names those workspaces, and their reading is skipped. Once
 * the request settles, a record still uncertain raises its banner as usual.
 */
export class AttentionNotifications {
  private last = new Map<string, string>();

  observe(
    workspaces: ReadonlyMap<string, Workspace>,
    summaries: WorkspaceSummary[],
    notify: (workspace: Workspace, reason: string) => void,
    busy: ReadonlySet<string> = new Set(),
  ): void {
    const next = new Map<string, string>();
    for (const summary of summaries) {
      const workspace = workspaces.get(summary.workspaceId);
      if (!workspace) continue;
      if (busy.has(workspace.id)) {
        const prior = this.last.get(workspace.id);
        if (prior !== undefined) next.set(workspace.id, prior);
        continue;
      }
      const decision = attention(workspace, summary, Date.now());
      const reason =
        decision?.state === "needs" ? lineText(decision.reason) : "";
      const prior = this.last.get(workspace.id);
      next.set(workspace.id, reason);
      if (reason && prior !== undefined && prior !== reason)
        notify(workspace, reason);
    }
    this.last = next;
  }
}
