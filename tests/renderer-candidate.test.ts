import assert from "node:assert/strict";
import { suggestion } from "./desktop-suggestion-fixture.js";
import { test } from "node:test";
import type {
  CandidateReviewView,
  CandidateConsentReceiptView,
} from "../src/desktop/contracts.js";
import {
  fakeDocument,
  loadRenderer,
  settle,
  openWorkspace,
} from "./renderer-loader.js";

const base = "a".repeat(40),
  identity = "c".repeat(64);
const config = {
  kind: "local-command-config" as const,
  config: {
    version: 1 as const,
    commands: {
      setup: { argv: ["npm", "ci"] },
      test: { argv: ["node", "test.js"] },
      run: { argv: ["node", "serve.js"] },
    },
  },
  source: {
    path: "argent.json" as const,
    baseSha: base,
    blobId: "b".repeat(40),
    sha256: "d".repeat(64),
  },
  approvalCandidate: {
    identity,
    policyVersion: "argent-local-commands-v1" as const,
  },
};
const review = (workspaceId = "one"): CandidateReviewView => ({
  kind: "local-candidate-review",
  workspaceId,
  identity,
  policyVersion: "argent-local-command-review-v1",
  baseSha: base,
  headSha: "e".repeat(40),
  treeId: "f".repeat(40),
  configurationState: "changed",
  configuration: config,
  approvalId: "approval",
  judgingChanges: {
    testPaths: null,
    registrySettings: null,
    commandPaths: [0],
    skips: null,
    packages: null,
    scripts: null,
  },
  summary: { files: 2, textFiles: 2, binaryFiles: 0 },
  files: [
    {
      path: "argent.json",
      previousPath: null,
      status: "modified",
      oldMode: "100644",
      newMode: "100755",
      oldBlobId: "1".repeat(40),
      newBlobId: "2".repeat(40),
      oldBytes: 100,
      newBytes: 200,
      configuration: true,
      binary: false,
      diff: "--- argent.json\n+++ argent.json\n-npm test\n+<script>alert(1)</script>\n+\t\u202e\u200b\\t\n",
    },
    {
      path: "new\nname",
      previousPath: 'old"name',
      status: "renamed",
      oldMode: "120000",
      newMode: "120000",
      oldBlobId: "3".repeat(40),
      newBlobId: "3".repeat(40),
      oldBytes: 3,
      newBytes: 3,
      configuration: false,
      binary: false,
      diff: "",
    },
  ],
  consent: null,
  executionAllowed: false,
  tested: false,
});
const receipt: CandidateConsentReceiptView = {
  kind: "local-candidate-consent-receipt",
  workspaceId: "one",
  id: "consent",
  reviewIdentity: identity,
  headSha: "e".repeat(40),
  createdAt: 1000,
  historical: true,
  executionAllowed: false,
  tested: false,
};
interface Deferred<T> {
  resolve: (value: T) => void;
  reject: (error: Error) => void;
  args: unknown[];
}
async function launch() {
  const { element, document } = fakeDocument();
  let online = true,
    timer: (() => void) | undefined,
    keys = 0;
  const reads: Deferred<CandidateReviewView>[] = [],
    writes: Deferred<CandidateConsentReceiptView>[] = [];
  const previews: Deferred<unknown>[] = [];
  const publications: Deferred<unknown>[] = [],
    publicationReviews: Deferred<unknown>[] = [];
  // Reads by the publication dialogs, and the Pull request card's own reads
  // at the moments of spec 0020 (workspace opened, turn ended, publication).
  const statusReads: string[] = [];
  const cardStatusReads: string[] = [];
  let savedPublication: unknown = null;
  let gitDefaults: unknown = null;
  const checkRequests: Deferred<unknown>[] = [];
  const runReads: Deferred<CandidateReviewView>[] = [],
    runWrites: Deferred<CandidateConsentReceiptView>[] = [],
    runRequests: Deferred<unknown>[] = [];
  const workspaces = ["one", "two"].map((id) => ({
    id,
    provider: "local-worktree",
    repository: "/repo",
    state: "running",
    createdAt: 1,
    local: {
      repositoryPath: "/repo",
      worktreePath: `/worktrees/${id}`,
      branch: `argent/${id}`,
      baseSha: base,
    },
  }));
  loadRenderer({
    Error,
    Map,
    crypto: { randomUUID: () => `key-${++keys}` },
    document,
    window: {
      argent: {
        status: async () => ({ connected: online }),
        listWorkspaces: async () => ({ items: workspaces, nextCursor: null }),
        listRuns: async () => ({ items: [], nextCursor: null }),
        commandConfiguration: async (workspaceId: string) => ({
          kind: "local-command-configuration",
          workspaceId,
          configuration: config,
          approval: { id: "approval", approvedAt: 1 },
          executionAllowed: false,
        }),
        latestRunAction: async () => null,
        runCandidateReview: (...args: unknown[]) =>
          new Promise<CandidateReviewView>((resolve, reject) =>
            runReads.push({ resolve, reject, args }),
          ),
        consentRunCandidate: (...args: unknown[]) =>
          new Promise<CandidateConsentReceiptView>((resolve, reject) =>
            runWrites.push({ resolve, reject, args }),
          ),
        startRunAction: (...args: unknown[]) =>
          new Promise((resolve, reject) =>
            runRequests.push({ resolve, reject, args }),
          ),
        draftEvidence: (...args: unknown[]) =>
          new Promise((resolve, reject) =>
            previews.push({ args, resolve, reject }),
          ),
        publicationStatus: async (id: string) => {
          (element("draft-evidence-dialog").open ||
          element("publication-status-dialog").open
            ? statusReads
            : cardStatusReads
          ).push(id);
          return savedPublication;
        },
        gitDefaults: async () => {
          if (!gitDefaults) throw new Error("Git settings unavailable");
          return gitDefaults;
        },
        reviewPublication: (...args: unknown[]) =>
          new Promise((resolve, reject) =>
            publicationReviews.push({ resolve, reject, args }),
          ),
        publishDraft: (...args: unknown[]) =>
          new Promise((resolve, reject) =>
            publications.push({ resolve, reject, args }),
          ),
        latestCheck: async () => null,
        runChecks: (...args: unknown[]) =>
          new Promise((resolve, reject) =>
            checkRequests.push({ resolve, reject, args }),
          ),
        candidateReview: (...args: unknown[]) =>
          new Promise<CandidateReviewView>((resolve, reject) =>
            reads.push({ resolve, reject, args }),
          ),
        consentCandidate: (...args: unknown[]) =>
          new Promise<CandidateConsentReceiptView>((resolve, reject) =>
            writes.push({ resolve, reject, args }),
          ),
      },
      addEventListener() {},
    },
    localStorage: {
      getItem: () => null,
      setItem() {},
      removeItem() {},
    },
    setTimeout: (callback: () => void) => {
      timer = callback;
      return 1;
    },
    clearTimeout: () => {
      timer = undefined;
    },
  });
  await settle();
  await openWorkspace(element, "one");
  const app = {
    element,
    stopWorkspace: () => {
      workspaces[0]!.state = "stopped";
    },
    reads,
    writes,
    checkRequests,
    publicationReviews,
    publications,
    statusReads,
    cardStatusReads,
    knowGit: (value: unknown) => {
      gitDefaults = value;
    },
    savePublication: (saved: unknown) => {
      savedPublication = saved;
    },
    previews,
    runReads,
    runWrites,
    runRequests,
    status: () => element("candidate-status").textContent,
    async open() {
      element("workspace-commands").click();
      await settle();
      assert.equal(element("commands-review").disabled, false);
      element("commands-review").click();
    },
    async openRun() {
      element("workspace-commands").click();
      await settle();
      assert.equal(element("commands-review-run").disabled, false);
      element("commands-review-run").click();
    },
    async show(shown = review()) {
      await app.open();
      reads.at(-1)!.resolve(shown);
      await settle();
    },
    async poll(value = online) {
      online = value;
      assert.ok(timer);
      timer();
      await settle();
    },
    async select(id: string) {
      const row = element("workspace-list").find(
        (e) => e.dataset.workspaceId === id,
      );
      assert.ok(row);
      row.click();
      await settle();
    },
  };
  return app;
}

test("candidate review identifies the approved npm suggestion when this commit adds argent.json", async () => {
  const app = await launch();
  const shown = review();
  shown.configuration = suggestion(base);
  shown.configurationState = "added";
  shown.files = [
    {
      ...shown.files[0]!,
      status: "added",
      oldMode: null,
      oldBlobId: null,
      oldBytes: null,
    },
  ];
  await app.show(shown);
  const content = app.element("candidate-files").text;
  assert.match(
    content,
    /npm suggestion you approved for this workspace's base/,
  );
  assert.match(content, /This commit adds argent\.json/);
  assert.match(content, /scripts and dependencies/);
  assert.equal(app.writes.length, 0);
  assert.equal(app.checkRequests.length, 0);
});

test("candidate dialog shows all text, command arguments and change metadata literally without polling the repository", async () => {
  const app = await launch();
  assert.equal(app.reads.length, 0);
  await app.show();
  assert.equal(app.element("commands-dialog").open, false);
  assert.equal(app.element("candidate-dialog").open, true);
  const shown = app.element("candidate-files").text;
  for (const expected of [
    base,
    "e".repeat(40),
    "f".repeat(40),
    '"npm"',
    '"ci"',
    '"node"',
    '"test.js"',
    "100644",
    "100755",
    "120000",
    "1".repeat(40),
    "2".repeat(40),
    "100 bytes",
    "200 bytes",
    "configuration",
    "<script>alert(1)</script>",
    "\\t\\u202e\\u200b\\\\t",
    '"new\\nname"',
    '"old\\"name"',
  ])
    assert.ok(shown.includes(expected), expected);
  assert.doesNotMatch(shown, /[\u202e\u200b]/);
  // The readable diff is drawn line by line and never folds before consent.
  const files = app.element("candidate-files");
  assert.ok(files.find((e) => /\bdiff-line\b/.test(e.className)));
  assert.equal(
    files.find((e) => e.className === "diff-fold"),
    undefined,
  );
  assert.equal(
    app
      .element("candidate-files")
      .find(
        (e) => e.textContent.includes("<script>") && e.children.length !== 0,
      ),
    undefined,
  );
  assert.equal(app.element("candidate-consent").disabled, false);
  await app.poll();
  await app.poll();
  assert.equal(app.reads.length, 1);
  assert.equal(app.writes.length, 0);
  app.element("candidate-refresh").click();
  assert.equal(app.element("candidate-content").hidden, true);
  assert.equal(app.element("candidate-consent").disabled, true);
  app.element("candidate-refresh").fire("click");
  assert.equal(app.reads.length, 2);
});

test("consent sends only the displayed review identity and refreshes before showing a current match", async () => {
  const app = await launch();
  await app.show();
  assert.match(app.element("candidate-consent").className, /primary/);
  assert.doesNotMatch(app.element("candidate-run").className, /primary/);
  app.element("candidate-consent").click();
  app.element("candidate-consent").fire("click");
  assert.deepEqual(app.writes[0]!.args, ["one", identity, "key-1"]);
  assert.equal(app.writes.length, 1);
  assert.equal(app.element("candidate-refresh").disabled, true);
  assert.equal(app.element("candidate-close").focused, true);
  app.writes[0]!.resolve(receipt);
  await settle();
  assert.equal(app.reads.length, 2);
  assert.equal(app.element("candidate-content").hidden, true);
  assert.doesNotMatch(
    app.element("candidate-consent-status").textContent,
    /recorded/,
  );
  app.reads[1]!.resolve({
    ...review(),
    consent: { id: "consent", createdAt: 1000 },
  });
  await settle();
  assert.match(app.status(), /matches this reading.*Run checks/);
  assert.equal(app.element("candidate-consent").disabled, true);
  // The main button moves on to the run once consent is recorded.
  assert.doesNotMatch(app.element("candidate-consent").className, /primary/);
  assert.match(app.element("candidate-run").className, /primary/);
  app.element("candidate-consent").fire("click");
  assert.equal(app.writes.length, 1);
  app.element("candidate-dialog").fire("cancel");
  assert.equal(app.element("candidate-dialog").open, false);
  assert.equal(app.element("workspace-commands").focused, true);
});

test("binary and no-test reviews remain readable but cannot be consented to; failures show no partial review", async () => {
  const app = await launch();
  const binary = structuredClone(review());
  binary.files = [{ ...binary.files[0]!, binary: true, diff: "" }];
  binary.summary = { files: 1, textFiles: 0, binaryFiles: 1 };
  await app.show(binary);
  assert.match(app.status(), /Binary.*cannot receive consent/);
  assert.match(app.element("candidate-files").text, /not displayed/);
  assert.equal(app.element("candidate-consent").disabled, true);
  app.element("candidate-consent").fire("click");
  assert.equal(app.writes.length, 0);
  app.element("candidate-refresh").click();
  const noTest = structuredClone(review());
  noTest.configuration = {
    ...noTest.configuration,
    config: { version: 1, commands: { setup: { argv: ["npm", "ci"] } } },
  };
  app.reads.at(-1)!.resolve(noTest);
  await settle();
  assert.match(app.status(), /no test command/);
  assert.equal(app.element("candidate-consent").disabled, true);
  for (const error of [
    "Request rejected (409): Workspace does not match an approved clean commit",
    "Request rejected (413): Candidate review exceeds inspection limits",
    "Request rejected (409): Consent requires an idle local workspace",
  ]) {
    app.element("candidate-refresh").click();
    app.reads.at(-1)!.reject(new Error(error));
    await settle();
    assert.equal(app.element("candidate-content").hidden, true);
    assert.equal(app.element("candidate-consent").disabled, true);
    assert.equal(
      app.status(),
      error.replace(/^Request rejected \(\d+\): /, ""),
    );
  }
  app.element("candidate-refresh").click();
  app.reads.at(-1)!.resolve({ ...review(), baseSha: "9".repeat(40) });
  await settle();
  assert.match(app.status(), /different workspace or base/);
});

test("uncertain and rejected consent retries preserve the key for exactly that review", async () => {
  const app = await launch();
  await app.show();
  for (const error of [
    "Service unavailable",
    "Request rejected (409): Candidate changed",
  ]) {
    app.element("candidate-consent").click();
    app.writes.at(-1)!.reject(new Error(error));
    await settle();
    assert.match(app.status(), /Refresh/);
    assert.equal(app.element("candidate-content").hidden, true);
    app.element("candidate-refresh").click();
    app.reads.at(-1)!.resolve(review());
    await settle();
  }
  app.element("candidate-consent").click();
  assert.deepEqual(
    app.writes.map((w) => w.args[2]),
    ["key-1", "key-1", "key-1"],
  );
  app.writes.at(-1)!.reject(new Error("Changed"));
  await settle();
  app.element("candidate-refresh").click();
  app.reads.at(-1)!.resolve({ ...review(), identity: "f".repeat(64) });
  await settle();
  app.element("candidate-consent").click();
  assert.deepEqual(app.writes.at(-1)!.args, ["one", "f".repeat(64), "key-2"]);
});

test("close, workspace change and disconnect invalidate late candidate responses, receipts and errors", async () => {
  const app = await launch();
  await app.open();
  app.element("candidate-close").click();
  await app.open();
  app.reads[0]!.resolve(review());
  await settle();
  assert.equal(app.element("candidate-content").hidden, true);
  app.reads[1]!.resolve(review());
  await settle();
  app.element("candidate-consent").click();
  await app.select("two");
  assert.equal(app.element("candidate-dialog").open, false);
  await app.open();
  app.writes[0]!.resolve(receipt);
  await settle();
  assert.equal(app.reads.length, 3);
  app.reads[2]!.resolve(review("one"));
  await settle();
  assert.match(app.status(), /different workspace/);
  app.element("candidate-refresh").click();
  await app.poll(false);
  app.reads[3]!.resolve(review("two"));
  await settle();
  assert.equal(app.element("candidate-content").hidden, true);
  assert.match(app.status(), /disconnected/);
  await app.poll(true);
  assert.match(app.status(), /reconnected\. Refresh/);
  assert.equal(app.reads.length, 4);
  app.element("candidate-refresh").click();
  app.reads[4]!.resolve(review("two"));
  await settle();
  app.element("candidate-consent").click();
  await app.poll(false);
  await app.poll(true);
  app.writes[1]!.reject(new Error("Request rejected (409): Old failure"));
  await settle();
  assert.doesNotMatch(app.status(), /Old failure/);
});

test("Run checks is explicit, consent-bound, duplicate-safe while pending and retains uncertain keys", async () => {
  const app = await launch();
  await app.show({ ...review(), consent: { id: "consent", createdAt: 1 } });
  assert.equal(app.checkRequests.length, 0);
  app.element("candidate-run").click();
  app.element("candidate-run").fire("click");
  assert.equal(app.checkRequests.length, 1);
  assert.deepEqual(app.checkRequests[0]!.args, ["one", "consent", "key-1"]);
  app.checkRequests[0]!.reject(new Error("Connection lost"));
  await settle();
  app.element("candidate-run").click();
  assert.deepEqual(app.checkRequests[1]!.args, app.checkRequests[0]!.args);
  app.checkRequests[1]!.resolve({});
  await settle();
  assert.equal(app.element("candidate-dialog").open, false);
  assert.equal(app.element("checks-dialog").open, true);
});

test("run review requires its own receipt, rejects late check review and launches only the run action", async () => {
  const app = await launch();
  await app.open();
  app.element("candidate-close").click();
  await app.openRun();
  app.reads[0]!.resolve({
    ...review(),
    consent: { id: "test-consent", createdAt: 1 },
  });
  await settle();
  assert.equal(app.element("candidate-content").hidden, true);
  const runReview = { ...review(), action: "setup-run" as const };
  app.runReads[0]!.resolve(runReview);
  await settle();
  assert.match(app.element("candidate-files").text, /serve.js/);
  assert.doesNotMatch(app.element("candidate-files").text, /"test.js"/);
  assert.match(app.element("candidate-notice").text, /not test evidence/);
  app.element("candidate-consent").click();
  assert.equal(app.writes.length, 0);
  assert.equal(app.runWrites.length, 1);
  app.runWrites[0]!.resolve({ ...receipt, action: "setup-run" });
  await settle();
  assert.equal(app.element("candidate-run").disabled, true);
  app.runReads[1]!.resolve({
    ...runReview,
    consent: { id: "run-consent", createdAt: 1 },
  });
  await settle();
  assert.equal(app.runRequests.length, 0);
  app.element("candidate-run").click();
  app.element("candidate-run").fire("click");
  assert.equal(app.checkRequests.length, 0);
  assert.deepEqual(app.runRequests[0]!.args, ["one", "run-consent", "key-2"]);
  app.runRequests[0]!.reject(new Error("Connection lost"));
  await settle();
  app.element("candidate-run").click();
  assert.deepEqual(app.runRequests[1]!.args, app.runRequests[0]!.args);
  app.runRequests[1]!.resolve({});
  await settle();
  assert.equal(app.element("checks-title").text, "Run results");
  assert.equal(app.element("candidate-dialog").open, false);
});

test("run review rejects a response containing setup-test consent", async () => {
  const app = await launch();
  await app.openRun();
  app.runReads[0]!.resolve({
    ...review(),
    consent: { id: "test-consent", createdAt: 1 },
  });
  await settle();
  assert.equal(app.element("candidate-content").hidden, true);
  assert.equal(app.element("candidate-run").disabled, true);
  assert.match(app.status(), /different workspace or base/);
});

test("the report displays escaped renamed test paths and coverage limits before consent", async () => {
  const app = await launch();
  const shown = review();
  shown.files = [
    shown.files[0]!,
    { ...shown.files[1]!, path: "new\nname.test.ts" },
  ];
  shown.judgingChanges = {
    testPaths: [1],
    registrySettings: null,
    commandPaths: [0],
    skips: [{ file: 1, entries: null }],
    packages: null,
    scripts: null,
  };
  await app.show(shown);
  const section = app
    .element("candidate-files")
    .children.find((e) => e.text.includes("Judging changes"));
  assert.ok(section);
  assert.ok(
    section.text.includes(
      'renamed · "old\\"name" → "new\\nname.test.ts" · symbolic link',
    ),
  );
  assert.ok(section.text.includes("1 changed test path"));
  assert.ok(section.text.includes('modified · "argent.json"'));
  assert.ok(section.text.includes("1 changed configuration or workflow file"));
  assert.ok(section.text.includes("Not checkable"));
  assert.equal(app.element("candidate-consent").disabled, false);
});

test("npm script names stay literal and an unsummarised manifest stays visible", async () => {
  const app = await launch(),
    shown = review();
  shown.files = [
    { ...shown.files[0]!, path: "package.json" },
    { ...shown.files[1]!, path: "other/package.json" },
  ];
  shown.judgingChanges = {
    testPaths: null,
    registrySettings: null,
    commandPaths: [],
    skips: null,
    packages: null,
    scripts: [
      { file: 0, entries: [{ name: "<b>\n\u202e", change: "added" }] },
      { file: 1, entries: null },
    ],
  };
  await app.show(shown);
  const text = app.element("candidate-files").text;
  assert.ok(text.includes('added · "<b>\\n\\u202e"'));
  assert.match(text, /other\/package.json" · changed and not summarised/);
  assert.doesNotMatch(text, /No npm script definitions changed/);
});

test("skip marker review identifies the changed file and candidate source line", async () => {
  const app = await launch(),
    shown = review();
  shown.files = [{ ...shown.files[0]!, path: "<sample>.test.ts" }];
  shown.judgingChanges = {
    testPaths: [0],
    registrySettings: null,
    commandPaths: [],
    packages: null,
    scripts: null,
    skips: [{ file: 0, entries: [{ line: 12, marker: "test.skip" }] }],
  };
  await app.show(shown);
  assert.match(
    app.element("candidate-files").text,
    /"<sample>\.test\.ts" · new skip markers.*test\.skip · line 12/s,
  );
});

test("package locations and both lockfile versions use literal text and visible escapes", async () => {
  const app = await launch(),
    shown = review();
  shown.files = [{ ...shown.files[0]!, path: "<p>/package-lock.json" }];
  shown.judgingChanges = {
    testPaths: null,
    registrySettings: null,
    commandPaths: [],
    scripts: null,
    skips: null,
    packages: [
      {
        file: 0,
        entries: [
          {
            location: "node_modules/<b>\u202e",
            change: "modified",
            newInstallScript: true,
            resolution: { before: "npm registry URL", after: "Git reference" },
            before: 'one"',
            after: "two\n",
          },
        ],
      },
    ],
  };
  await app.show(shown);
  assert.ok(
    app
      .element("candidate-files")
      .text.includes(
        'modified · "node_modules/<b>\\u202e" · "one\\"" → "two\\n"',
      ),
  );
  assert.match(
    app.element("candidate-files").text,
    /newly declares an install script/,
  );
  assert.match(
    app.element("candidate-files").text,
    /npm registry URL → Git reference/,
  );
  assert.doesNotMatch(app.element("candidate-files").text, /\u202e/);
});

test("registry settings have their own coverage when neither commit contains a lockfile", async () => {
  const app = await launch(),
    shown = review();
  shown.files = [
    { ...shown.files[0]!, path: "scope\n/.npmrc" },
    { ...shown.files[0]!, path: "other/.npmrc" },
  ];
  shown.judgingChanges = {
    testPaths: null,
    commandPaths: [],
    scripts: null,
    skips: null,
    packages: null,
    registrySettings: [
      { file: 0, entries: [{ name: "@sample:registry", change: "modified" }] },
      { file: 1, entries: null },
    ],
  };
  await app.show(shown);
  const report = app
    .element("candidate-files")
    .children.find((e) => e.text.includes("Judging changes"))!;
  assert.match(report.text, /Dependency lockfiles · Not checkable/);
  assert.ok(report.text.includes('"scope\\n/.npmrc" · registry settings'));
  assert.ok(report.text.includes('modified · "@sample:registry"'));
  assert.ok(
    report.text.includes('"other/.npmrc" · changed and not summarised'),
  );
  assert.doesNotMatch(report.text, /No recognised registry settings changed/);
});

test("draft evidence preview reads only its displayed test candidate and discards late or mismatched replies", async () => {
  const app = await launch();
  await app.show();
  app.element("candidate-evidence").click();
  assert.deepEqual(app.previews[0]!.args, ["one", identity]);
  app.element("draft-evidence-close").click();
  app.element("candidate-evidence").click();
  app.previews[0]!.resolve({
    workspaceId: "one",
    reviewIdentity: identity,
    headSha: review().headSha,
    body: "obsolete",
  });
  await settle();
  assert.equal(app.element("draft-evidence-body").hidden, true);
  app.previews[1]!.resolve({
    workspaceId: "one",
    reviewIdentity: identity,
    headSha: base,
    body: "wrong commit",
  });
  await settle();
  assert.match(
    app.element("draft-evidence-status").textContent,
    /does not match/,
  );
  app.element("draft-evidence-close").click();
  app.element("candidate-evidence").click();
  app.previews[2]!.resolve({
    workspaceId: "one",
    reviewIdentity: identity,
    headSha: review().headSha,
    body: "## Preview\n<html>literal</html>",
  });
  await settle();
  assert.equal(
    app.element("draft-evidence-body").textContent,
    "## Preview\n<html>literal</html>",
  );
  await app.poll(false);
  assert.equal(app.element("draft-evidence-dialog").open, false);
  assert.equal(app.element("draft-evidence-body").textContent, "");
  assert.equal(app.writes.length, 0);
  assert.equal(app.checkRequests.length, 0);
});

const draftFields = {
  repository: "example/project",
  baseBranch: "main",
  title: "Review the <example> change",
  reviewIdentity: identity,
};
const draftPlan = {
  ...draftFields,
  workspaceId: "one",
  branch: "argent/one",
  headSha: review().headSha,
  baseSha: base,
  commitCount: 2,
  identity: "d".repeat(64),
  body: "## Complete description\n<script>literal</script>\nFinal finding.",
};
const published = {
  ...draftPlan,
  status: "published",
  phase: "complete",
  url: "https://github.com/example/project/pull/17",
};
async function openPublication(app: Awaited<ReturnType<typeof launch>>) {
  app.element("candidate-evidence").click();
  app.previews.at(-1)!.resolve({
    workspaceId: "one",
    reviewIdentity: identity,
    headSha: review().headSha,
    body: "Earlier evidence reading",
  });
  await settle();
}
function setDraftField(
  app: Awaited<ReturnType<typeof launch>>,
  id: string,
  value: string,
) {
  app.element("publication-" + id).value = value;
  app.element("publication-" + id).fire("input");
}
async function prepareDraft() {
  const app = await launch();
  await app.show();
  await openPublication(app);
  assert.deepEqual(app.statusReads, ["one"]);
  assert.equal(app.element("publication-form").hidden, false);
  assert.equal(app.element("publication-review").disabled, true);
  for (const [id, value] of [
    ["repository", draftFields.repository],
    ["base", draftFields.baseBranch],
    ["title", draftFields.title],
  ] as const)
    setDraftField(app, id, value);
  assert.equal(app.publications.length, 0);
  app.element("publication-review").click();
  return app;
}

test("the draft form starts from Git, says it is unchecked and names what is missing", async () => {
  const app = await launch();
  app.knowGit({
    repository: "example/project",
    baseBranch: "main",
    title: "Round invoices",
  });
  await app.show();
  await openPublication(app);
  const message = () => app.element("publication-message").textContent;
  assert.equal(app.element("publication-repository").value, "example/project");
  assert.equal(app.element("publication-base").value, "main");
  assert.equal(app.element("publication-title").value, "Round invoices");
  assert.match(message(), /has not checked them on GitHub/);
  assert.equal(app.element("publication-review").disabled, false);
  assert.equal(app.publicationReviews.length, 0, "nothing starts by itself");

  setDraftField(app, "repository", " ");
  assert.equal(message(), "Still needed: GitHub repository.");
  assert.equal(app.element("publication-review").disabled, true);
  setDraftField(app, "repository", "example/other");
  assert.equal(message(), "");
  app.element("publication-review").click();
  assert.deepEqual(
    JSON.parse(JSON.stringify(app.publicationReviews[0]!.args)),
    [
      "one",
      {
        reviewIdentity: identity,
        repository: "example/other",
        baseBranch: "main",
        title: "Round invoices",
      },
    ],
  );
});

test("the draft form stays usable when Git's settings cannot be read", async () => {
  const app = await launch();
  await app.show();
  await openPublication(app);
  assert.equal(app.element("publication-form").hidden, false);
  assert.equal(
    app.element("publication-message").textContent,
    "Still needed: GitHub repository, base branch, draft title.",
  );
});

test("publication requires separate confirmation of the exact destination, commit history, title and full description; reopening only reads the receipt", async () => {
  const app = await prepareDraft();
  assert.deepEqual(
    JSON.parse(JSON.stringify(app.publicationReviews[0]!.args)),
    ["one", draftFields],
  );
  app.element("publication-confirm").fire("click");
  assert.equal(app.publications.length, 0);
  app.publicationReviews[0]!.resolve(draftPlan);
  await settle();
  for (const expected of [
    draftFields.repository,
    draftFields.baseBranch,
    draftFields.title,
    draftPlan.branch,
    draftPlan.headSha,
    draftPlan.baseSha,
  ])
    assert.ok(app.element("publication-target").textContent.includes(expected));
  assert.match(
    app.element("publication-history").textContent,
    /2 commits.+commit messages, authors and intermediate file contents/,
  );
  assert.equal(app.element("draft-evidence-body").textContent, draftPlan.body);
  assert.equal(app.element("publication-confirm").disabled, false);
  app.element("publication-confirm").click();
  app.element("publication-confirm").fire("click");
  assert.deepEqual(
    JSON.parse(JSON.stringify(app.publications.map((p) => p.args))),
    [["one", draftFields, draftPlan.identity]],
  );
  app.savePublication(published);
  app.publications[0]!.resolve(published);
  await settle();
  assert.ok(
    app.element("publication-message").textContent.includes(published.url),
  );
  app.element("draft-evidence-close").click();
  await openPublication(app);
  assert.equal(app.element("publication-form").hidden, true);
  assert.ok(
    app.element("publication-message").textContent.includes(published.url),
  );
  app.element("draft-evidence-close").click();
  app.element("candidate-close").click();
  app.element("workspace-publication").click();
  await settle();
  assert.ok(
    app.element("publication-receipt").textContent.includes(published.url),
  );
  assert.deepEqual(app.statusReads, ["one", "one", "one"]);
  // The card read the receipt once, when the workspace opened; the
  // publication handed it the service's receipt, and it shows that draft.
  assert.deepEqual(app.cardStatusReads, ["one"]);
  assert.match(
    app.element("card-publication-head").getAttribute("aria-label")!,
    /^Pull request: Draft #/,
  );
  assert.equal(app.publications.length, 1);
});

test("workspace polling during publication preserves the resulting status in the open dialog", async () => {
  const app = await prepareDraft();
  app.publicationReviews[0]!.resolve(draftPlan);
  await settle();
  app.element("publication-confirm").click();
  app.stopWorkspace();
  await app.poll();
  assert.match(app.element("publication-message").textContent, /Publishing/);
  app.publications[0]!.resolve({
    ...published,
    status: "needs_attention",
    phase: "draft",
    url: null,
  });
  await settle();
  await app.poll();
  assert.match(
    app.element("publication-message").textContent,
    /Draft creation needs attention/,
  );
  assert.equal(app.publications.length, 1);
});

test("publication edits and candidate refresh invalidate confirmation and discard late reviews", async () => {
  const app = await prepareDraft();
  setDraftField(app, "title", "Different");
  app.publicationReviews[0]!.resolve(draftPlan);
  await settle();
  assert.equal(app.element("publication-confirm").disabled, true);
  setDraftField(app, "title", draftFields.title);
  app.element("publication-review").click();
  app.publicationReviews[1]!.resolve(draftPlan);
  await settle();
  setDraftField(app, "base", "different");
  assert.equal(app.element("publication-target").hidden, true);
  assert.equal(
    app.element("draft-evidence-body").textContent,
    "Earlier evidence reading",
  );
  app.element("publication-confirm").fire("click");
  setDraftField(app, "base", "main");
  app.element("publication-review").click();
  app.element("candidate-refresh").fire("click");
  app.publicationReviews[2]!.resolve(draftPlan);
  await settle();
  assert.equal(app.element("draft-evidence-dialog").open, false);
  assert.equal(app.element("publication-confirm").disabled, true);
  assert.equal(app.publications.length, 0);
});

test("lost publication reply, workspace change and disconnect do not replay an uncertain push or draft", async () => {
  const app = await prepareDraft();
  app.publicationReviews[0]!.resolve(draftPlan);
  await settle();
  app.element("publication-confirm").click();
  await app.poll(false);
  app.publications[0]!.reject(new Error("Service disconnected"));
  await settle();
  await app.poll(true);
  app.element("candidate-close").click();
  app.stopWorkspace();
  await app.poll();
  app.element("workspace-publication").click();
  await settle();
  assert.match(
    app.element("publication-receipt").textContent,
    /window blocks another request.+reopening the desktop/,
  );
  app.element("publication-status-close").click();
  for (const phase of ["push", "draft"]) {
    app.savePublication({
      ...published,
      status: "needs_attention",
      phase,
      url: null,
    });
    app.element("workspace-publication").click();
    await settle();
    assert.match(
      app.element("publication-receipt").textContent,
      /needs attention/,
    );
    assert.ok(
      app
        .element("publication-receipt")
        .textContent.includes(draftPlan.headSha),
    );
    assert.equal(
      app.element("publication-receipt").textContent.includes(published.url),
      false,
    );
    app.element("publication-status-close").click();
  }
  app.element("workspace-publication").click();
  await app.select("two");
  assert.equal(app.element("publication-status-dialog").open, false);
  assert.equal(app.element("publication-receipt").textContent, "");
  assert.equal(app.publications.length, 1);
});

test("a definite preflight rejection allows fresh manual publication review; a delayed review for a different workspace is discarded", async () => {
  const app = await prepareDraft();
  app.publicationReviews[0]!.resolve(draftPlan);
  await settle();
  app.element("publication-confirm").click();
  app.publications[0]!.reject(
    new Error("Request rejected (422): Destination not available"),
  );
  await settle();
  assert.match(
    app.element("publication-message").textContent,
    /Destination not available/,
  );
  app.element("draft-evidence-close").click();
  await openPublication(app);
  assert.equal(app.element("publication-form").hidden, false);
  setDraftField(app, "repository", draftFields.repository);
  setDraftField(app, "base", draftFields.baseBranch);
  setDraftField(app, "title", draftFields.title);
  app.element("publication-review").click();
  await app.select("two");
  app.publicationReviews[1]!.resolve(draftPlan);
  await settle();
  assert.equal(app.element("draft-evidence-dialog").open, false);
  app.element("publication-confirm").fire("click");
  assert.equal(app.publications.length, 1);
});
