import assert from "node:assert/strict";
import { test } from "node:test";
import type { RunEvent, RunView, Workspace } from "../src/domain.js";
import {
  fakeDocument,
  loadRenderer,
  settle,
  type FakeElement,
  openWorkspace,
} from "./renderer-loader.js";

async function launch(
  status: RunView["status"] = "running",
  simulation = false,
) {
  const { element, document } = fakeDocument();
  const workspace: Workspace = {
    id: "workspace",
    provider: "local-worktree",
    repository: "/repo",
    state: "running",
    createdAt: 1,
    local: {
      repositoryPath: "/repo",
      worktreePath: "/worktrees/workspace",
      branch: "argent/fixture",
      baseSha: "a".repeat(40),
    },
  };
  const run: RunView = {
    id: "run",
    workspaceId: workspace.id,
    task: "Task",
    status,
    simulation,
    permissionMode: "edits",
    maxRuntimeMs: 30000,
    createdAt: 1,
    deadlineAt: null,
    leaseExpiresAt: null,
  };
  const history: RunEvent[] = [];
  let timer: (() => void) | undefined;
  const decisions: unknown[][] = [];
  let createCalls = 0;
  let resolveCalls = 0;
  let pendingCreation: Promise<Workspace | null> | undefined;
  let pendingRefresh: Promise<void> | undefined;
  loadRenderer({
    Error,
    window: {
      argent: {
        status: async () => ({ connected: true }),
        listWorkspaces: async () => ({
          items: [{ ...workspace }],
          nextCursor: null,
        }),
        listRuns: async () => {
          await pendingRefresh;
          return { items: [{ ...run }], nextCursor: null };
        },
        events: async (_id: string, after: number) => {
          const events = history
            .filter((event) => event.cursor > after)
            .slice(0, 100);
          return { events, nextCursor: events.at(-1)?.cursor ?? after };
        },
        createLocalWorkspace: async () => {
          createCalls++;
          return pendingCreation ?? null;
        },
        answerPermission: async (
          id: string,
          requestId: string,
          decision: string,
        ) => {
          decisions.push([id, requestId, decision]);
          delete run.permissionRequest;
          if (decision === "full") run.permissionMode = "full";
          return { ...run };
        },
        reconcileAgent: async (id: string) => {
          assert.equal(id, run.id);
          run.status = "failed";
          history.push({
            cursor: 1,
            runId: id,
            type: "run.failed",
            data: { reason: "Group confirmed absent" },
            createdAt: 2,
          });
          return { ...run };
        },
        resolveRun: async () => {
          resolveCalls++;
          return run;
        },
      },
      addEventListener() {},
    },
    document,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    setTimeout: (callback: () => void) => {
      timer = callback;
      return 1;
    },
    clearTimeout: () => {
      timer = undefined;
    },
  });
  await settle();
  await openWorkspace(element);
  return {
    element,
    run,
    history,
    decisions,
    get createCalls() {
      return createCalls;
    },
    get resolveCalls() {
      return resolveCalls;
    },
    holdCreation() {
      return new Promise<(workspace: Workspace | null) => void>((resolve) => {
        pendingCreation = new Promise((release) => resolve(release));
      });
    },
    holdRefresh() {
      return new Promise<() => void>((resolve) => {
        pendingRefresh = new Promise((release) => resolve(release));
      });
    },
    append(count: number) {
      for (let i = 0; i < count; i++) {
        const cursor = history.length + 1;
        history.push({
          cursor,
          runId: run.id,
          type: "agent.log",
          data: { kind: "text", message: `Message ${cursor}` },
          createdAt: cursor,
        });
      }
    },
    async poll() {
      assert.ok(timer);
      const callback = timer;
      timer = undefined;
      callback();
      await settle();
    },
  };
}

function descendants(element: FakeElement): FakeElement[] {
  return element.children.flatMap((child) => [child, ...descendants(child)]);
}
function messages(root: FakeElement): string[] {
  return descendants(root)
    .map((item) => item.textContent)
    .filter((text) => /^Message \d+$/.test(text));
}
function control(root: FakeElement, action: string): FakeElement {
  const button = root.find((item) => item.dataset.action === action);
  assert.ok(button, `${action} control must exist`);
  return button;
}

test("long turn history keeps first and last pages reachable while polling", async () => {
  const app = await launch();
  app.append(1200);
  for (let i = 0; i < 3; i++) await app.poll();
  const transcript = app.element("transcript");
  assert.equal(messages(transcript).length, 500);
  assert.equal(messages(transcript)[0], "Message 701");
  assert.equal(messages(transcript).at(-1), "Message 1200");
  control(transcript, "earlier-events").click();
  assert.equal(control(transcript, "earlier-events").focused, true);
  control(transcript, "earlier-events").click();
  assert.equal(
    control(transcript, "later-events").focused,
    true,
    "at the first page focus moves to the enabled later control",
  );
  assert.equal(messages(transcript)[0], "Message 1");
  assert.equal(messages(transcript).at(-1), "Message 500");
  const pinned = transcript.find((node) => node.textContent === "Message 1");
  app.append(100);
  await app.poll();
  assert.equal(
    transcript.find((node) => node.textContent === "Message 1"),
    pinned,
  );
  assert.match(transcript.text, /Events 1–500 of 1300/);
  assert.equal(
    messages(transcript)[0],
    "Message 1",
    "polling preserves the older page",
  );
  assert.equal(messages(transcript).at(-1), "Message 500");
  control(transcript, "later-events").click();
  control(transcript, "later-events").click();
  assert.equal(
    control(transcript, "earlier-events").focused,
    true,
    "at the latest page focus moves to the enabled earlier control",
  );
  assert.equal(messages(transcript).at(-1), "Message 1300");
  const retained = transcript.find(
    (node) => node.textContent === "Message 1300",
  );
  app.append(1);
  await app.poll();
  assert.equal(
    transcript.find((node) => node.textContent === "Message 1300"),
    retained,
  );
  assert.match(transcript.text, /Events 802–1301 of 1301/);
  assert.equal(
    messages(transcript).at(-1),
    "Message 1301",
    "latest page follows incoming events",
  );
  assert.equal(messages(transcript).length, 500);
  app.run.status = "failed";
  await app.poll();
  assert.equal(
    messages(transcript).length,
    500,
    "settled agent prose is paginated too",
  );
  control(transcript, "earlier-events").click();
  control(transcript, "earlier-events").click();
  assert.equal(messages(transcript)[0], "Message 1");
});

test("an opened workspace fades in as a whole and a refresh replays no entrance", async () => {
  const app = await launch();
  const transcript = app.element("transcript");
  // Turns read when the workspace opens are not new: the column fades in once.
  assert.match(
    app.element("conversation-column").className,
    /\bconversation-arrive\b/,
  );
  assert.doesNotMatch(
    transcript.firstElementChild!.className,
    /\bturn-enter\b/,
  );
  app.append(1);
  await app.poll();
  assert.deepEqual(messages(transcript), ["Message 1"]);
  assert.doesNotMatch(
    transcript.firstElementChild!.className,
    /\bturn-enter\b/,
  );
});

test("a working turn extends its steps in place and animates only new rows", async () => {
  const app = await launch();
  const transcript = app.element("transcript");
  const turn = transcript.firstElementChild!;
  const live = () =>
    transcript.find((item) => /\bsteps live\b/.test(item.className))!;
  assert.match(live().text, /Waiting for the local worker|Starting/);
  app.append(1);
  await app.poll();
  const list = live();
  const first = list.firstElementChild!;
  assert.deepEqual(messages(list), ["Message 1"]);
  app.append(2);
  await app.poll();
  assert.equal(transcript.firstElementChild, turn, "the turn is not rebuilt");
  assert.equal(live(), list, "the step list is not rebuilt");
  assert.equal(list.firstElementChild, first, "earlier rows stay in place");
  assert.deepEqual(messages(list), ["Message 1", "Message 2", "Message 3"]);
  assert.deepEqual(
    list.children.map((row) => /\bstep-enter\b/.test(row.className)),
    [true, true, true],
    "each row animated once, when it arrived",
  );
  app.run.status = "completed";
  await app.poll();
  assert.notEqual(
    transcript.firstElementChild,
    turn,
    "a settled turn is rebuilt into its final form",
  );
});

test("real interrupted turns explain reconciliation without an abandon action", async () => {
  const app = await launch("needs_attention");
  const transcript = app.element("transcript");
  assert.equal(
    transcript.find((item) => item.attributes.get("data-action") === "resolve"),
    undefined,
  );
  assert.match(transcript.text, /processes that left the group/i);
  assert.equal(app.element("composer-submit").disabled, true);
  app.element("resolve-form").fire("submit");
  await settle();
  assert.equal(app.resolveCalls, 0);
  const check = transcript.find(
    (item) => item.attributes.get("data-action") === "reconcile-agent",
  );
  assert.ok(check);
  check.click();
  await settle();
  await app.poll();
  assert.match(transcript.text, /Group confirmed absent/);
  assert.equal(app.run.status, "failed");
});

test("stale review actions cannot open or submit resolution for a real run", async () => {
  const app = await launch("needs_attention", true);
  const button = app
    .element("transcript")
    .find((item) => item.attributes.get("data-action") === "resolve");
  assert.ok(button);
  button.click();
  assert.equal(
    app.element("resolve-dialog").open,
    true,
    "simulated recovery remains available",
  );
  app.element("resolve-dialog").close();
  app.run.simulation = false;
  await app.poll();
  button.fire("click");
  assert.equal(app.element("resolve-dialog").open, false);
  app.element("resolve-form").fire("submit");
  await settle();
  assert.equal(app.resolveCalls, 0);
});

test("polling and synthetic duplicate clicks cannot unlock pending repository creation", async () => {
  const app = await launch();
  const release = await app.holdCreation();
  app.element("new-workspace").click();
  assert.equal(app.createCalls, 0, "the agent is chosen first");
  app.element("agent-form").fire("submit");
  assert.equal(app.createCalls, 1);
  const refresh = await app.holdRefresh();
  await app.poll();
  assert.equal(app.element("new-workspace").disabled, true);
  app.element("new-workspace").fire("click");
  app.element("welcome-create").fire("click");
  assert.equal(app.createCalls, 1);
  refresh();
  await settle();
  assert.equal(app.element("new-workspace").disabled, true);
  app.element("new-workspace").fire("click");
  assert.equal(app.createCalls, 1);
  release(null);
  await settle();
  assert.equal(app.element("new-workspace").disabled, false);
});

test("failed provider output stays literal text beside a clear failure summary", async () => {
  const app = await launch();
  const explanation =
    "Usage limit reached. Try again after the limit resets. <img src=x onerror=alert(1)>";
  app.append(1);
  app.history.push(
    {
      cursor: 2,
      runId: app.run.id,
      type: "agent.log",
      data: { kind: "tool_error", message: explanation },
      createdAt: 2,
    },
    {
      cursor: 3,
      runId: app.run.id,
      type: "run.failed",
      data: { reason: "Claude Code failed (exit 1)." },
      createdAt: 3,
    },
  );
  app.run.status = "failed";
  await app.poll();
  const transcript = app.element("transcript");
  const detail = transcript.find((item) => item.textContent === explanation);
  assert.ok(detail, "provider explanation is retained as textContent");
  assert.equal(detail.children.length, 0);
  assert.match(transcript.text, /Message 1/);
  assert.match(transcript.text, /Failed\. Claude Code failed \(exit 1\)\./);
  assert.doesNotMatch(transcript.text, /exit 1, success|Argent recorded/);
  assert.ok(
    transcript.find((item) => item.className === "status status-failed"),
  );
  const beforePoll = transcript.text;
  await app.poll();
  assert.equal(app.element("transcript").text, beforePoll);
});

test("a finished turn shows the agent's reply as Markdown built from text", async () => {
  const app = await launch();
  app.history.push({
    cursor: 1,
    runId: app.run.id,
    type: "agent.log",
    data: {
      kind: "text",
      message: "Done:\n\n- **Added** `notes.txt`\n- <b>kept</b> literal",
    },
    createdAt: 1,
  });
  await app.poll();
  app.run.status = "completed";
  await app.poll();
  const says = app
    .element("transcript")
    .find((e) => e.className === "says-text");
  assert.ok(says, "the reply is rendered");
  const list = says.find((e) => e.className === "md-list");
  assert.ok(list);
  assert.equal(list.tagName, "UL");
  assert.ok(
    says.find((e) => e.tagName === "STRONG" && e.text.includes("Added")),
  );
  assert.ok(
    says.find((e) => e.tagName === "CODE" && e.textContent === "notes.txt"),
  );
  assert.ok(says.text.includes("<b>kept</b> literal"));
});

test("a reply Argent cut says so in Argent's voice, and a whole one does not", async () => {
  const app = await launch();
  const reply = (cursor: number, data: object) =>
    app.history.push({
      cursor,
      runId: app.run.id,
      type: "agent.log",
      data: { kind: "text", ...data },
      createdAt: cursor,
    });
  reply(1, { message: "```\ncode that never closes…", cut: true });
  reply(2, { message: "The agent wrote an ellipsis itself…" });
  await app.poll();
  app.run.status = "completed";
  await app.poll();
  const says = app.element("transcript").find((e) => e.className === "says");
  assert.deepEqual(
    says?.children.map((child) => child.className),
    ["says-label", "says-text", "says-cut", "says-text"],
  );
  assert.equal(
    says.children[2]!.textContent,
    "This reply was longer. Argent recorded its first 26 characters. Ask the agent for the rest.",
  );
});

test("a busy local turn keeps the latest comment, typed requests and errors apart from evidence", async () => {
  const app = await launch();
  const push = (kind: string, message: string, request?: string) => {
    const cursor = app.history.length + 1;
    app.history.push({
      runId: "run",
      cursor,
      type: "agent.log",
      createdAt: cursor,
      data: { kind, message, request },
    });
  };
  push("text", "Inspecting the configuration");
  for (let i = 0; i < 60; i++) push("tool", "echo tests passed", "command");
  push("tool_error", "Denied", "command");
  push("text", "Checking the output <img src=x>");
  push("tool", "echo tests passed", "read");
  await app.poll();
  const transcript = app.element("transcript");
  const find = (cls: string) => transcript.find((n) => n.className === cls)!;
  assert.equal(find("steps-disclosure").open, false);
  assert.equal(
    find("live-activity").textContent,
    "Read requested · 61 tool calls",
  );
  assert.equal(find("live-errors").textContent, "1 tool error");
  assert.equal(
    find("live-quote").textContent,
    "“Checking the output <img src=x>”",
  );
  assert.equal(
    transcript.find((n) => n.tagName === "IMG"),
    undefined,
  );
  const log = find("steps-disclosure");
  log.open = true;
  push("text", "Final reply");
  app.run.status = "completed";
  await app.poll();
  assert.match(find("says").text, /Final reply/);
  assert.doesNotMatch(find("says").text, /Inspecting/);
  assert.match(find("steps-disclosure").text, /Inspecting/);
  assert.doesNotMatch(find("status-text").text, /tests passed/);
});

test("only a live request can ask for Full access and a stale button cannot answer its replacement", async () => {
  const app = await launch();
  app.run.agent = "claude-code";
  app.history.push({
    cursor: 1,
    runId: app.run.id,
    type: "agent.log",
    data: {
      kind: "text",
      message: 'Permission denied. {"type":"control_request"}',
    },
    createdAt: 2,
  });
  await app.poll();
  const panel = app.element("command-request");
  assert.ok(panel.hidden);
  app.run.permissionRequest = {
    id: "first",
    command: "npm run desktop\n<img src=x>\u202e",
  };
  await app.poll();
  assert.equal(panel.hidden, false);
  assert.equal(
    app.element("requested-command").textContent,
    "npm run desktop\n<img src=x>\\u202e",
  );
  const actions = app.element("request-actions");
  const old = actions.children[1]!;
  assert.match(old.textContent, /full access for this message/i);
  app.run.permissionRequest = { id: "next", command: "another command" };
  await app.poll();
  old.click();
  assert.deepEqual(app.decisions, []);
  actions.children[1]!.click();
  await settle();
  assert.deepEqual(app.decisions, [["run", "next", "full"]]);
  assert.ok(panel.hidden);
  assert.equal(app.element("permission-mode").textContent, "Edits only");
  assert.ok(app.element("transcript").text.includes("Full access"));
});
