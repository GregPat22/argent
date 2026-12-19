import assert from "node:assert/strict";
import { test } from "node:test";
import type { Workspace } from "../src/domain.js";
import type { WorkspaceSummary } from "../src/workspace-summary.js";
import {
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
      "Claude Code failed",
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
  assert.deepEqual(seen, ["one Claude Code failed"]);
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
