import assert from "node:assert/strict";
import { test } from "node:test";
import type { Workspace } from "../src/domain.js";
import type { WorkspaceSummary } from "../src/workspace-summary.js";
import {
  AttentionMonitor,
  AttentionNotifications,
  OPERATIONS,
} from "../src/desktop/attention-notifications.js";
import { attention, needingYou } from "../ui/attention.js";
import { lineText } from "../ui/cards.js";

// Spec 0020, "The attention rule": every workspace is in exactly one state,
// with the first matching reason, from the store's summary alone.

const A = "abc1234" + "0".repeat(33);
const D = "def5678" + "0".repeat(33);
const NOW = 1_000_000;

const workspace = (id = "one", more: Partial<Workspace> = {}): Workspace => ({
  id,
  provider: "local-worktree",
  repository: "/repo",
  state: "running",
  createdAt: 1,
  local: {
    repositoryPath: "/repo",
    worktreePath: `/worktrees/${id}`,
    branch: `argent/${id}`,
    baseSha: "9".repeat(40),
  },
  ...more,
});

const summary = (more: Partial<WorkspaceSummary> = {}): WorkspaceSummary => ({
  kind: "workspace-summary",
  workspaceId: "one",
  agent: null,
  check: null,
  publication: null,
  ...more,
});
type Agent = NonNullable<WorkspaceSummary["agent"]>;
type Check = NonNullable<WorkspaceSummary["check"]>;
const agent = (status: Agent["status"], more: Partial<Agent> = {}): Agent => ({
  id: "r",
  status,
  createdAt: 100,
  endedAt: ["queued", "running", "cancelling"].includes(status) ? null : 200,
  headSha: status === "completed" ? A : null,
  ...more,
});
const check = (
  status: Check["status"],
  outcome: Check["outcome"] = null,
  more: Partial<Check> = {},
): Check => ({
  id: "c",
  status,
  outcome,
  headSha: D,
  endedAt: ["queued", "running", "cancelling"].includes(status) ? null : 300,
  ...more,
});
const published = (
  more: Partial<NonNullable<WorkspaceSummary["publication"]>> = {},
): NonNullable<WorkspaceSummary["publication"]> => ({
  status: "published",
  phase: "complete",
  headSha: A,
  url: "https://github.com/example/project/pull/124",
  repository: "example/project",
  recordedAt: 400,
  ...more,
});

function seen(found: ReturnType<typeof attention>): [string, string, number] {
  assert.ok(found);
  return [found.state, lineText(found.reason), found.rank];
}

test("Needs you: the first matching reason, in the spec's order", () => {
  const rows: [Workspace, WorkspaceSummary, string, number][] = [
    [
      workspace(),
      summary({
        agent: agent("running", { awaitingPermission: true }),
        check: check("failed"),
      }),
      "Claude Code needs permission",
      2,
    ],
    [
      workspace(),
      summary({ agent: agent("needs_attention"), check: check("failed") }),
      "Outcome unknown · needs inspection",
      0,
    ],
    [
      workspace(),
      summary({ check: check("needs_attention") }),
      "Outcome unknown · needs inspection",
      0,
    ],
    [
      workspace("one", { commitNeedsAttention: true }),
      summary({ agent: agent("failed") }),
      "Commit outcome unknown",
      1,
    ],
    [
      workspace(),
      summary({
        publication: published({
          status: "needs_attention",
          phase: "push",
          url: null,
        }),
      }),
      "Draft publication needs inspection",
      1,
    ],
    [
      workspace("one", { archiveStatus: "needs_attention", state: "stopped" }),
      summary(),
      "Archive needs inspection",
      1,
    ],
    [
      workspace("one", {
        archiveStatus: "archived",
        restoreNeedsAttention: true,
        state: "stopped",
      }),
      summary(),
      "Restore needs inspection",
      1,
    ],
    [
      workspace(),
      summary({ agent: agent("failed"), check: check("completed", "failed") }),
      "Last task failed",
      2,
    ],
    // The check failed after the newest turn ended (200 < 300).
    [
      workspace(),
      summary({
        agent: agent("completed"),
        check: check("completed", "failed"),
      }),
      "Checks failed on def5678",
      3,
    ],
    // Failed before a result counts as failed.
    [
      workspace(),
      summary({ check: check("failed") }),
      "Checks failed on def5678",
      3,
    ],
  ];
  for (const [space, record, text, rank] of rows)
    assert.deepEqual(seen(attention(space, record, NOW)), [
      "needs",
      text,
      rank,
    ]);
});

test("a failed check is not a reason once an agent turn has ended since", () => {
  const found = attention(
    workspace(),
    summary({
      agent: agent("completed", { endedAt: 500 }),
      check: check("completed", "failed"),
    }),
    NOW,
  );
  assert.deepEqual(seen(found), ["ready", "abc1234 recorded · not tested", 9]);
});

test("Working: an agent run or check queued, running or cancelling", () => {
  const rows: [WorkspaceSummary, string][] = [
    [summary({ agent: agent("queued") }), "Claude Code queued"],
    // 3 minutes and some seconds since the run was created.
    [
      summary({ agent: agent("running", { createdAt: NOW - 200_000 }) }),
      "Claude Code working · 3m",
    ],
    [summary({ agent: agent("cancelling") }), "Stopping Claude Code"],
    [summary({ check: check("queued") }), "Check queued · def5678"],
    [summary({ check: check("running") }), "Checks running · def5678"],
    [summary({ check: check("cancelling") }), "Stopping the check · def5678"],
  ];
  for (const [record, text] of rows)
    assert.deepEqual(seen(attention(workspace(), record, NOW)), [
      "working",
      text,
      9,
    ]);
});

test("Ready for a decision: the most recent turn, check or publication line", () => {
  const rows: [Workspace, WorkspaceSummary, string][] = [
    [workspace(), summary(), "No task yet"],
    [
      workspace(),
      summary({ agent: agent("completed") }),
      "abc1234 recorded · not tested",
    ],
    [
      workspace(),
      summary({ agent: agent("cancelled") }),
      "Claude Code cancelled",
    ],
    // A check after the turn is the newer line; its freshness is not claimed.
    [
      workspace(),
      summary({
        agent: agent("completed"),
        check: check("completed", "passed"),
      }),
      "Checks passed on def5678",
    ],
    [
      workspace(),
      summary({ agent: agent("completed"), check: check("cancelled") }),
      "Check cancelled · def5678",
    ],
    [
      workspace(),
      summary({
        agent: agent("completed"),
        check: check("completed", "passed"),
        publication: published(),
      }),
      "Draft #124 · abc1234",
    ],
    [
      workspace(),
      summary({
        publication: published({
          url: "https://github.com/other/project/pull/124",
        }),
      }),
      "Draft · abc1234",
    ],
    [
      workspace("one", { archiveStatus: "archived", state: "stopped" }),
      summary({ agent: agent("completed") }),
      "Archived · branch kept",
    ],
  ];
  for (const [space, record, text] of rows)
    assert.deepEqual(seen(attention(space, record, NOW)), ["ready", text, 9]);
});

test("demos and unread summaries have no state", () => {
  assert.equal(attention(workspace(), undefined, NOW), null);
  assert.equal(
    attention(
      {
        id: "demo",
        provider: "local-simulation",
        repository: "https://github.com/test/repo",
        state: "running",
        createdAt: 1,
      },
      summary({ agent: agent("failed") }),
      NOW,
    ),
    null,
  );
});

test("Needs you lists other workspaces by reason, then most recent first", () => {
  const spaces = ["in-view", "failed-old", "failed-new", "unknown", "fine"].map(
    (id) => workspace(id),
  );
  const summaries = new Map<string, WorkspaceSummary>([
    ["in-view", summary({ workspaceId: "in-view", agent: agent("failed") })],
    [
      "failed-old",
      summary({
        workspaceId: "failed-old",
        agent: agent("failed", { endedAt: 200 }),
      }),
    ],
    [
      "failed-new",
      summary({
        workspaceId: "failed-new",
        agent: agent("failed", { endedAt: 900 }),
      }),
    ],
    [
      "unknown",
      summary({ workspaceId: "unknown", agent: agent("needs_attention") }),
    ],
    ["fine", summary({ workspaceId: "fine", agent: agent("completed") })],
  ]);
  assert.deepEqual(
    needingYou(spaces, summaries, "in-view", NOW).map(
      (item) => item.workspace.id,
    ),
    ["unknown", "failed-new", "failed-old"],
  );
});

test("native notifications follow new attention reasons and stay quiet at launch and across repeated polls", () => {
  const seen: string[] = [];
  const notifications = new AttentionNotifications();
  const workspaces = new Map([["one", workspace()]]);
  const observe = (item: WorkspaceSummary) =>
    notifications.observe(workspaces, [item], (ws, reason) =>
      seen.push(ws.id + " " + reason),
    );
  observe(summary({ agent: agent("failed") }));
  observe(summary({ agent: agent("completed") }));
  observe(summary({ agent: agent("running") }));
  assert.deepEqual(seen, []);
  observe(summary({ agent: agent("failed") }));
  observe(summary({ agent: agent("failed") }));
  assert.deepEqual(seen, ["one Last task failed"]);
  observe(summary({ agent: agent("needs_attention") }));
  assert.equal(seen.at(-1), "one Outcome unknown · needs inspection");
});

test("a commit, publication or archive still in flight raises no banner until it settles", () => {
  const seen: string[] = [];
  const notifications = new AttentionNotifications();
  const workspaces = new Map([["one", workspace()]]);
  const observe = (item: WorkspaceSummary, busy: string[] = []) =>
    notifications.observe(
      workspaces,
      [item],
      (ws, reason) => seen.push(ws.id + " " + reason),
      new Set(busy),
    );
  const pushing = summary({
    publication: published({
      status: "needs_attention",
      phase: "push",
      url: null,
    }),
  });
  observe(summary({ agent: agent("completed") }));
  // The intent row is written before the push: not yet an outcome.
  observe(pushing, ["one"]);
  observe(pushing, ["one"]);
  assert.deepEqual(seen, []);
  // It completed: the receipt is published, and nothing was ever raised.
  observe(summary({ publication: published() }));
  assert.deepEqual(seen, []);
  // A request that settles with the record still uncertain raises it once.
  observe(pushing, ["one"]);
  observe(pushing);
  observe(pushing);
  assert.deepEqual(seen, ["one Draft publication needs inspection"]);
  assert.deepEqual([...OPERATIONS].sort(), [
    "archiveWorkspace",
    "commitStagedChanges",
    "publishDraft",
    "restoreWorkspace",
  ]);
});

/** A service whose workspace and summary readings the test controls. */
function monitored() {
  const seen: string[] = [];
  const asked: unknown[][] = [];
  const service = {
    connected: true,
    workspaces: [workspace()],
    items: [summary({ agent: agent("running") })],
    /** Runs while a reading is on its way back. */
    during: () => {},
  };
  const monitor = new AttentionMonitor(
    async (method, args) => {
      asked.push([method, args]);
      if (!service.connected) return { ok: false, error: "disconnected" };
      const value =
        method === "listWorkspaces"
          ? { items: service.workspaces, nextCursor: null }
          : method === "workspaceSummaries"
            ? service.items
            : null;
      if (method === "workspaceSummaries") service.during();
      return { ok: true, value };
    },
    (ws, reason) => seen.push(ws.id + " " + reason),
  );
  const fromWindow = async () => {
    await monitor.call("listWorkspaces", []);
    await monitor.call("workspaceSummaries", [["one"]]);
  };
  return { seen, asked, service, monitor, fromWindow };
}

test("a closed window still notifies once of a new reason to act", async () => {
  const { seen, asked, service, monitor, fromWindow } = monitored();
  const closed = () => true;
  await fromWindow();
  await monitor.readClosed(closed);
  assert.deepEqual(seen, []);
  const waiting = agent("running");
  service.items = [
    summary({ agent: { ...waiting!, awaitingPermission: true } }),
  ];
  await monitor.readClosed(closed);
  await monitor.readClosed(closed);
  assert.deepEqual(seen, ["one Claude Code needs permission"]);
  // The window that opens next reads the same reason: no second banner.
  await fromWindow();
  assert.deepEqual(seen, ["one Claude Code needs permission"]);
  // It only ever reads the two lists the window itself reads.
  assert.deepEqual(
    [...new Set(asked.map(([method]) => method))],
    ["listWorkspaces", "workspaceSummaries"],
  );
});

test("a reason already known before the window closed stays quiet", async () => {
  const { seen, service, monitor, fromWindow } = monitored();
  service.items = [summary({ agent: agent("failed") })];
  await fromWindow();
  await monitor.readClosed(() => true);
  assert.deepEqual(seen, []);
});

test("a window closed before its first reading starts from a quiet one", async () => {
  const { seen, asked, service, monitor } = monitored();
  service.items = [summary({ agent: agent("failed") })];
  await monitor.readClosed(() => true);
  assert.deepEqual(asked.at(-1), ["workspaceSummaries", [["one"]]]);
  assert.deepEqual(seen, []);
});

test("a closed-window reading overtaken by a new window is discarded", async () => {
  const { seen, service, monitor, fromWindow } = monitored();
  await fromWindow();
  let open = false;
  service.items = [summary({ agent: agent("failed") })];
  service.during = () => {
    open = true;
  };
  await monitor.readClosed(() => !open);
  assert.deepEqual(seen, []);
  service.during = () => {};
  await fromWindow();
  assert.deepEqual(seen, ["one Last task failed"]);
});

test("a disconnected service raises nothing while the window is closed", async () => {
  const { seen, asked, service, monitor, fromWindow } = monitored();
  await fromWindow();
  service.connected = false;
  await monitor.readClosed(() => true);
  assert.deepEqual(asked.at(-1), ["listWorkspaces", []]);
  service.connected = true;
  service.items = [summary({ agent: agent("failed") })];
  await monitor.readClosed(() => true);
  assert.deepEqual(seen, ["one Last task failed"]);
});

test("a draft still being published when the window closes is not an outcome", async () => {
  const seen: string[] = [];
  let finish = () => {};
  const pushing = summary({
    publication: published({
      status: "needs_attention",
      phase: "push",
      url: null,
    }),
  });
  let items = [summary({ agent: agent("completed") })];
  const monitor = new AttentionMonitor(
    async (method) => {
      if (method === "publishDraft")
        await new Promise<void>((resolve) => (finish = resolve));
      return {
        ok: true,
        value:
          method === "listWorkspaces"
            ? { items: [workspace()], nextCursor: null }
            : items,
      };
    },
    (ws, reason) => seen.push(ws.id + " " + reason),
  );
  await monitor.call("listWorkspaces", []);
  await monitor.call("workspaceSummaries", [["one"]]);
  const publishing = monitor.call("publishDraft", ["one"]);
  items = [pushing];
  await monitor.readClosed(() => true);
  assert.deepEqual(seen, []);
  finish();
  await publishing;
  await monitor.readClosed(() => true);
  assert.deepEqual(seen, ["one Draft publication needs inspection"]);
});

test("a draft that starts publishing during a reading is not an outcome yet", async () => {
  const seen: string[] = [];
  let finish = () => {};
  let publishing: Promise<unknown> | undefined;
  let items = [summary({ agent: agent("completed") })];
  let publishes = false;
  const monitor = new AttentionMonitor(
    async (method) => {
      if (method === "publishDraft")
        await new Promise<void>((resolve) => (finish = resolve));
      // The person confirms after this reading was asked for.
      if (method === "workspaceSummaries" && publishes)
        publishing ??= monitor.call("publishDraft", ["one"]);
      return {
        ok: true,
        value:
          method === "listWorkspaces"
            ? { items: [workspace()], nextCursor: null }
            : items,
      };
    },
    (ws, reason) => seen.push(ws.id + " " + reason),
  );
  await monitor.call("listWorkspaces", []);
  await monitor.call("workspaceSummaries", [["one"]]);
  publishes = true;
  items = [
    summary({
      publication: published({
        status: "needs_attention",
        phase: "push",
        url: null,
      }),
    }),
  ];
  await monitor.call("workspaceSummaries", [["one"]]);
  assert.deepEqual(seen, []);
  finish();
  await publishing;
});
