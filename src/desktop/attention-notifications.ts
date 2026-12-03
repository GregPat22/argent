import type { Workspace } from "../domain.js";
import type { WorkspaceSummary } from "../workspace-summary.js";
import { attention } from "../../ui/attention.js";
import { lineText } from "../../ui/cards.js";

/** Only transitions observed during this window's lifetime can raise a banner. */
export class AttentionNotifications {
  private last = new Map<string, string>();

  observe(
    workspaces: ReadonlyMap<string, Workspace>,
    summaries: WorkspaceSummary[],
    notify: (workspace: Workspace, reason: string) => void,
  ): void {
    const next = new Map<string, string>();
    for (const summary of summaries) {
      const workspace = workspaces.get(summary.workspaceId);
      if (!workspace) continue;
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
