import assert from "node:assert/strict";
import { test } from "node:test";
import type { RunView, Workspace } from "../src/domain.js";
import {
  fakeDocument,
  loadRenderer,
  settle,
  openWorkspace,
} from "./renderer-loader.js";

type Created = [
  string,
  string,
  number,
  string,
  string | undefined,
  import("../src/domain.js").RunOptions?,
];

// The composer sends straight to the service; these tests drive the compiled
// renderer with a fake bridge and record every createRun request.
async function launch(
  options: {
    local?: boolean;
    state?: Workspace["state"];
    firstLaunch?: boolean;
  } = {},
) {
  const local = options.local ?? true;
  let workspace: Workspace = {
    id: "workspace",
    repository: local
      ? "local:/repos/project"
      : "https://github.com/example/demo",
    provider: local ? "local-worktree" : "local-simulation",
    state: options.state ?? "running",
    createdAt: 1,
    ...(local
      ? {
          local: {
            repositoryPath: "/repos/project",
            branch: "argent/abc12345",
            baseSha: "a".repeat(40),
            worktreePath: "/worktrees/abc12345",
          },
        }
      : {}),
  };
  const runs: RunView[] = [];
  const created: Created[] = [];
  let hasWorkspace = !options.firstLaunch;
  let folderPicks = 0;
  let cancelPicker = false;
  let failure: Error | null = null;
  let keys = 0;
  const { element, document } = fakeDocument();
  let timer: (() => void) | undefined;
  loadRenderer({
    Error,
    crypto: { randomUUID: () => `key-${++keys}` },
    window: {
      argent: {
        status: async () => ({ connected: true }),
        listWorkspaces: async () => ({
          items: hasWorkspace ? [{ ...workspace }] : [],
          nextCursor: null,
        }),
        createLocalWorkspace: async (
          _from?: string,
          agent?: Workspace["agent"],
        ) => {
          folderPicks++;
          if (cancelPicker) return null;
          hasWorkspace = true;
          if (agent) workspace = { ...workspace, agent };
          return { ...workspace };
        },
        getWorkspace: async () => ({ ...workspace }),
        listRuns: async () => ({
          items: runs.map((run) => ({ ...run })),
          nextCursor: null,
        }),
        events: async () => ({ events: [], nextCursor: 0 }),
        artifact: async () => {
          throw new Error("No artifact in this test");
        },
        createRun: async (...args: Created) => {
          created.push(args);
          if (failure) throw failure;
          const run: RunView = {
            id: `run-${created.length}`,
            workspaceId: args[0],
            task: args[1],
            status: "queued",
            simulation: !local,
            permissionMode: args[4] === "full" ? "full" : "edits",
            maxRuntimeMs: args[2],
            createdAt: 10 + created.length,
            deadlineAt: null,
            leaseExpiresAt: null,
          };
          runs.unshift(run);
          return { ...run };
        },
      },
      addEventListener: () => {},
    },
    document,
    localStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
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
  await openWorkspace(element);
  const composer = element("composer-input");
  return {
    element,
    composer,
    created,
    runs,
    get folderPicks() {
      return folderPicks;
    },
    cancelPicker(value: boolean) {
      cancelPicker = value;
    },
    failWith(error: Error | null) {
      failure = error;
    },
    setState(state: Workspace["state"]) {
      workspace = { ...workspace, state };
    },
    async type(text: string) {
      composer.value = text;
      composer.fire("input");
    },
    async enter(modifiers: Record<string, boolean> = {}) {
      composer.fire("keydown", { key: "Enter", ...modifiers });
      await settle();
      await settle();
    },
    async poll() {
      const callback = timer;
      timer = undefined;
      callback?.();
      await settle();
      await settle();
    },
  };
}

test("first message keeps the draft on picker cancellation and sends once after choosing a folder", async () => {
  const ui = await launch({ firstLaunch: true });
  const field = ui.element("welcome-input");
  field.value = "Inspect the repository";
  field.fire("input");
  assert.equal(ui.element("welcome-send").disabled, false);
  field.fire("keydown", { key: "Enter", shiftKey: true });
  field.fire("keydown", { key: "Enter", isComposing: true });
  assert.equal(ui.folderPicks, 0);

  ui.cancelPicker(true);
  field.fire("keydown", { key: "Enter" });
  await settle();
  assert.equal(field.value, "Inspect the repository");
  assert.equal(field.focused, true);
  assert.equal(ui.created.length, 0);

  ui.cancelPicker(false);
  ui.element("welcome-form").fire("submit");
  ui.element("welcome-form").fire("submit");
  await settle();
  assert.equal(ui.folderPicks, 2);
  assert.deepEqual(ui.created, [
    ["workspace", "Inspect the repository", 1800000, "key-1", "edits"],
  ]);
});

test("adding a repository explicitly carries the first draft and waits for Send", async () => {
  const ui = await launch({ firstLaunch: true });
  ui.element("welcome-input").value = "Draft for the workspace";
  ui.element("welcome-create").click();
  await settle();
  assert.equal(ui.composer.value, "Draft for the workspace");
  assert.equal(ui.created.length, 0);
});

test("Enter sends straight to the service with edits only and the default limit", async () => {
  const ui = await launch();
  await ui.type("  inspect the change  ");
  await ui.enter({ shiftKey: true });
  assert.equal(ui.created.length, 0, "Shift+Enter keeps writing");
  await ui.enter();
  assert.deepEqual(ui.created, [
    ["workspace", "inspect the change", 1800000, "key-1", "edits"],
  ]);
  assert.equal(ui.composer.value, "");
  assert.equal(ui.element("transcript").children.length, 1);
  assert.match(ui.element("transcript").text, /inspect the change/);
});

test("full access needs one confirmation per workspace and resets after each send", async () => {
  const ui = await launch();
  const toggle = ui.element("permission-toggle");
  assert.equal(toggle.textContent, "Edits only");
  toggle.click();
  assert.equal(ui.element("full-access-confirm").popoverOpen, true);
  assert.equal(ui.element("codex-access-note").hidden, true);
  assert.equal(toggle.textContent, "Edits only", "not granted until allowed");
  ui.element("full-access-allow").click();
  assert.equal(toggle.textContent, "Full access");
  await ui.type("run the tests");
  await ui.enter();
  assert.equal(ui.created[0]![4], "full");
  assert.equal(toggle.textContent, "Edits only");
  // The run is still active, so finish it before the next message.
  ui.runs[0]!.status = "completed";
  await ui.poll();
  ui.element("full-access-confirm").popoverOpen = false;
  toggle.click();
  assert.equal(ui.element("full-access-confirm").popoverOpen, false);
  assert.equal(toggle.textContent, "Full access");
  toggle.click();
  assert.equal(toggle.textContent, "Edits only");
});

test("an unconfirmed message keeps its key and text until a retry is accepted", async () => {
  const ui = await launch();
  ui.failWith(new Error("socket hang up"));
  await ui.type("uncertain work");
  await ui.enter();
  assert.equal(ui.element("pending-bar").hidden, false);
  assert.equal(ui.composer.readOnly, true);
  assert.equal(ui.composer.value, "uncertain work");
  assert.equal(ui.element("permission-toggle").disabled, true);
  ui.composer.value = "edited after the failure";
  ui.failWith(null);
  ui.element("pending-retry").click();
  await settle();
  await settle();
  assert.deepEqual(
    ui.created.map((call) => [call[1], call[3]]),
    [
      ["uncertain work", "key-1"],
      ["uncertain work", "key-1"],
    ],
  );
  assert.equal(ui.element("pending-bar").hidden, true);
  assert.equal(ui.composer.readOnly, false);
});

test("a definite rejection clears the pending key and keeps the text editable", async () => {
  const ui = await launch();
  ui.failWith(new Error("Request rejected (409): Workspace has an active run"));
  await ui.type("rejected work");
  await ui.enter();
  assert.equal(ui.element("pending-bar").hidden, true);
  assert.equal(ui.composer.readOnly, false);
  assert.equal(ui.composer.value, "rejected work");
  assert.equal(
    ui.element("error-text").textContent,
    "Workspace has an active run",
  );
  ui.failWith(null);
  await ui.enter();
  assert.equal(ui.created.at(-1)![3], "key-2", "a new message gets a new key");
});

test("a stopped workspace, a blank message or a working run cannot send", async () => {
  const stopped = await launch({ state: "stopped" });
  assert.equal(stopped.composer.disabled, true);
  assert.equal(stopped.element("composer-start").hidden, false);
  await stopped.type("do work");
  await stopped.enter();
  assert.equal(stopped.created.length, 0);

  const ui = await launch();
  await ui.type("   ");
  await ui.enter();
  assert.equal(ui.created.length, 0);
  await ui.type("first");
  await ui.enter();
  assert.equal(ui.element("composer-submit").hidden, true);
  assert.equal(ui.element("cancel-run").hidden, false);
  assert.equal(ui.composer.disabled, false, "drafting continues while working");
  await ui.type("second");
  await ui.enter();
  assert.equal(ui.created.length, 1);
});

test("demo workspaces send in seconds without a permission mode", async () => {
  const ui = await launch({ local: false });
  assert.equal(ui.element("permission-toggle").hidden, true);
  await ui.type("scripted");
  await ui.enter();
  assert.deepEqual(ui.created, [
    ["workspace", "scripted", 30000, "key-1", undefined],
  ]);
});

test("a local composer says plainly that work runs as you, in either mode", async () => {
  const ui = await launch();
  const note = () => ui.element("composer-agent-note").textContent;
  assert.equal(note(), "Runs as you · not a sandbox");
  ui.element("permission-toggle").click();
  ui.element("full-access-allow").click();
  assert.equal(ui.element("permission-toggle").textContent, "Full access");
  assert.equal(note(), "Runs as you · not a sandbox");

  const demo = await launch({ local: false });
  assert.equal(
    demo.element("composer-agent-note").textContent,
    "Scripted demo. No model, cloud resource or pull request.",
  );
});

test("welcome choices follow a cancelled picker and pin the requested model and effort on retry", async () => {
  const ui = await launch({ firstLaunch: true });
  ui.element("welcome-model").value = "opus";
  ui.element("welcome-model").fire("change");
  ui.element("welcome-effort").value = "xhigh";
  ui.element("welcome-effort").fire("change");
  ui.element("welcome-input").value = "Check the change";
  ui.cancelPicker(true);
  ui.element("welcome-form").fire("submit");
  await settle();
  assert.equal(ui.created.length, 0);
  ui.cancelPicker(false);
  ui.failWith(new Error("Disconnected"));
  ui.element("welcome-form").fire("submit");
  await settle();
  assert.equal(ui.created[0]?.[5]?.model, "opus");
  assert.equal(ui.created[0]?.[5]?.effort, "xhigh");
  assert.equal(ui.element("chat-model").disabled, true);
  ui.failWith(null);
  ui.element("pending-retry").click();
  await settle();
  assert.deepEqual(ui.created[1], ui.created[0]);
});

test("a typed model and effort reach the workspace submission; a demo hides the controls", async () => {
  const ui = await launch();
  ui.element("chat-model").value = "@custom";
  ui.element("chat-model").fire("change");
  ui.element("model-name").value = "--bad";
  ui.element("model-form").fire("submit");
  assert.ok(ui.element("model-error").textContent);
  ui.element("model-name").value = "example.family-v1";
  ui.element("model-form").fire("submit");
  ui.element("chat-effort").value = "low";
  ui.element("chat-effort").fire("change");
  await ui.type("Review");
  await ui.enter();
  assert.equal(ui.created[0]?.[5]?.model, "example.family-v1");
  assert.equal(ui.created[0]?.[5]?.effort, "low");
  const demo = await launch({ local: false });
  assert.equal(demo.element("chat-choices").hidden, true);
});

test("switching to Codex drops the Claude model and effort before the first send", async () => {
  const ui = await launch({ firstLaunch: true });
  for (const [id, value] of [
    ["welcome-model", "opus"],
    ["welcome-effort", "high"],
    ["welcome-agent", "codex"],
  ] as const) {
    ui.element(id).value = value;
    ui.element(id).fire("change");
  }
  assert.equal(ui.element("welcome-model").value, "");
  assert.equal(ui.element("welcome-effort-chip").hidden, true);
  assert.match(ui.element("welcome-suggestions").text, /GPT-/);
  assert.doesNotMatch(ui.element("welcome-suggestions").text, /Opus/);
  ui.element("welcome-model").value = "gpt-6.2-sol";
  ui.element("welcome-model").fire("change");
  ui.element("welcome-input").value = "Check the change";
  ui.element("welcome-form").fire("submit");
  await settle();
  assert.equal(ui.created[0]?.[5]?.model, "gpt-6.2-sol");
  assert.equal(ui.created[0]?.[5]?.effort, undefined);
  assert.equal(ui.element("chat-effort-chip").hidden, true);
  assert.equal(ui.element("chat-model").value, "gpt-6.2-sol");
  assert.match(ui.element("composer-input").placeholder, /Codex/);
  assert.match(ui.element("details-agent").text, /Codex/);
  assert.equal(ui.element("codex-access-note").hidden, false);
});
