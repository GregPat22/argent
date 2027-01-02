import type { Page, Workspace } from "../domain.js";
import type { WorkspaceSummary } from "../workspace-summary.js";
import type { BridgeReply } from "./contracts.js";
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
 * Only transitions observed while the app is open can raise a banner.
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

/**
 * Passes the window's requests to the service and watches the answers for a
 * new reason to act. The window reads every second while it exists. With the
 * window closed and the app still running, `readClosed` takes the same
 * readings instead, so a waiting agent is not silent.
 */
export class AttentionMonitor {
  private readonly notifications = new AttentionNotifications();
  private readonly listed = new Map<string, Workspace>();
  /** The commit, publication, archive and restore requests in flight. */
  private readonly operating = new Map<string, number>();
  /** The workspaces the window last asked about. */
  private watched: string[] = [];

  constructor(
    private readonly send: (
      method: unknown,
      args: unknown,
    ) => Promise<BridgeReply>,
    private readonly notify: (workspace: Workspace, reason: string) => void,
  ) {}

  async call(method: unknown, args: unknown): Promise<BridgeReply> {
    if (method === "workspaceSummaries" && Array.isArray(args)) {
      const ids: unknown = args[0];
      if (Array.isArray(ids))
        this.watched = ids.filter((id) => typeof id === "string");
    }
    return this.read(method, args, () => true);
  }

  /** One reading without a window. `closed` turns false once one opens. */
  async readClosed(closed: () => boolean): Promise<void> {
    const page = await this.read("listWorkspaces", [], closed);
    if (!page.ok || !closed()) return;
    const ids = this.watched.length
      ? this.watched
      : (page.value as Page<Workspace>).items
          .filter((workspace) => workspace.local)
          .map((workspace) => workspace.id);
    if (ids.length) await this.read("workspaceSummaries", [ids], closed);
  }

  private async read(
    method: unknown,
    args: unknown,
    current: () => boolean,
  ): Promise<BridgeReply> {
    // A summary read that overlaps one of the window's own commit,
    // publication or archive requests says nothing yet about its outcome.
    const overlapping = new Set(this.operating.keys());
    const target =
      typeof method === "string" &&
      OPERATIONS.has(method) &&
      Array.isArray(args) &&
      typeof args[0] === "string"
        ? args[0]
        : null;
    if (target)
      this.operating.set(target, (this.operating.get(target) ?? 0) + 1);
    let reply;
    try {
      reply = await this.send(method, args);
    } finally {
      if (target) {
        const count = this.operating.get(target)! - 1;
        if (count) this.operating.set(target, count);
        else this.operating.delete(target);
      }
    }
    for (const id of this.operating.keys()) overlapping.add(id);
    // A window that opened meanwhile has its own, newer readings.
    if (!reply.ok || !current()) return reply;
    if (method === "listWorkspaces") {
      for (const workspace of (reply.value as Page<Workspace>).items)
        this.listed.set(workspace.id, workspace);
    } else if (method === "getWorkspace") {
      const workspace = reply.value as Workspace;
      this.listed.set(workspace.id, workspace);
    } else if (method === "workspaceSummaries") {
      this.notifications.observe(
        this.listed,
        reply.value as WorkspaceSummary[],
        this.notify,
        overlapping,
      );
    }
    return reply;
  }
}
