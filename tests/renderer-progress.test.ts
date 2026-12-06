import assert from "node:assert/strict";
import { test } from "node:test";
import type { RunEvent, RunView, Workspace } from "../src/domain.js";
import type { LocalCheckView } from "../src/local-checks.js";
import type { PublicationStatus } from "../src/publication-record.js";
import { lineText } from "../ui/cards.js";
import {
  checkLine,
  elapsed,
  nextStep,
  publicationLine,
  recordLine,
  runLine,
  toolCounts,
  type NextInput,
} from "../ui/progress.js";

// Spec 0020, "Progress lines" and "The next step": every row, from Argent's
// records only.

const A = "abc1234" + "0".repeat(33);
const D = "def5678" + "0".repeat(33);
const BASE = "9f3c2e1" + "0".repeat(33);
const AGENT_TEXT: readonly [string, string, string, string] = [
  "all tests pass",
  "feat: commit name",
  "src/secret-file.ts",
  "**Markdown** `code`",
];

const run = (
  status: RunView["status"],
  more: Partial<RunView> = {},
): RunView => ({
  id: "r1",
  workspaceId: "one",
  task: "a task",
  status,
  simulation: false,
  permissionMode: "edits",
  maxRuntimeMs: 600_000,
  createdAt: 1_000,
  deadlineAt: null,
  leaseExpiresAt: null,
  ...more,
});

let cursor = 0;
const event = (
  type: string,
  createdAt: number,
  data: Record<string, unknown> = {},
): RunEvent => ({ cursor: ++cursor, runId: "r1", type, data, createdAt });
const log = (kind: string, request?: string, text = AGENT_TEXT[0]) =>
  event("agent.log", 5_000, {
    kind,
    text,
    ...(request ? { request } : {}),
  });

const workspace = (more: Partial<Workspace> = {}): Workspace => ({
  id: "one",
  provider: "local-worktree",
  repository: "/repo",
  state: "running",
  createdAt: 1,
  local: {
    repositoryPath: "/repo",
    worktreePath: "/worktrees/one",
    branch: "argent/one",
    baseSha: BASE,
  },
  ...more,
});

function check(
  status: LocalCheckView["status"],
  outcome?: "passed" | "failed",
  freshness: LocalCheckView["freshness"] = "current",
  headSha = A,
): LocalCheckView {
  return {
    kind: "local-check",
    id: "check",
    workspaceId: "one",
    headSha,
    createdAt: 10_000,
    status,
    freshness,
    result: outcome
      ? {
          policy: "argent-local-check-v1",
          headSha,
          baseSha: BASE,
          treeId: "c".repeat(40),
          consentId: "consent",
          reviewIdentity: "d".repeat(64),
          configurationIdentity: "e".repeat(64),
          outcome,
          judgingChangeCount: 0,
          phases: [
            {
              action: "setup",
              argv: ["npm", "ci"],
              outcome: "exited",
              exitCode: 0,
              signal: null,
              startedAt: 1,
              durationMs: 20_000,
              stdout: { bytes: 0, sha256: "f".repeat(64) },
              stderr: { bytes: 0, sha256: "0".repeat(64) },
            },
            {
              action: "test",
              argv: ["npm", "test"],
              outcome: "exited",
              exitCode: outcome === "passed" ? 0 : 1,
              signal: null,
              startedAt: 3,
              durationMs: 21_000,
              stdout: { bytes: 0, sha256: "f".repeat(64) },
              stderr: { bytes: 0, sha256: "0".repeat(64) },
            },
          ],
        }
      : null,
  };
}

const receipt = (more: Partial<PublicationStatus> = {}): PublicationStatus => ({
  workspaceId: "one",
  identity: "i".repeat(64),
  repository: "example/project",
  baseBranch: "main",
  baseSha: BASE,
  branch: "argent/one",
  headSha: A,
  phase: "complete",
  status: "published",
  url: "https://github.com/example/project/pull/123",
  recordedAt: 1_000,
  ...more,
});

test("durations read as seconds, then minutes with two-digit seconds", () => {
  assert.equal(elapsed(0), "0s");
  assert.equal(elapsed(41_900), "41s");
  assert.equal(elapsed(62_000), "1m 02s");
  assert.equal(elapsed(134_000), "2m 14s");
  assert.equal(elapsed(-5), "0s");
});

test("each agent run state has its line, timed from run.started", () => {
  const started = event("run.started", 2_000);
  const line = (status: RunView["status"], events: RunEvent[], now = 0) =>
    runLine(run(status), events, "the CLI exited 1", now);

  assert.equal(lineText(line("queued", []).parts), "Queued");
  assert.equal(line("queued", []).tone, "running");
  assert.equal(
    lineText(line("running", [started], 74_000).parts),
    "Working 1m 12s",
  );
  assert.equal(lineText(line("cancelling", [started]).parts), "Stopping");

  const ended = (type: string, at: number) => [started, event(type, at)];
  assert.equal(
    lineText(line("failed", ended("run.failed", 43_000)).parts),
    "Failed after 41s · the CLI exited 1",
  );
  assert.equal(line("failed", ended("run.failed", 43_000)).tone, "fault");
  assert.equal(
    lineText(line("cancelled", ended("run.cancelled", 64_000)).parts),
    "Cancelled after 1m 02s",
  );
  const unknown = line(
    "needs_attention",
    ended("run.needs_attention", 192_000),
  );
  assert.equal(
    lineText(unknown.parts),
    "Outcome unknown after 3m 10s · needs inspection",
  );
  assert.equal(unknown.tone, "fault");

  // Until the terminal event is read, an ended run says only its state.
  assert.equal(
    lineText(line("completed", [started, log("tool", "read")]).parts),
    "Completed",
  );
  assert.equal(
    lineText(line("failed", [started]).parts),
    "Failed · the CLI exited 1",
  );
  assert.equal(lineText(line("cancelled", []).parts), "Cancelled");
  assert.equal(
    lineText(line("needs_attention", []).parts),
    "Outcome unknown · needs inspection",
  );

  // Without a start event the run's creation time counts.
  assert.equal(
    lineText(
      runLine(run("failed"), [event("run.failed", 42_000)], "", 0).parts,
    ),
    "Failed after 41s",
  );
});

test("a completed run counts the tool requests its CLI reported", () => {
  const events = [
    event("run.started", 2_000),
    ...Array.from({ length: 6 }, () => log("tool", "command")),
    log("tool", "edit"),
    log("tool", "read"),
    log("tool", "other"),
    log("tool_error", "command"),
    log("tool_error", "edit"),
    // The CLI's own failure has no request kind: not a tool error.
    log("tool_error"),
    log("assistant"),
    event("run.completed", 136_000),
  ];
  const line = runLine(run("completed"), events, "", 0);
  assert.equal(
    lineText(line.parts),
    "Worked 2m 14s · 9 tool calls · 2 tool errors · 6 commands",
  );
  assert.equal(line.tone, "silver");
  assert.equal(
    lineText(
      runLine(
        run("completed"),
        [
          event("run.started", 2_000),
          log("tool", "read"),
          event("run.completed", 5_000),
        ],
        "",
        0,
      ).parts,
    ),
    "Worked 3s · 1 tool call",
  );
});

test("runs recorded before the request kind count every error and no commands", () => {
  const counts = toolCounts([
    log("tool"),
    log("tool"),
    log("tool_error"),
    log("tool_error"),
  ]);
  assert.deepEqual(counts, {
    calls: 2,
    errors: 2,
    commands: null,
    atLeast: false,
  });
  // One unkinded call is enough to withhold the command count.
  assert.equal(
    toolCounts([log("tool", "command"), log("tool")]).commands,
    null,
  );
});

test("at the log limit, every count reads as a minimum", () => {
  const events = [
    event("run.started", 0),
    ...Array.from({ length: 1999 }, () => log("tool", "command")),
    log("tool_error", "command"),
    event("run.completed", 60_000),
  ];
  assert.equal(
    lineText(runLine(run("completed"), events, "", 0).parts),
    "Worked 1m 00s · at least 1999 tool calls · at least 1 tool error · at least 1999 commands",
  );
});

test("the record, check and publication lines name commits, never words", () => {
  const record = recordLine(A, 5);
  assert.equal(
    lineText(record.parts),
    "Argent recorded abc1234 · 5 files · not tested",
  );
  assert.equal(record.tone, "silver");
  assert.equal(
    lineText(recordLine(A, 1).parts),
    "Argent recorded abc1234 · 1 file · not tested",
  );

  const now = 51_000;
  const line = (
    value: LocalCheckView,
    tone: "verified" | "silver" | "fault" = "silver",
  ) => checkLine(value, tone, now);
  assert.equal(
    lineText(line(check("queued")).parts),
    "Check queued · abc1234 · 41s",
  );
  assert.equal(line(check("queued")).tone, "running");
  assert.equal(
    lineText(line(check("running")).parts),
    "Checks running · abc1234 · 41s",
  );
  assert.equal(
    lineText(line(check("cancelling")).parts),
    "Stopping the check · abc1234",
  );
  assert.equal(
    lineText(line(check("cancelled")).parts),
    "Check cancelled · abc1234",
  );
  assert.equal(
    lineText(line(check("needs_attention")).parts),
    "Check interrupted · abc1234 · needs inspection",
  );
  assert.equal(line(check("needs_attention")).tone, "fault");
  assert.equal(
    lineText(line(check("failed")).parts),
    "Check failed before a result · abc1234",
  );
  assert.equal(
    lineText(line(check("completed", "failed"), "fault").parts),
    "Checks failed for abc1234 · test exited 1 · 41s",
  );
  assert.equal(line(check("completed", "failed"), "fault").tone, "fault");
  // A stale failure is no longer the workspace's state: silver.
  assert.equal(
    line(check("completed", "failed", "stale"), "silver").tone,
    "silver",
  );

  const passed = line(check("completed", "passed"), "verified");
  assert.equal(
    lineText(passed.parts),
    "Checks passed for abc1234 · 0 judging changes · 41s",
  );
  // Green only while the Evidence card is green.
  assert.equal(passed.tone, "verified");
  for (const tone of ["silver", "fault"] as const)
    assert.equal(line(check("completed", "passed"), tone).tone, "silver");

  assert.equal(
    lineText(publicationLine(receipt()).parts),
    "Draft #123 opened for abc1234",
  );
  assert.equal(
    lineText(publicationLine(receipt({ url: null })).parts),
    "Draft opened for abc1234",
  );
  const push = publicationLine(
    receipt({ status: "needs_attention", phase: "push" }),
  );
  assert.equal(
    lineText(push.parts),
    "Branch push outcome unknown · needs inspection",
  );
  assert.equal(push.tone, "attention");
  assert.equal(
    lineText(
      publicationLine(receipt({ status: "needs_attention", phase: "draft" }))
        .parts,
    ),
    "Draft creation outcome unknown · needs inspection",
  );
});

test("the next step is the first matching row of the spec's table", () => {
  const done = run("completed");
  const base: NextInput = {
    workspace: workspace(),
    runs: [done],
    turn: { headSha: A, files: 3 },
    head: A,
    check: null,
    receipt: null,
    approved: true,
  };
  const next = (more: Partial<NextInput> = {}) => {
    const step = nextStep({ ...base, ...more });
    return step && { text: lineText(step.parts), action: step.action };
  };

  assert.deepEqual(next({ runs: [run("needs_attention")] }), {
    text: "Check what happened before continuing",
    action: "reconcile",
  });
  assert.deepEqual(next({ check: check("needs_attention") }), {
    text: "Check what happened before continuing",
    action: "checks",
  });
  assert.deepEqual(
    next({ workspace: workspace({ commitNeedsAttention: true }) }),
    {
      text: "Inspect the commit outcome",
      action: null,
    },
  );
  assert.deepEqual(next({ receipt: receipt({ status: "needs_attention" }) }), {
    text: "Inspect the publication outcome",
    action: "publication",
  });
  assert.deepEqual(
    next({ workspace: workspace({ archiveStatus: "needs_attention" }) }),
    {
      text: "Inspect the archive outcome",
      action: null,
    },
  );
  for (const status of ["queued", "running", "cancelling"] as const) {
    assert.equal(next({ runs: [run(status), done] }), null, status);
    assert.equal(next({ check: check(status) }), null, status);
  }
  for (const status of ["failed", "cancelled"] as const)
    assert.deepEqual(next({ runs: [run(status)] }), {
      text: "Send a follow-up or a new task",
      action: null,
    });
  assert.deepEqual(next({ turn: { headSha: BASE, files: 2 }, head: BASE }), {
    text: "Commit the changes to check them",
    action: "commit",
  });
  assert.deepEqual(next({ approved: false }), {
    text: "Approve the commands in Commands",
    action: "commands",
  });
  assert.deepEqual(next(), {
    text: "Review abc1234 for checks",
    action: "review",
  });
  assert.deepEqual(
    next({ check: check("completed", "passed", "current", D) }),
    {
      text: "Review abc1234 for checks",
      action: "review",
    },
  );
  assert.deepEqual(next({ check: check("completed", "failed") }), {
    text: "Read the failed phase in Checks, then send a follow-up",
    action: "checks",
  });
  assert.deepEqual(
    next({ check: check("completed", "passed", "stale", D), head: A }),
    { text: "Review abc1234 for checks", action: "review" },
  );
  assert.deepEqual(next({ check: check("completed", "passed") }), {
    text: "Open a draft pull request for abc1234",
    action: "review",
  });
  assert.deepEqual(
    next({
      check: check("completed", "passed", "current", D),
      head: D,
      receipt: receipt(),
    }),
    {
      text: "The draft shows abc1234; the workspace is at def5678",
      action: "publication",
    },
  );
  assert.deepEqual(
    next({ check: check("completed", "passed"), receipt: receipt() }),
    {
      text: "Review the draft on GitHub; merging is yours",
      action: "publication",
    },
  );
});

test("the next step says nothing it cannot know", () => {
  const base: NextInput = {
    workspace: workspace(),
    runs: [run("completed")],
    turn: { headSha: A, files: 3 },
    head: A,
    check: null,
    receipt: null,
    approved: undefined,
  };
  // Unknown approval skips that row rather than guessing.
  assert.equal(lineText(nextStep(base)!.parts), "Review abc1234 for checks");
  // Unread check or receipt, or no head: no line.
  assert.equal(nextStep({ ...base, check: undefined }), null);
  assert.equal(nextStep({ ...base, receipt: undefined }), null);
  assert.equal(nextStep({ ...base, head: null }), null);
  // No real turn, or an archived workspace: no line.
  assert.equal(nextStep({ ...base, runs: [] }), null);
  assert.equal(
    nextStep({ ...base, runs: [run("completed", { simulation: true })] }),
    null,
  );
  assert.equal(
    nextStep({ ...base, workspace: workspace({ archiveStatus: "archived" }) }),
    null,
  );
  // A turn with no changed files at the base is not asked to commit.
  assert.equal(
    lineText(
      nextStep({ ...base, turn: { headSha: BASE, files: 0 }, head: BASE })!
        .parts,
    ),
    "Review 9f3c2e1 for checks",
  );
});

test("no progress line or next step contains the agent's words", () => {
  const events = [
    event("run.started", 0),
    ...AGENT_TEXT.map((text) => log("assistant", undefined, text)),
    ...AGENT_TEXT.map((text) => log("tool", "command", text)),
    ...AGENT_TEXT.map((text) => log("tool_error", "edit", text)),
    event("run.failed", 1_000, { reason: AGENT_TEXT[0] }),
  ];
  const texts = [
    ...(["completed", "failed", "cancelled", "needs_attention"] as const).map(
      (status) =>
        lineText(
          runLine(run(status, { task: AGENT_TEXT[1] }), events, "", 0).parts,
        ),
    ),
    lineText(recordLine(A, 2).parts),
    lineText(checkLine(check("completed", "passed"), "verified", 0).parts),
    lineText(publicationLine(receipt()).parts),
    lineText(
      nextStep({
        workspace: workspace(),
        runs: [run("completed", { task: AGENT_TEXT.join(" ") })],
        turn: { headSha: A, files: 1 },
        head: A,
        check: null,
        receipt: null,
        approved: true,
      })!.parts,
    ),
  ];
  for (const text of texts)
    for (const words of AGENT_TEXT)
      assert.ok(!text.includes(words), `${text} contains ${words}`);
});
