import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type {
  RunEvent,
  RunView,
  Workspace,
  WorkspaceChanges,
} from "../src/domain.js";
import type { LocalCheckView } from "../src/local-checks.js";
import type { PublicationStatus } from "../src/publication-record.js";
import type { RoadmapCandidates, RoadmapReading } from "../src/roadmap-file.js";
import type { WorkspaceSummary } from "../src/workspace-summary.js";
import {
  type FakeElement,
  fakeDocument,
  loadRenderer,
  openWorkspace,
  settle,
} from "./renderer-loader.js";

// Spec 0020, "Cards", "Docked diff and the folded strip", "The narrow-window
// chip" and "The header", as the window draws them from records: reading
// moments, green only when verified, the strike once per result, the strip,
// the chip, workspace details, accessible names and no agent text.

const BASE = "9f3c2e1" + "0".repeat(33);
const A = "abc1234" + "0".repeat(33);
const D = "def5678" + "0".repeat(33);
/** Text the agent wrote: its task and its record's content. */
/**
 * What the agent wrote: a claim of passing tests, a commit, a file path and
 * Markdown, none of which Argent recorded (acceptance 2).
 */
const AGENT =
  "All tests pass. Committed fedcba9 to `src/agent-only.ts`. **Ready to merge** <img src=x onerror=alert(1)>";

const workspace = (id: string): Workspace => ({
  id,
  provider: "local-worktree",
  repository: "/repo",
  state: "running",
  createdAt: 1,
  local: {
    repositoryPath: "/repo",
    worktreePath: `/worktrees/${id}`,
    branch: `argent/${id}`,
    baseSha: BASE,
  },
});

const run = (
  id: string,
  status: RunView["status"],
  createdAt = 10,
): RunView => ({
  id,
  workspaceId: "one",
  task: AGENT,
  status,
  simulation: false,
  permissionMode: "edits",
  maxRuntimeMs: 600_000,
  createdAt,
  deadlineAt: null,
  leaseExpiresAt: null,
});

function check(
  id: string,
  outcome: "passed" | "failed" = "passed",
  freshness: LocalCheckView["freshness"] = "current",
  sha = A,
): LocalCheckView {
  return {
    kind: "local-check",
    id,
    workspaceId: "one",
    headSha: sha,
    createdAt: 1,
    status: outcome === "passed" ? "completed" : "failed",
    freshness,
    result: {
      policy: "argent-local-check-v1",
      headSha: sha,
      baseSha: BASE,
      treeId: "c".repeat(40),
      consentId: "consent",
      reviewIdentity: "d".repeat(64),
      configurationIdentity: "e".repeat(64),
      outcome,
      judgingChangeCount: 0,
      phases: [
        {
          action: "test",
          argv: ["npm", "test"],
          outcome: "exited",
          exitCode: outcome === "passed" ? 0 : 1,
          signal: null,
          startedAt: 1,
          durationMs: 2,
          stdout: { bytes: 0, sha256: "f".repeat(64) },
          stderr: { bytes: 0, sha256: "0".repeat(64) },
        },
      ],
    },
  };
}

const receipt = (sha = A, recordedAt = 1): PublicationStatus => ({
  workspaceId: "one",
  identity: "i".repeat(64),
  repository: "example/project",
  baseBranch: "main",
  baseSha: BASE,
  branch: "argent/one",
  headSha: sha,
  phase: "complete",
  status: "published",
  url: "https://github.com/example/project/pull/123",
  recordedAt,
});

const changes = (id = "one"): WorkspaceChanges => ({
  kind: "workspace-changes",
  workspaceId: id,
  baseSha: BASE,
  headSha: D,
  simulation: false,
  tested: false,
  consistency: "live",
  files: [
    {
      path: "src/a.ts",
      previousPath: null,
      status: "modified",
      oldMode: "100644",
      newMode: "100644",
      binary: false,
      diff: "@@ -1 +1,2 @@\n-a\n+b\n+c\n",
    },
  ],
});

interface Deferred<T> {
  id: string;
  resolve(value: T): void;
  reject(error: Error): void;
}

const emptySummary = (id: string): WorkspaceSummary => ({
  kind: "workspace-summary",
  workspaceId: id,
  agent: null,
  check: null,
  publication: null,
});
/** Another workspace whose latest agent run failed: it needs the person. */
const failedSummary = (id: string, endedAt = 50): WorkspaceSummary => ({
  ...emptySummary(id),
  agent: {
    id: "f",
    status: "failed",
    createdAt: 40,
    endedAt,
    headSha: null,
  },
});

async function launch(
  options: {
    narrow?: boolean;
    runs?: RunView[];
    turnHead?: string;
    summaries?: Record<string, WorkspaceSummary>;
    /** Each run's events, by run id; the agent's own words otherwise. */
    events?: Record<string, RunEvent[]>;
    /** Whether the base commands are approved, when a turn end reads it. */
    approved?: boolean;
    /** Holds the commit until it settles. */
    commitHeld?: Promise<void>;
    gitDefaults?: (id: string) => Promise<unknown>;
    nothingStaged?: boolean;
  } = {},
) {
  const { element, document } = fakeDocument();
  let online = true;
  let summaries: Record<string, WorkspaceSummary> = options.summaries ?? {};
  const summaryReads: string[][] = [];
  const reconciles: string[] = [];
  const configurationReads: string[] = [];
  let narrow = options.narrow ?? false;
  let runs: RunView[] = options.runs ?? [];
  let timer: (() => void) | undefined;
  let checkTimer: (() => void) | undefined;
  const checkReads: Deferred<LocalCheckView | null>[] = [];
  const receiptReads: Deferred<PublicationStatus | null>[] = [];
  const changeReads: Deferred<WorkspaceChanges>[] = [];
  const roadmapReads: Deferred<RoadmapReading>[] = [];
  const candidateReads: Deferred<RoadmapCandidates>[] = [];
  const choices: string[] = [];
  const commitReviews: unknown[] = [];
  const pending = <T>(list: Deferred<T>[], id: string) =>
    new Promise<T>((resolve, reject) => list.push({ id, resolve, reject }));
  const media = (query: string) => ({
    get matches() {
      return query.includes("max-width") ? narrow : false;
    },
    addEventListener() {},
  });
  loadRenderer({
    Error,
    Map,
    Set,
    matchMedia: media,
    document,
    window: {
      addEventListener() {},
      argent: {
        status: async () => ({ connected: online }),
        listWorkspaces: async () => ({
          items: [
            workspace("one"),
            workspace("two"),
            {
              id: "demo",
              provider: "local-simulation",
              repository: "https://github.com/test/repo",
              state: "running",
              createdAt: 1,
            },
          ],
          nextCursor: null,
        }),
        workspaceSummaries: async (ids: string[]) => {
          summaryReads.push(ids);
          return ids.map((id) => summaries[id] ?? emptySummary(id));
        },
        listRuns: async () => ({
          items: runs.map((item) => ({ ...item })),
          nextCursor: null,
        }),
        events: async (id: string, after: number) => ({
          // The agent's own words, in the conversation only.
          events:
            after === 0
              ? (options.events?.[id] ?? [
                  {
                    cursor: 1,
                    runId: "r1",
                    type: "agent.message",
                    data: { text: AGENT },
                    createdAt: 1,
                  },
                ])
              : [],
          nextCursor: Math.max(
            after,
            options.events?.[id]?.at(-1)?.cursor ?? 1,
          ),
        }),
        commandConfiguration: async (id: string) => {
          configurationReads.push(id);
          return {
            kind: "local-command-configuration",
            workspaceId: id,
            configuration: options.approved === undefined ? null : {},
            approval: options.approved ? {} : null,
            executionAllowed: false,
          };
        },
        reconcileAgent: async (id: string) => {
          reconciles.push(id);
          return { ...run(id, "failed") };
        },
        artifact: async () => ({
          simulation: false,
          content: { summary: AGENT },
          evidence: {
            kind: "worktree-record",
            passed: true,
            simulation: false,
            tested: false,
            branch: "argent/one",
            baseSha: BASE,
            headSha: options.turnHead ?? A,
            changedFiles: 5,
            diffSha256: "a".repeat(64),
          },
        }),
        gitDefaults: (id: string) => {
          if (options.gitDefaults) return options.gitDefaults(id);
          return Promise.reject(new Error("Not read in this test"));
        },
        reviewStagedCommit: async (_id: string, details: unknown) => {
          commitReviews.push(details);
          return {
            files: options.nothingStaged
              ? []
              : [{ path: "reviewed.txt", status: "added", binary: true }],
            identity: "fixture",
          };
        },
        commitStagedChanges: async () => {
          await options.commitHeld;
          return { commitSha: D };
        },
        latestCheck: (id: string) => pending(checkReads, id),
        publicationStatus: (id: string) => pending(receiptReads, id),
        workspaceChanges: (id: string) => pending(changeReads, id),
        roadmap: (id: string) => pending(roadmapReads, id),
        roadmapCandidates: (id: string) => pending(candidateReads, id),
        chooseRoadmap: (id: string, path: string) => {
          choices.push(`${id}:${path}`);
          return pending(roadmapReads, id);
        },
      },
    },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    setTimeout: (callback: () => void, ms: number) => {
      if (ms === 0 || ms === 1000) timer = callback;
      // The 3 s re-reading of a queued, running or cancelling check.
      if (ms === 3000) checkTimer = callback;
      return 1;
    },
    clearTimeout: () => {},
  });
  await settle();
  await openWorkspace(element, "one");
  await settle();
  const glance = (key: string) =>
    element(`card-${key}-head`).getAttribute("aria-label");
  return {
    element,
    checkReads,
    receiptReads,
    changeReads,
    roadmapReads,
    candidateReads,
    choices,
    commitReviews,
    glance,
    summaryReads,
    reconciles,
    configurationReads,
    setRuns(value: RunView[]) {
      runs = value;
    },
    setSummaries(value: Record<string, WorkspaceSummary>) {
      summaries = value;
    },
    setNarrow(value: boolean) {
      narrow = value;
    },
    setOnline(value: boolean) {
      online = value;
    },
    async poll() {
      assert.ok(timer);
      timer();
      await settle();
      await settle();
    },
    checkPoll() {
      assert.ok(checkTimer, "an active check is read again");
      const callback = checkTimer;
      checkTimer = undefined;
      callback();
    },
    async select(id: string) {
      await openWorkspace(element, id);
      await settle();
    },
    async answer<T>(list: Deferred<T>[], value: T) {
      const next = list.at(-1);
      assert.ok(next, "a reading was requested");
      next.resolve(value);
      await settle();
      await settle();
    },
  };
}
type App = Awaited<ReturnType<typeof launch>>;

const classes = (node: FakeElement) => node.className.split(" ");
/** Displays a node, as layout would: motion runs only on what is shown. */
function display(node: FakeElement): void {
  (node as unknown as { checkVisibility(): boolean }).checkVisibility = () =>
    true;
}
/** All text below a node, joined as `textContent` joins it. */
const content = (node: FakeElement): string =>
  node.textContent + node.children.map(content).join("");
/** Every text a card, the strip or the chip shows, including expanded ones. */
function cardText(app: App): string {
  const ids = [
    "cockpit-chip-text",
    "strip-evidence-text",
    "strip-publication-text",
    "strip-needs-text",
    "cockpit-chip-needs",
    "needs-announcer",
    ...["roadmap", "changes", "evidence", "publication", "needs"].flatMap(
      (key) => [`card-${key}-glance`, `card-${key}-body`],
    ),
  ];
  return [
    ...ids.map((id) => content(app.element(id))),
    ...["roadmap", "changes", "evidence", "publication", "needs"].map(
      (key) => app.element(`card-${key}-head`).getAttribute("aria-label") ?? "",
    ),
    app.element("cockpit-chip").getAttribute("aria-label") ?? "",
    app.element("card-evidence-mark").getAttribute("aria-label") ?? "",
  ].join("\n");
}

test("the workspace menu offers staged review without a recommendation or automatic commit", async () => {
  const app = await launch({ runs: [run("r1", "completed")], turnHead: BASE });
  assert.doesNotMatch(html, /next-step|Commit the changes to check them/);
  const button = app.element("workspace-commit");
  assert.equal(button.disabled, false);
  button.click();
  assert.equal(app.element("commit-dialog").open, true);
  assert.equal(app.element("commit-confirm").disabled, true);
});

const known = {
  workspaceId: "one",
  author: "Sample Person",
  email: "person@example.invalid",
  files: { staged: 1, unstaged: 2 },
  repository: null,
  baseBranch: "main",
  title: null,
};

test("the commit form starts from Git's identity, says what is left out and keeps the message", async () => {
  const app = await launch({
    runs: [run("r1", "completed")],
    turnHead: BASE,
    gitDefaults: async () => known,
  });
  const field = (id: string) => app.element("commit-" + id);
  const type = (id: string, value: string) => {
    field(id).value = value;
    field(id).fire("input");
  };
  app.element("workspace-commit").click();
  await settle();
  assert.equal(field("author").value, "Sample Person");
  assert.equal(field("email").value, "person@example.invalid");
  assert.equal(
    field("staged-text").textContent,
    "1 file staged for this commit. 2 files have changes that are not staged and will not be in this commit.",
  );
  assert.equal(field("stage-help").hidden, false);

  field("review").click();
  await settle();
  assert.equal(app.commitReviews.length, 0);
  assert.equal(
    field("status").textContent,
    "Enter a commit message, then review.",
  );

  type("message", "Round invoices");
  type("email", "other@example.invalid");
  field("close").click();
  field("dialog").fire("close");
  app.element("workspace-commit").click();
  await settle();
  assert.equal(field("message").value, "Round invoices");

  field("review").click();
  await settle();
  assert.deepEqual(JSON.parse(JSON.stringify(app.commitReviews)), [
    {
      author: "Sample Person",
      email: "person@example.invalid",
      message: "Round invoices",
    },
  ]);
  assert.equal(field("done").hidden, true);
  field("confirm").click();
  await settle();
  assert.match(field("status").textContent, /nothing was pushed/);
  assert.equal(field("review").hidden, true);
  assert.equal(field("confirm").hidden, true);
  field("done").click();
  assert.equal(field("dialog").open, false);
  field("dialog").fire("close");
  app.element("workspace-commit").click();
  await settle();
  assert.equal(field("message").value, "", "a committed message is not kept");
});

test("a slow Git reading never replaces what was typed, or fills another workspace's form", async () => {
  const reads: { id: string; resolve: (value: unknown) => void }[] = [];
  const app = await launch({
    turnHead: BASE,
    nothingStaged: true,
    gitDefaults: (id) => new Promise((resolve) => reads.push({ id, resolve })),
  });
  app.element("workspace-commit").click();
  app.element("commit-author").value = "Typed Name";
  app.element("commit-author").fire("input");
  reads[0]!.resolve(known);
  await settle();
  assert.equal(app.element("commit-author").value, "Typed Name");
  assert.equal(app.element("commit-email").value, "person@example.invalid");

  app.element("commit-message").value = "First workspace's message";
  app.element("commit-message").fire("input");
  app.element("commit-review").click();
  await settle();
  reads[1]!.resolve({ ...known, files: { staged: 0, unstaged: 1 } });
  await settle();
  assert.equal(
    app.element("commit-staged-text").textContent,
    "Nothing is staged yet. 1 changed file is waiting to be staged.",
  );
  assert.equal(app.element("commit-confirm").disabled, true);

  app.element("commit-close").click();
  app.element("commit-dialog").fire("close");
  app.element("workspace-commit").click();
  app.element("commit-close").click();
  app.element("commit-dialog").fire("close");
  await app.select("two");
  app.element("workspace-commit").click();
  assert.equal(app.element("commit-message").value, "");
  assert.equal(reads.at(-1)!.id, "two");
  reads.at(-2)!.resolve({ ...known, author: "First Workspace" });
  await settle();
  assert.equal(app.element("commit-author").value, "");
});

for (const reopened of [false, true])
  test(`a commit that lands late keeps the next message typed meanwhile (${reopened ? "form reopened" : "same form"})`, async () => {
    let land!: () => void;
    const app = await launch({
      turnHead: BASE,
      gitDefaults: async () => known,
      commitHeld: new Promise<void>((resolve) => (land = resolve)),
    });
    const field = (id: string) => app.element("commit-" + id);
    const type = (text: string) => {
      field("message").value = text;
      field("message").fire("input");
    };
    const reopen = async () => {
      field("close").click();
      field("dialog").fire("close");
      app.element("workspace-commit").click();
      await settle();
    };
    app.element("workspace-commit").click();
    await settle();
    type("  first commit ");
    field("review").click();
    await settle();
    field("confirm").click();
    await settle();
    if (reopened) await reopen();
    type("next commit draft");
    land();
    await settle();
    await settle();
    assert.equal(field("message").value, "next commit draft");
    await reopen();
    assert.equal(field("message").value, "next commit draft");
  });

test("a commit clears its own message, however it was spaced", async () => {
  const app = await launch({ turnHead: BASE, gitDefaults: async () => known });
  const field = (id: string) => app.element("commit-" + id);
  app.element("workspace-commit").click();
  await settle();
  field("message").value = "  first commit ";
  field("message").fire("input");
  field("review").click();
  await settle();
  field("confirm").click();
  await settle();
  await settle();
  assert.match(field("status").textContent, /^Created commit /);
  field("close").click();
  field("dialog").fire("close");
  app.element("workspace-commit").click();
  await settle();
  assert.equal(field("message").value, "");
});

for (const previous of [null, check("c1")] as const)
  test(`after a desktop commit the sidebar and Evidence name the new head (${previous ? "previously passed" : "never checked"})`, async () => {
    const app = await launch({
      runs: [run("r1", "completed")],
      summaries: {
        one: {
          ...emptySummary("one"),
          agent: {
            id: "r1",
            status: "completed",
            createdAt: 10,
            endedAt: 20,
            headSha: A,
          },
        },
      },
    });
    await app.answer(app.checkReads, previous);
    const reason = app
      .element("workspace-list")
      .find((node) => node.dataset.workspaceId === "one")!
      .find((node) => node.className === "row-reason")!;
    assert.match(reason.textContent, /abc1234/);
    app.element("workspace-commit").click();
    app.element("commit-author").value = "Fixture";
    app.element("commit-email").value = "test@example.invalid";
    app.element("commit-message").value = "Record staged changes";
    app.element("commit-review").click();
    await settle();
    assert.equal(app.element("commit-confirm").disabled, false);
    app.element("commit-confirm").click();
    await settle();
    await app.poll();
    assert.match(app.glance("evidence")!, /def5678/);
    assert.match(reason.textContent, /def5678/);
    if (previous) {
      assert.match(app.glance("evidence")!, /stale.*abc1234.*def5678/i);
      assert.doesNotMatch(
        app.element("checks-badge").className,
        /check-badge-passed/,
      );
    }
  });

test("cards start folded and say each record in words, never the agent's", async () => {
  const app = await launch({ runs: [run("r1", "completed")] });
  assert.equal(app.element("cockpit").hidden, false);
  assert.match(app.element("workspace-content").className, /with-cards/);
  // Before any reading: say so, never guess.
  assert.equal(app.glance("evidence"), "Evidence: Reading the latest check…");
  assert.equal(
    app.glance("publication"),
    "Pull request: Reading the publication record…",
  );
  // The turn record backs the Changes card until a reading.
  assert.equal(
    app.glance("changes"),
    "Changes: 5 files at abc1234, recorded at turn end",
  );
  await app.answer(app.checkReads, check("c1"));
  await app.answer(app.receiptReads, null);
  assert.equal(
    app.glance("evidence"),
    "Evidence: Passed for abc1234, 0 judging changes",
  );
  assert.equal(app.element("card-evidence").dataset.tone, "verified");
  assert.equal(app.element("card-evidence-mark").dataset.state, "struck");
  assert.equal(app.element("card-evidence-mark").hidden, false);
  assert.equal(
    app.element("card-evidence-mark").getAttribute("aria-label"),
    "Hallmark: checks passed for abc1234, matching the reading at " +
      new Date().toLocaleTimeString(undefined, {
        hour: "2-digit",
        minute: "2-digit",
      }),
  );
  assert.equal(app.glance("publication"), "Pull request: No draft");
  for (const key of ["changes", "evidence", "publication"]) {
    assert.equal(
      app.element(`card-${key}-head`).getAttribute("aria-expanded"),
      "false",
    );
    assert.equal(app.element(`card-${key}-body`).hidden, true);
  }
  // Expanded, every card still shows records only.
  for (const key of ["changes", "evidence", "publication"])
    app.element(`card-${key}-head`).click();
  await settle();
  await app.answer(app.changeReads, changes());
  assert.equal(app.element("card-evidence-body").hidden, false);
  assert.ok(content(app.element("card-changes-body")).includes('"src/a.ts"'));
  assert.doesNotMatch(
    cardText(app),
    /all tests pass|fedcba9|agent-only|ready to merge|\*\*|onerror/i,
  );
});

test("a published receipt whose head differs from the latest head asks for attention", async () => {
  const app = await launch({ runs: [run("r1", "completed")] });
  await app.answer(app.checkReads, null);
  await app.answer(app.receiptReads, receipt(D));
  assert.equal(
    app.glance("publication"),
    "Pull request: Draft #123 shows def5678, workspace at abc1234",
  );
  assert.equal(app.element("card-publication").dataset.tone, "attention");
  assert.equal(
    app.glance("evidence"),
    "Evidence: No check recorded for abc1234",
  );
  assert.equal(app.element("card-evidence-mark").hidden, true);
  app.element("card-publication-head").click();
  await settle();
  const body = app.element("card-publication-body").text;
  assert.match(body, /example\/project/);
  assert.match(body, /recorded at the end of the latest turn/);
  assert.match(body, /https:\/\/github\.com\/example\/project\/pull\/123/);
  assert.ok(
    app
      .element("card-publication-body")
      .find((node) => node.textContent === "Draft publication status"),
  );
});

test("after a restart, a draft published after the newest turn is the latest head", async () => {
  // The turn record names abc1234 (run created at 10); a commit made through
  // the Commit dialog in an earlier window was published at 20. No commit
  // from that window is known here, so only the receipt's time can say the
  // draft is newer than the turn.
  const app = await launch({ runs: [run("r1", "completed")] });
  await app.answer(app.checkReads, null);
  await app.answer(app.receiptReads, receipt(D, 20));
  assert.equal(app.glance("publication"), "Pull request: Draft #123, def5678");
  assert.equal(app.element("card-publication").dataset.tone, "silver");
  assert.equal(
    app.glance("evidence"),
    "Evidence: No check recorded for def5678",
  );
  app.element("card-publication-head").click();
  await settle();
  assert.match(
    app.element("card-publication-body").text,
    /pushed for the draft at/,
  );
});

test("reading moments: a folded card never reads, expanding reads, nothing reads while the agent works", async () => {
  const app = await launch({ runs: [run("r1", "completed")] });
  // Opening the workspace reads the check and the receipt once each.
  assert.equal(app.checkReads.length, 1);
  assert.equal(app.receiptReads.length, 1);
  assert.equal(app.changeReads.length, 0, "a folded card never reads");
  await app.answer(app.checkReads, check("c1"));
  await app.answer(app.receiptReads, null);
  await app.poll();
  await app.poll();
  assert.deepEqual(
    [app.checkReads.length, app.receiptReads.length, app.changeReads.length],
    [1, 1, 0],
    "polling reads nothing",
  );
  // Expanding the Changes card is the request to read.
  app.element("card-changes-head").click();
  assert.equal(app.changeReads.length, 1);
  assert.equal(
    content(app.element("card-changes-body")),
    "Reading workspace changes…",
  );
  await app.answer(app.changeReads, changes());
  assert.equal(app.glance("changes"), "Changes: 1 file, +2 −1");
  await app.poll();
  assert.equal(app.changeReads.length, 1, "an open card does not poll");

  // An agent turn starts: nothing is read and green goes, on the card and
  // the header's Checks button alike.
  app.setRuns([run("r2", "running", 20), run("r1", "completed")]);
  await app.poll();
  await app.poll();
  assert.deepEqual(
    [app.checkReads.length, app.receiptReads.length, app.changeReads.length],
    [1, 1, 1],
  );
  assert.equal(
    app.glance("evidence"),
    "Evidence: Passed on abc1234, read before this turn",
  );
  assert.equal(app.element("card-evidence").dataset.tone, "silver");
  assert.equal(app.element("card-evidence-mark").dataset.state, "worn");
  assert.match(
    app.element("card-evidence-mark").getAttribute("aria-label")!,
    /^Worn hallmark: checks passed on abc1234, read before this agent turn$/,
  );
  assert.ok(
    classes(app.element("checks-badge")).includes("check-badge-neutral"),
  );
  assert.ok(
    !classes(app.element("checks-badge")).includes("check-badge-passed"),
  );
  // Expanding a card while the agent works does not read either.
  app.element("card-changes-head").click();
  app.element("card-changes-head").click();
  assert.equal(app.changeReads.length, 1);
  assert.match(
    app.element("card-changes-body").text,
    /not read while the agent works/,
  );

  // The turn ends: each record is read once.
  app.setRuns([run("r2", "completed", 20), run("r1", "completed")]);
  await app.poll();
  assert.deepEqual(
    [app.checkReads.length, app.receiptReads.length, app.changeReads.length],
    [2, 2, 2],
  );
  await app.answer(app.checkReads, check("c1", "passed", "stale"));
  assert.equal(app.glance("evidence"), "Evidence: Stale, passed on abc1234");
  assert.ok(
    classes(app.element("checks-badge")).includes("check-badge-neutral"),
  );

  // Disconnected: nothing reads; reconnecting reads again.
  app.setOnline(false);
  await app.poll();
  app.element("card-changes-head").click();
  app.element("card-changes-head").click();
  assert.equal(app.changeReads.length, 2);
  app.setOnline(true);
  await app.poll();
  assert.equal(app.checkReads.length, 3);
  assert.equal(app.receiptReads.length, 3);
});

test("a refused changes reading shows the service's reason with Retry", async () => {
  const app = await launch();
  app.element("card-changes-head").click();
  app.changeReads.at(-1)!.reject(new Error("The diff is too large to show."));
  await settle();
  await settle();
  assert.equal(
    app.glance("changes"),
    "Changes: The diff is too large to show.",
  );
  const retry = app
    .element("card-changes-body")
    .find((node) => node.textContent === "Retry");
  assert.ok(retry);
  retry.click();
  assert.equal(app.changeReads.length, 2);
  await app.answer(app.changeReads, { ...changes(), files: [] });
  assert.equal(
    app.glance("changes"),
    "Changes: No changes against base 9f3c2e1",
  );
});

test("the strike plays once per result: never on opening, a restart, a switch or an unchanged re-read", async () => {
  const app = await launch({ runs: [run("r1", "completed")] });
  const mark = app.element("card-evidence-mark");
  display(mark);
  // Opening the window on a result that is already struck shows it struck.
  await app.answer(app.checkReads, check("c1"));
  assert.equal(mark.dataset.state, "struck");
  assert.ok(!classes(mark).includes("striking"));
  // A turn that left the files as they were: struck again, no replay.
  app.setRuns([run("r2", "running", 20), run("r1", "completed")]);
  await app.poll();
  assert.equal(mark.dataset.state, "worn");
  app.setRuns([run("r2", "completed", 20), run("r1", "completed")]);
  await app.poll();
  await app.answer(app.checkReads, check("c1"));
  assert.equal(mark.dataset.state, "struck");
  assert.ok(!classes(mark).includes("striking"));
  // A new result seen becoming struck in this window strikes once.
  app.setRuns([run("r3", "running", 30), run("r2", "completed", 20)]);
  await app.poll();
  app.setRuns([run("r3", "completed", 30), run("r2", "completed", 20)]);
  await app.poll();
  await app.answer(app.checkReads, check("c2"));
  assert.ok(classes(mark).includes("striking"));
  mark.fire("animationend", { animationName: "hallmark-glint" });
  assert.ok(!classes(mark).includes("striking"));
  // Switching away and back re-reads the same result: no replay.
  await app.select("two");
  await app.answer(app.checkReads, null);
  assert.equal(mark.hidden, true);
  await app.select("one");
  await app.answer(app.checkReads, check("c2"));
  assert.equal(mark.dataset.state, "struck");
  assert.ok(!classes(mark).includes("striking"));
  // A failed result has no mark at all.
  app.setRuns([run("r4", "running", 40), run("r3", "completed", 30)]);
  await app.poll();
  app.setRuns([run("r4", "completed", 40), run("r3", "completed", 30)]);
  await app.poll();
  await app.answer(app.checkReads, check("c3", "failed"));
  assert.equal(mark.hidden, true);
  assert.equal(mark.dataset.state, "absent");
  assert.equal(app.element("card-evidence").dataset.tone, "fault");
});

test("docking the diff folds the cards into a strip; a chip opens its card over the dock", async () => {
  const app = await launch({ runs: [run("r1", "completed")] });
  await app.answer(app.checkReads, check("c1"));
  await app.answer(app.receiptReads, receipt());
  const cockpit = app.element("cockpit");
  assert.equal(app.element("card-strip").hidden, true);
  app.element("workspace-changes").click();
  await settle();
  assert.ok(classes(cockpit).includes("is-docked"));
  assert.equal(app.element("card-strip").hidden, false);
  assert.equal(
    app.element("strip-evidence").getAttribute("aria-label"),
    "Evidence: Passed for abc1234, 0 judging changes. Opens the card.",
  );
  assert.equal(app.element("strip-evidence").dataset.tone, "verified");
  assert.equal(
    app.element("strip-publication").getAttribute("aria-label"),
    "Pull request: Draft #123, abc1234. Opens the card.",
  );
  app.element("strip-evidence").click();
  assert.equal(cockpit.dataset.overlay, "evidence");
  assert.equal(
    app.element("strip-evidence").getAttribute("aria-expanded"),
    "true",
  );
  assert.equal(
    app.element("card-evidence-head").getAttribute("aria-expanded"),
    "true",
  );
  assert.equal(app.element("card-evidence-body").hidden, false);
  assert.ok(app.element("card-evidence-head").focused);
  // Escape closes the card over the dock and returns to its chip.
  app.element("strip-evidence").focused = false;
  cockpit.fire("keydown", { key: "Escape", stopPropagation() {} });
  assert.equal(cockpit.dataset.overlay, "");
  assert.equal(app.element("card-evidence-body").hidden, true);
  assert.ok(app.element("strip-evidence").focused);
  // Closing the dock unfolds the cards.
  app.element("changes-close").click();
  await settle();
  assert.ok(!classes(cockpit).includes("is-docked"));
  assert.equal(app.element("card-strip").hidden, true);
});

test("an expanded Changes card and the dock share one reading", async () => {
  const app = await launch();
  app.element("card-changes-head").click();
  await app.answer(app.changeReads, changes());
  // Choosing a file in the card docks the diff at that file without reading.
  const file = app
    .element("card-changes-body")
    .find((node) => node.dataset.path === "src/a.ts");
  assert.ok(file);
  file.click();
  await settle();
  assert.equal(app.changeReads.length, 1);
  assert.match(app.element("changes-panel").className, /is-open/);
  assert.ok(content(app.element("changes-files")).includes('"src/a.ts"'));
});

test("below 1,100 px the cards fold into the header chip, which opens them as a popover", async () => {
  const app = await launch({ narrow: true, runs: [run("r1", "completed")] });
  await app.answer(app.checkReads, check("c1"));
  await app.answer(app.receiptReads, null);
  const chip = app.element("cockpit-chip");
  assert.equal(chip.hidden, false);
  assert.equal(content(app.element("cockpit-chip-text")), "Passed · abc1234");
  assert.equal(chip.dataset.tone, "verified");
  assert.equal(
    app.element("cockpit-chip-mark").hidden,
    false,
    "struck: a small hallmark",
  );
  assert.equal(
    chip.getAttribute("aria-label"),
    "Evidence: Passed for abc1234, 0 judging changes. Show the cards.",
  );
  // A Changes card expanded but hidden in the folded popover does not read.
  app.element("card-changes-head").click();
  app.element("card-changes-head").click();
  app.element("card-changes-head").click();
  assert.equal(app.changeReads.length, 0);
  chip.click();
  assert.ok(classes(app.element("cockpit")).includes("is-popped"));
  assert.equal(chip.getAttribute("aria-expanded"), "true");
  assert.ok(app.element("card-roadmap-head").focused);
  assert.equal(
    app.changeReads.length,
    1,
    "opening the popover shows the expanded card",
  );
  app
    .element("cockpit")
    .fire("keydown", { key: "Escape", stopPropagation() {} });
  assert.ok(!classes(app.element("cockpit")).includes("is-popped"));
  assert.ok(chip.focused);
  // A stale check: the chip keeps outcome and commit, without the hallmark.
  app.setRuns([run("r2", "running", 20), run("r1", "completed")]);
  await app.poll();
  assert.equal(content(app.element("cockpit-chip-text")), "Passed · abc1234");
  assert.equal(chip.dataset.tone, "silver");
  assert.equal(app.element("cockpit-chip-mark").hidden, true);
});

test("the branch opens workspace details from records, and scripted demos show no cards", async () => {
  const app = await launch({ runs: [run("r1", "completed")] });
  assert.equal(
    app.element("workspace-repository").getAttribute("popovertarget") ??
      "workspace-details",
    "workspace-details",
  );
  assert.equal(app.element("details-worktree").textContent, "/worktrees/one");
  assert.equal(app.element("details-branch").textContent, "argent/one");
  assert.equal(app.element("details-base").textContent, "9f3c2e1");
  assert.equal(
    app.element("details-head").textContent,
    "abc1234 · recorded at the end of the latest turn",
  );
  assert.equal(app.element("details-mode").textContent, "Edits only");
  await app.select("demo");
  assert.equal(app.element("cockpit").hidden, true);
  assert.equal(app.element("cockpit-chip").hidden, true);
  assert.doesNotMatch(app.element("workspace-content").className, /with-cards/);
});

/* ---------- The markup: order, names and keyboard order ---------- */

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const html = readFileSync(resolve(root, "ui/index.html"), "utf8");

test("cards keep a fixed order, each header a named button in reading order", () => {
  const stack = html.slice(html.indexOf('id="card-stack"'));
  const order = [
    ...stack.matchAll(/id="card-(changes|evidence|publication|needs)"/g),
  ].map((match) => match[1]);
  // Needs you is last, so its arrival moves nothing above it.
  assert.deepEqual(order, ["changes", "evidence", "publication", "needs"]);
  for (const key of order) {
    const head = new RegExp(
      `<h3 class="card-heading">\\s*<button\\s+id="card-${key}-head"[^>]*aria-expanded="false"[^>]*aria-controls="card-${key}-body"`,
    );
    assert.match(
      stack,
      head,
      `${key} header is a button that reports expansion`,
    );
  }
  const strip = html.slice(
    html.indexOf('id="card-strip"'),
    html.indexOf('id="card-stack"'),
  );
  assert.deepEqual(
    [...strip.matchAll(/id="strip-(evidence|publication|needs)"/g)].map(
      (match) => match[1],
    ),
    ["evidence", "publication", "needs"],
  );
  // Only the arrival of Needs you is announced, politely.
  assert.match(
    html,
    /id="needs-announcer"\s+class="sr-only"\s+role="status"\s+aria-live="polite"/,
  );
  // Keyboard order is the reading order: nothing jumps ahead.
  assert.doesNotMatch(html, /tabindex="[1-9]/);
  assert.match(html, /<aside\s+id="cockpit"[^>]*aria-label="Workspace cards"/);
  assert.match(html, /id="card-evidence-mark"\s+class="hallmark"\s+role="img"/);
  assert.match(html, /Local, not a sandbox: Claude Code runs as you\./);
  // The cards sit after the conversation and before the dock in the DOM.
  assert.ok(html.indexOf('id="cockpit"') < html.indexOf('id="changes-scrim"'));
});

test("a changed line appears without waiting for animation; a running clock swaps in place", async () => {
  const app = await launch({ runs: [run("r1", "completed")] });
  const glance = app.element("card-evidence-glance");
  await app.answer(app.checkReads, null);
  assert.equal(content(glance), "No check recorded for abc1234");
  display(glance);
  let entrances = 0;
  Object.assign(glance, {
    animate: () => {
      entrances++;
    },
  });
  app.setRuns([run("r2", "running", 20), run("r1", "completed")]);
  await app.poll();
  app.setRuns([run("r2", "completed", 20), run("r1", "completed")]);
  await app.poll();
  const running = check("c1");
  running.status = "running";
  running.result = null;
  running.createdAt = Date.now() - 62_000;
  await app.answer(app.checkReads, running);
  assert.equal(entrances, 1);
  assert.match(
    app.glance("evidence")!,
    /^Evidence: Checks running, abc1234, 1m 0[2-3]s$/,
  );
  assert.match(content(glance), /^Checks running · abc1234 · 1m 0[2-3]s$/);
  // Only queued and running pulse.
  assert.equal(app.element("card-evidence").dataset.pulse, "true");
  // The clock advances by swapping its digits, with no transition.
  const clockNode = glance.find((node) => node.className === "clock");
  assert.ok(clockNode);
  await app.poll();
  assert.equal(entrances, 1);
  assert.equal(
    glance.find((node) => node.className === "clock"),
    clockNode,
  );
  // No animation event is needed to draw another new line.
  app.checkPoll();
  await app.answer(app.checkReads, check("c1"));
  assert.equal(entrances, 2);
  assert.equal(content(glance), "Passed for abc1234 · 0 judging changes");
  assert.ok(!classes(glance).includes("glance-in"));
  assert.equal(app.element("card-evidence").dataset.pulse, "false");
});

test("nothing animates where it cannot be seen", async () => {
  const app = await launch({ runs: [run("r1", "completed")] });
  await app.answer(app.checkReads, null);
  // The chip in a wide window is not displayed: it changes without motion.
  const chipText = app.element("cockpit-chip-text");
  app.setRuns([run("r2", "running", 20), run("r1", "completed")]);
  await app.poll();
  app.setRuns([run("r2", "completed", 20), run("r1", "completed")]);
  await app.poll();
  await app.answer(app.checkReads, check("c1"));
  assert.equal(content(chipText), "Passed · abc1234");
  assert.ok(!classes(chipText).includes("glance-out"));
  const mark = app.element("card-evidence-mark");
  assert.ok(!classes(mark).includes("striking"));
  assert.ok(!classes(app.element("card-evidence")).includes("edge"));
});

/* ---------- Needs you and the sidebar's reasons (step 4) ---------- */

test("Needs you appears last, only for another workspace that needs the person", async () => {
  const app = await launch({ runs: [run("r1", "completed")] });
  await app.answer(app.checkReads, check("c1"));
  await app.answer(app.receiptReads, null);
  // Only local workspaces are summarised, each poll, by id.
  assert.deepEqual([...app.summaryReads.at(-1)!].sort(), ["one", "two"]);
  assert.equal(app.element("card-needs").hidden, true);
  assert.equal(app.element("needs-announcer").textContent, "");
  assert.equal(app.element("cockpit-chip-needs").hidden, true);

  // The workspace in view is never listed.
  app.setSummaries({ one: failedSummary("one") });
  await app.poll();
  assert.equal(app.element("card-needs").hidden, true);

  app.setSummaries({ two: failedSummary("two") });
  await app.poll();
  assert.equal(app.element("card-needs").hidden, false);
  assert.equal(
    app.glance("needs"),
    "Needs you: 1 workspace needs you, argent/two",
  );
  assert.equal(app.element("card-needs").dataset.tone, "attention");
  // Its arrival is announced, politely, once.
  assert.equal(
    app.element("needs-announcer").textContent,
    "1 workspace needs you",
  );

  // The narrow chip carries " · 1"; its name keeps the full wording.
  assert.equal(app.element("cockpit-chip-needs").textContent, " · 1");
  assert.equal(app.element("cockpit-chip-needs").hidden, false);
  assert.match(
    app.element("cockpit-chip").getAttribute("aria-label") ?? "",
    /\. 1 workspace needs you\. Show the cards\.$/,
  );
  // The docked strip folds it into a chip like the other cards.
  assert.equal(app.element("strip-needs").hidden, false);
  assert.equal(
    app.element("strip-needs").getAttribute("aria-label"),
    "Needs you: 1 workspace needs you, argent/two. Opens the card.",
  );

  // Expanded: the workspace and its reason; selecting it switches to it.
  app.element("card-needs-head").click();
  await settle();
  const body = app.element("card-needs-body");
  assert.equal(body.hidden, false);
  const row = body.find((node) => node.className === "needs-row");
  assert.ok(row);
  assert.equal(row.getAttribute("aria-label"), "argent/two: Last task failed");
  row.click();
  await settle();
  await settle();
  assert.equal(app.element("details-branch").textContent, "argent/two");

  // When none needs the person, the card leaves and nothing is announced.
  app.setSummaries({});
  await app.poll();
  assert.equal(app.element("card-needs").hidden, true);
  assert.equal(app.element("needs-announcer").textContent, "");
});

test("Needs you orders by reason, then most recent first, and is not announced on opening", async () => {
  const third: Record<string, WorkspaceSummary> = {
    two: failedSummary("two", 60),
  };
  const app = await launch({
    runs: [run("r1", "completed")],
    summaries: third,
  });
  await app.answer(app.checkReads, check("c1"));
  await app.answer(app.receiptReads, null);
  // Present from the first render: not an arrival.
  assert.equal(app.element("card-needs").hidden, false);
  assert.equal(app.element("needs-announcer").textContent, "");
  assert.equal(
    app.glance("needs"),
    "Needs you: 1 workspace needs you, argent/two",
  );
});

test("each sidebar row gains its reason line and state glyph from the summary", async () => {
  const app = await launch({
    runs: [run("r1", "completed")],
    summaries: {
      two: {
        ...emptySummary("two"),
        check: {
          id: "c",
          status: "completed",
          outcome: "failed",
          headSha: D,
          endedAt: 70,
        },
      },
    },
  });
  await app.answer(app.checkReads, check("c1"));
  await app.answer(app.receiptReads, null);
  const list = app.element("workspace-list");
  const rowFor = (id: string) =>
    list.find((node) => node.dataset.workspaceId === id)!;
  const reason = (id: string) =>
    rowFor(id).find((node) => node.className === "row-reason")!;
  const glyphLabel = (id: string) =>
    rowFor(id)
      .find((node) => node.className.startsWith("row-glyph"))!
      .getAttribute("aria-label");
  assert.equal(reason("two").textContent, "Checks failed on def5678");
  assert.equal(reason("two").hidden, false);
  assert.equal(glyphLabel("two"), "Needs you");
  assert.equal(reason("one").textContent, "No task yet");
  assert.equal(glyphLabel("one"), "Ready");
  // A scripted demo has no reason line.
  assert.equal(reason("demo").hidden, true);

  // A poll that finds nothing new leaves the rows as they were.
  const before = reason("two");
  await app.poll();
  assert.equal(reason("two"), before);

  // Working: the glyph spins and the reason counts whole minutes.
  app.setSummaries({
    two: {
      ...emptySummary("two"),
      agent: {
        id: "w",
        status: "running",
        createdAt: Date.now() - 125_000,
        endedAt: null,
        headSha: null,
      },
    },
  });
  await app.poll();
  assert.equal(reason("two").textContent, "Claude Code working · 2m");
  assert.equal(glyphLabel("two"), "Working");
  assert.doesNotMatch(content(list), /All tests pass|fedcba9|agent-only/);
});

/* ---------- Spec 0020, "Progress lines" ---------- */

const words = (node: FakeElement): string =>
  node.text.replace(/\s+/g, " ").trim();
function all(
  node: FakeElement,
  predicate: (element: FakeElement) => boolean,
): FakeElement[] {
  return node.children.flatMap((child) => [
    ...(predicate(child) ? [child] : []),
    ...all(child, predicate),
  ]);
}
const progressLines = (node: FakeElement): string[] =>
  all(node, (item) => classes(item).includes("progress-line")).map(words);
let eventCursor = 10;
const runEvent = (
  runId: string,
  type: string,
  createdAt: number,
  data: Record<string, unknown> = {},
): RunEvent => ({ cursor: ++eventCursor, runId, type, data, createdAt });
/** A finished turn: 2m 14s, three tool requests (one a command), one error. */
const workedEvents = (runId: string): RunEvent[] => [
  runEvent(runId, "run.started", 2_000),
  runEvent(runId, "agent.message", 3_000, { text: AGENT }),
  runEvent(runId, "agent.log", 4_000, {
    kind: "tool",
    message: AGENT,
    request: "command",
    simulation: false,
  }),
  runEvent(runId, "agent.log", 4_100, {
    kind: "tool",
    message: AGENT,
    request: "edit",
    simulation: false,
  }),
  runEvent(runId, "agent.log", 4_200, {
    kind: "tool",
    message: AGENT,
    request: "read",
    simulation: false,
  }),
  runEvent(runId, "agent.log", 4_300, {
    kind: "tool_error",
    message: AGENT,
    request: "edit",
    simulation: false,
  }),
  runEvent(runId, "run.completed", 136_000),
];

test("a turn ends with independent records and no command lookup", async () => {
  const app = await launch({
    runs: [run("r1", "completed")],
    events: { r1: workedEvents("r1") },
  });
  const transcript = app.element("transcript");
  assert.ok(
    all(transcript, (item) => classes(item).includes("status-text")).some(
      (item) =>
        item.textContent ===
        "Worked 2m 14s · 3 tool calls · 1 tool error · 1 command",
    ),
  );
  // The worktree record is one line, which expands into the hallmark record.
  const record = all(transcript, (item) =>
    classes(item).includes("record-disclosure"),
  );
  assert.equal(record.length, 1);
  assert.equal(record[0]!.tagName.toLowerCase(), "details");
  assert.equal(
    (record[0] as unknown as { open?: boolean }).open ?? false,
    false,
  );
  assert.deepEqual(progressLines(record[0]!), [
    "Argent recorded abc1234 · 5 files · not tested",
  ]);

  await app.answer(app.checkReads, check("c1"));
  await app.answer(app.receiptReads, null);
  const tail = all(transcript, (item) => classes(item).includes("turn-tail"));
  assert.equal(tail.length, 1);
  assert.deepEqual(progressLines(tail[0]!), [
    "Checks passed for abc1234 · 0 judging changes · 0s",
  ]);
  assert.deepEqual(app.configurationReads, []);
  app.setRuns([run("r2", "running", 20), run("r1", "completed")]);
  await app.poll();
  app.setRuns([run("r2", "completed", 20), run("r1", "completed")]);
  await app.poll();
  assert.deepEqual(app.configurationReads, []);
  await app.answer(app.receiptReads, receipt());
  assert.deepEqual(
    progressLines(transcript).filter((line) => line.startsWith("Draft")),
    ["Draft #123 opened for abc1234"],
  );
  const shown = [
    ...progressLines(transcript),
    ...all(transcript, (item) => classes(item).includes("status-text")).map(
      words,
    ),
  ].join("\n");
  for (const agent of [
    "All tests pass",
    "fedcba9",
    "agent-only",
    "Ready to merge",
    "<img",
  ])
    assert.ok(!shown.includes(agent), agent);
});

test("the check line follows the turn whose head it names, or the last turn", async () => {
  const app = await launch({
    runs: [run("r2", "completed", 20), run("r1", "completed")],
  });
  await app.answer(app.checkReads, check("c1", "failed", "stale", D));
  await app.answer(app.receiptReads, null);
  const tails = all(app.element("transcript"), (item) =>
    classes(item).includes("turn-tail"),
  );
  // Both turns recorded abc1234; none names def5678: the last turn has it.
  assert.equal(tails.length, 2);
  assert.deepEqual(progressLines(tails[0]!), []);
  assert.deepEqual(progressLines(tails[1]!), [
    "Checks failed for def5678 · test exited 1 · 0s",
  ]);
});

test("commands stay on demand and uncertain runs retain their own recovery action", async () => {
  const app = await launch({ runs: [run("r1", "running")], approved: false });
  app.setRuns([run("r1", "completed")]);
  await app.poll();
  assert.deepEqual(app.configurationReads, []);
  app.element("workspace-commands").click();
  await settle();
  assert.deepEqual(app.configurationReads, ["one"]);
  const uncertain = await launch({ runs: [run("r1", "needs_attention")] });
  const action = uncertain
    .element("transcript")
    .find((node) => node.getAttribute("data-action") === "reconcile-agent")!;
  assert.equal(action.textContent, "Check agent process group");
  action.click();
  await settle();
  assert.deepEqual(uncertain.reconciles, ["r1"]);
});

/* ---------- Roadmap (step 5) ---------- */

const roadmapReading = (
  text: string | null,
  overrides: Partial<RoadmapReading> = {},
  id = "one",
): RoadmapReading => ({
  kind: "workspace-roadmap",
  workspaceId: id,
  baseSha: BASE,
  choice: { path: "ROADMAP.md", chosenAt: 1 },
  suggestion: null,
  file:
    text === null
      ? { path: "ROADMAP.md", state: "absent" }
      : { path: "ROADMAP.md", state: "read", text },
  checked: false,
  ...overrides,
});
const suggested = (id = "one") =>
  roadmapReading(
    null,
    { choice: null, file: null, suggestion: "ROADMAP.md" },
    id,
  );
/** Every element below a node, depth first. */
const below = (node: FakeElement): FakeElement[] =>
  node.children.flatMap((child) => [child, ...below(child)]);
const button = (node: FakeElement, text: string) =>
  below(node).find(
    (child) => child.tagName === "BUTTON" && content(child).includes(text),
  );

test("the roadmap is read at the base once per workspace and window, and again only on a choice or Retry", async () => {
  const app = await launch();
  assert.equal(app.roadmapReads.length, 1);
  assert.equal(app.roadmapReads[0]!.id, "one");
  assert.equal(app.glance("roadmap"), "Roadmap: Reading the roadmap…");
  await app.answer(app.roadmapReads, suggested());
  assert.equal(app.glance("roadmap"), "Roadmap: Follow ROADMAP.md?");
  // Polling, a turn and expanding read nothing new.
  await app.poll();
  await app.poll();
  app.element("card-roadmap-head").click();
  await settle();
  assert.equal(app.roadmapReads.length, 1);
  // Another workspace is read once when it opens; coming back reads nothing.
  await app.select("two");
  assert.equal(app.roadmapReads.length, 2);
  assert.equal(app.roadmapReads[1]!.id, "two");
  app.roadmapReads[1]!.reject(
    new Error("Request rejected (408): Reading the roadmap file timed out"),
  );
  await settle();
  await settle();
  assert.equal(
    app.glance("roadmap"),
    "Roadmap: Reading the roadmap file timed out",
  );
  const retry = button(app.element("card-roadmap-body"), "Retry");
  assert.ok(retry, "a refused reading offers Retry");
  retry.click();
  await settle();
  assert.equal(app.roadmapReads.length, 3);
  await app.answer(app.roadmapReads, roadmapReading("- [ ] two\n", {}, "two"));
  assert.equal(app.glance("roadmap"), "Roadmap: 0 of 1 checked, Now, two");
  await app.select("one");
  assert.equal(app.roadmapReads.length, 3);
  assert.equal(app.glance("roadmap"), "Roadmap: Follow ROADMAP.md?");
  // Demos have no repository and no roadmap.
  await app.select("demo");
  assert.equal(app.element("cockpit").hidden, true);
  assert.equal(app.roadmapReads.length, 3);
});

test("following the suggestion takes one click; Choose… lists the base's files and sends back only one of them", async () => {
  const app = await launch();
  await app.answer(app.roadmapReads, suggested());
  app.element("card-roadmap-head").click();
  await settle();
  const body = app.element("card-roadmap-body");
  assert.match(content(body), /ROADMAP\.md is at the root of base 9f3c2e1/);
  button(body, "Follow ROADMAP.md")!.click();
  await settle();
  assert.deepEqual(app.choices, ["one:ROADMAP.md"]);
  await app.answer(
    app.roadmapReads,
    roadmapReading("# Plan\n- [x] one\n- [ ] two\n- [ ] three\n"),
  );
  assert.equal(app.glance("roadmap"), "Roadmap: 1 of 3 checked, Now, two");
  const glance = app.element("card-roadmap-glance");
  assert.deepEqual(
    below(glance)
      .filter((node) => node.className.startsWith("notch"))
      .map((node) => node.className),
    ["notch notch-done", "notch notch-now", "notch notch-open"],
  );
  assert.match(
    content(body),
    /As written in ROADMAP\.md at 9f3c2e1, not checked by Argent/,
  );
  assert.match(content(body), /twonow/);
  assert.match(content(body), /threenext/);
  // Change file… lists the files at the base, read only now.
  assert.equal(app.candidateReads.length, 0);
  button(body, "Change file…")!.click();
  await settle();
  assert.equal(app.element("roadmap-dialog").open, true);
  assert.equal(app.candidateReads.length, 1);
  await app.answer(app.candidateReads, {
    kind: "roadmap-candidates",
    workspaceId: "one",
    baseSha: BASE,
    entries: [
      { path: "ROADMAP.md", size: 40 },
      { path: "docs/plan \u{202e}dm.md", size: 4096 },
    ],
    truncated: true,
  });
  const list = app.element("roadmap-list");
  assert.match(
    content(app.element("roadmap-dialog-note")),
    /Only the first 500 are listed, root first/,
  );
  assert.match(content(list), /docs\/plan \\u202edm\.md4 KiB/);
  assert.equal(
    below(list)
      .find((node) => node.className.includes("is-chosen"))
      ?.getAttribute("aria-current"),
    "true",
  );
  button(list, "docs/plan")!.click();
  await settle();
  assert.deepEqual(app.choices, [
    "one:ROADMAP.md",
    "one:docs/plan \u{202e}dm.md",
  ]);
  await app.answer(
    app.roadmapReads,
    roadmapReading(null, {
      choice: { path: "docs/plan \u{202e}dm.md", chosenAt: 2 },
      file: { path: "docs/plan \u{202e}dm.md", state: "absent" },
    }),
  );
  assert.equal(app.element("roadmap-dialog").open, false);
  assert.equal(
    app.glance("roadmap"),
    "Roadmap: docs/plan \\u202edm.md is not in base 9f3c2e1",
  );
});

test("a box checked on this branch is marked from the changes reading and links to the diff", async () => {
  const app = await launch();
  await app.answer(
    app.roadmapReads,
    roadmapReading("- [x] one\n- [ ] two\n- [ ] three\n"),
  );
  app.element("card-roadmap-head").click();
  app.element("card-changes-head").click();
  await settle();
  await app.answer(app.changeReads, {
    ...changes(),
    files: [
      {
        path: "ROADMAP.md",
        previousPath: null,
        status: "modified",
        oldMode: "100644",
        newMode: "100644",
        binary: false,
        diff: "@@ -1,3 +1,3 @@\n-- [x] one\n-- [ ] two\n-- [ ] three\n+- [x] one\n+- [x] two\n+- [ ] three\n",
      },
    ],
  });
  // "Now" stays at the base's first unchecked item; its notch is underlined.
  assert.equal(app.glance("roadmap"), "Roadmap: 1 of 3 checked, Now, two");
  assert.deepEqual(
    below(app.element("card-roadmap-glance"))
      .filter((node) => node.className.startsWith("notch"))
      .map((node) => node.className),
    ["notch notch-done", "notch notch-now notch-changed", "notch notch-open"],
  );
  const body = app.element("card-roadmap-body");
  assert.match(content(body), /Checked on this branch, not at base 9f3c2e1/);
  button(body, "See the change")!.click();
  await settle();
  assert.equal(app.element("changes-panel").hidden, false);
});

test("roadmap text is literal: no element from the file, no link, no image, no agent text", async () => {
  const app = await launch({ runs: [run("r1", "completed")] });
  await app.answer(
    app.roadmapReads,
    roadmapReading(
      "# <h1>Title</h1>\n- [ ] <img src=x onerror=alert(1)> [go](https://example.invalid) ![p](https://example.invalid/p.png) `code`\n",
    ),
  );
  app.element("card-roadmap-head").click();
  await settle();
  const body = app.element("card-roadmap-body");
  const tags = new Set(
    below(body)
      .map((node) => node.tagName)
      .filter(Boolean),
  );
  for (const tag of ["IMG", "A", "SCRIPT", "H1", "IFRAME"])
    assert.equal(tags.has(tag), false, tag);
  assert.match(content(body), /<h1>Title<\/h1>/);
  assert.match(content(body), /<img src=x onerror=alert\(1\)> go p code/);
  assert.ok(
    below(body).some(
      (node) => node.className === "inline-code" && node.textContent === "code",
    ),
  );
  assert.doesNotMatch(
    cardText(app),
    /All tests pass|fedcba9|agent-only|Ready to merge/,
  );
});

test("a workspace's roadmap reply still lands after switching away during its read", async () => {
  const app = await launch();
  await app.select("two");
  assert.deepEqual(
    app.roadmapReads.map((read) => read.id),
    ["one", "two"],
  );
  app.roadmapReads[0]!.resolve(roadmapReading("- [ ] mine\n"));
  await settle();
  await app.answer(
    app.roadmapReads,
    roadmapReading(null, { choice: null, file: null }, "two"),
  );
  assert.equal(app.glance("roadmap"), "Roadmap: Choose a file to follow");
  await app.select("one");
  assert.equal(app.roadmapReads.length, 2);
  assert.equal(app.glance("roadmap"), "Roadmap: 0 of 1 checked, Now, mine");
});

test("an unchanged poll writes nothing to the roadmap card", async () => {
  const app = await launch();
  await app.answer(
    app.roadmapReads,
    roadmapReading("# Plan\n" + "- [ ] item\n".repeat(400)),
  );
  app.element("card-roadmap-head").click();
  await settle();
  const glance = app.element("card-roadmap-glance").children.slice();
  const body = app.element("card-roadmap-body").children.slice();
  assert.ok(body.length > 0);
  await app.poll();
  await app.poll();
  assert.deepEqual(
    app
      .element("card-roadmap-glance")
      .children.map((child, index) => child === glance[index]),
    glance.map(() => true),
  );
  assert.deepEqual(
    app
      .element("card-roadmap-body")
      .children.map((child, index) => child === body[index]),
    body.map(() => true),
  );
});

test("ready cards paint under a resting pointer and distinguish a cached list from a fresh reading", async () => {
  const app = await launch();
  const body = app.element("card-changes-body");
  const toggle = app.element("card-changes-head");
  app.element("cockpit").fire("pointerenter");
  toggle.click();
  await app.answer(app.changeReads, changes());
  const first = button(body, "a.ts")!;
  assert.ok(first);
  assert.equal(first.disabled, false);
  await app.poll();
  assert.equal(button(body, "a.ts"), first);
  toggle.click();
  toggle.click();
  assert.equal(app.changeReads.length, 2);
  assert.match(content(body), /Refreshing… Showing the previous reading/);
  assert.equal(button(body, "a.ts")!.disabled, true);
  await app.select("two");
  assert.doesNotMatch(content(body), /a.ts/);
  app.changeReads[1]!.resolve(changes());
  await settle();
  assert.doesNotMatch(content(body), /a.ts/);
  await app.answer(app.changeReads, { ...changes("two"), files: [] });
  assert.equal(
    app.glance("changes"),
    "Changes: No changes against base 9f3c2e1",
  );
  assert.doesNotMatch(content(body), /Refreshing|a.ts/);
});

test("project map groups real branches, opens nested paths on request and reuses the same diff", async () => {
  const app = await launch();
  await app.answer(
    app.roadmapReads,
    roadmapReading("# Ship\n- [ ] Plan\n  - [ ] Review\n"),
  );
  app.element("card-roadmap-head").click();
  button(app.element("card-roadmap-body"), "Explore project map")!.click();
  const branches = app.element("map-branches");
  assert.equal(app.element("project-map").open, true);
  assert.equal(all(branches, (n) => classes(n).includes("map-base")).length, 1);
  assert.equal(
    all(branches, (n) => classes(n).includes("map-branch")).length,
    2,
  );
  assert.match(content(branches), /argent\/oneCurrent/);
  assert.doesNotMatch(content(branches), /demo/);
  assert.equal(
    all(app.element("map-plan"), (n) => classes(n).includes("plan-children"))
      .length,
    1,
  );
  assert.equal(app.changeReads.length, 0);
  const files = app.element("map-changes");
  files.open = true;
  files.fire("toggle");
  assert.equal(app.changeReads.length, 1);
  await app.answer(app.changeReads, changes());
  const paths = app.element("map-files");
  assert.match(content(paths), /"src"/);
  button(paths, "a.ts")!.click();
  assert.equal(app.element("project-map").open, false);
  assert.match(app.element("changes-file-title").textContent, /src\/a.ts/);
  assert.equal(app.changeReads.length, 1);
});

test("map queue preserves written fields, folds checked rows and switches to the selected workspace", async () => {
  const app = await launch();
  await app.answer(
    app.roadmapReads,
    roadmapReading(
      [
        "## Work queue",
        "| # | Item | Status | Depends on | Done when |",
        "| --- | --- | --- | --- | --- |",
        ...[1, 2, 3].map((n) => `| ${n} | Closed ${n} | Done | | |`),
        "| 7 | Review | Next | 3 | <img src=x> |",
        "| 8 | Publish | Planned | 7 | Ship |",
      ].join("\n"),
    ),
  );
  app.element("card-roadmap-head").click();
  button(app.element("card-roadmap-body"), "Explore project map")!.click();
  const plan = app.element("map-plan");
  assert.equal(
    app.glance("roadmap"),
    "Roadmap: 3 of 5 checked, First open, Review",
  );
  assert.match(content(plan), /3 checked at base/);
  assert.match(content(plan), /Publishsecond open#8Status in filePlanned/);
  assert.match(
    content(plan),
    /Reviewfirst open#7Status in fileNextDepends on3Done when<img src=x>/,
  );
  assert.equal(
    plan.find((n) => n.tagName === "IMG"),
    undefined,
  );
  assert.equal(app.changeReads.length, 0);
  button(app.element("map-branches"), "Open workspace")!.click();
  await settle();
  assert.equal(app.element("project-map").open, false);
  assert.equal(app.element("workspace-branch").textContent, "argent/two");
});
