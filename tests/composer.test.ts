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
    catalog?: import("../src/desktop/model-catalog.js").ModelCatalog;
    /** Messages sent before this launch, as after a restart. */
    history?: RunView[];
    /** Hold the workspace's messages until releaseRuns(). */
    holdRuns?: boolean;
    /** Hold every message's events until releaseEvents(). */
    holdEvents?: boolean;
    /** Every read of the workspace's messages fails. */
    failRuns?: boolean;
    /** An unconfirmed submission saved before the restart. */
    pending?: Record<string, unknown>;
    /** What earlier launches saved in this window's storage. */
    storage?: Map<string, string>;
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
  const runs: RunView[] = [...(options.history ?? [])];
  const created: Created[] = [];
  let held = options.holdRuns ?? false;
  let release: (() => void) | undefined;
  let eventsHeld = options.holdEvents ?? false;
  let releaseEvents: (() => void) | undefined;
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
        modelCatalog: options.catalog ? async () => options.catalog : undefined,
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
        listRuns: async () => {
          if (held) await new Promise<void>((resolve) => (release = resolve));
          if (options.failRuns)
            throw new Error("Request failed (500): Messages unavailable");
          return { items: runs.map((run) => ({ ...run })), nextCursor: null };
        },
        events: async () => {
          if (eventsHeld)
            await new Promise<void>((resolve) => (releaseEvents = resolve));
          return { events: [], nextCursor: 0 };
        },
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
            ...args[5],
          };
          runs.unshift(run);
          return { ...run };
        },
      },
      addEventListener: () => {},
    },
    document,
    localStorage: {
      getItem: (key: string) =>
        key === "argent.pending" && options.pending
          ? JSON.stringify(options.pending)
          : (options.storage?.get(key) ?? null),
      setItem: (key: string, value: string) => options.storage?.set(key, value),
      removeItem: (key: string) => options.storage?.delete(key),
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
    choose(id: string, value: string) {
      const radio = element(id + "-options").find(
        (e) => e.getAttribute("value") === value,
      );
      assert.ok(radio, id + " option " + value);
      radio.checked = true;
      radio.fire("change");
    },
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
    async releaseRuns() {
      held = false;
      release?.();
      for (let i = 0; i < 4; i++) await settle();
    },
    async releaseEvents() {
      eventsHeld = false;
      releaseEvents?.();
      for (let i = 0; i < 4; i++) await settle();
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

test("unsent text survives a restart, in the workspace and on the welcome screen", async () => {
  const storage = new Map<string, string>();
  const first = await launch({ firstLaunch: true, storage });
  first.element("welcome-input").value = "Plan the invoices";
  first.element("welcome-input").fire("input");
  // The next launch has a workspace now, and the welcome text is still there.
  const second = await launch({ storage });
  assert.equal(second.element("welcome-input").value, "Plan the invoices");
  await second.type("Also handle credit notes");
  const third = await launch({ storage });
  assert.equal(third.composer.value, "Also handle credit notes");
  assert.equal(third.created.length, 0);
  // A rejected message comes back as a draft; a sent one leaves none.
  third.failWith(
    new Error("Request rejected (409): Claude Code is signed out"),
  );
  await third.enter();
  assert.equal(
    (await launch({ storage })).composer.value,
    "Also handle credit notes",
  );
  third.failWith(null);
  await third.enter();
  assert.equal(third.created.length, 2);
  assert.equal((await launch({ storage })).composer.value, "");
});

test("damaged saved drafts do not prevent launch", async () => {
  for (const saved of ["{", "[1, [2, 3]]", '{"workspace":"x"}']) {
    const ui = await launch({ storage: new Map([["argent.drafts", saved]]) });
    assert.equal(ui.composer.disabled, false);
    assert.equal(ui.composer.value, "");
  }
});

test("a message over the limit is kept whole, says by how much and is never sent", async () => {
  const ui = await launch();
  const field = ui.element("composer-input");
  const long = "x".repeat(20003);
  field.value = long;
  field.fire("input");
  assert.equal(ui.element("composer-submit").disabled, true);
  assert.match(
    ui.element("composer-status").textContent,
    /^3 characters over the limit of 20,000\. Nothing was cut\./,
  );
  field.fire("keydown", { key: "Enter" });
  await settle();
  assert.equal(ui.created.length, 0);
  assert.equal(field.value, long);
  field.value = long.slice(3);
  field.fire("input");
  assert.equal(ui.element("composer-status").textContent, "");
  ui.element("composer-form").fire("submit");
  await settle();
  assert.equal(ui.created[0]![1].length, 20000);

  const first = await launch({ firstLaunch: true });
  const welcome = first.element("welcome-input");
  welcome.value = long;
  welcome.fire("input");
  assert.equal(first.element("welcome-send").disabled, true);
  assert.equal(first.element("welcome-limit").hidden, false);
  welcome.fire("keydown", { key: "Enter" });
  await settle();
  assert.equal(first.folderPicks, 0);

  // A scripted demo keeps its smaller limit.
  const demo = await launch({ local: false });
  demo.element("composer-input").value = "x".repeat(4001);
  demo.element("composer-input").fire("input");
  assert.match(
    demo.element("composer-status").textContent,
    /over the limit of 4,000/,
  );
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

test("full access needs an explicit choice and resets after each send", async () => {
  const ui = await launch();
  const toggle = ui.element("permission-toggle");
  assert.equal(ui.element("permission-mode").textContent, "Edits only");
  toggle.click();
  assert.equal(ui.element("full-access-confirm").popoverOpen, true);
  assert.equal(ui.element("codex-access-note").hidden, true);
  assert.equal(
    ui.element("permission-mode").textContent,
    "Edits only",
    "not granted until allowed",
  );
  ui.element("full-access-allow").click();
  assert.equal(ui.element("permission-mode").textContent, "Full access · once");
  await ui.type("run the tests");
  await ui.enter();
  assert.equal(ui.created[0]![4], "full");
  assert.equal(ui.element("permission-mode").textContent, "Edits only");
  // The run is still active, so finish it before the next message.
  ui.runs[0]!.status = "completed";
  await ui.poll();
  toggle.click();
  assert.equal(ui.element("full-access-confirm").popoverOpen, true);
  assert.equal(ui.element("permission-mode").textContent, "Edits only");
  ui.element("full-access-allow").click();
  assert.equal(ui.element("permission-mode").textContent, "Full access · once");
  toggle.click();
  ui.element("full-access-keep").click();
  assert.equal(ui.element("permission-mode").textContent, "Edits only");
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
  assert.equal(ui.element("permission-mode").textContent, "Full access · once");
  assert.equal(note(), "Runs as you · not a sandbox");

  const demo = await launch({ local: false });
  assert.equal(
    demo.element("composer-agent-note").textContent,
    "Scripted demo. No model, cloud resource or pull request.",
  );
});

test("welcome choices follow a cancelled picker and pin the requested model and effort on retry", async () => {
  const ui = await launch({ firstLaunch: true });
  ui.choose("model", "opus");
  ui.choose("effort", "xhigh");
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

test("a model and effort reach the workspace submission and a demo hides the controls", async () => {
  const ui = await launch();
  assert.equal(
    ui
      .element("model-options")
      .find((e) => e.getAttribute("value") === "@custom"),
    undefined,
  );
  ui.choose("model", "sonnet");
  ui.choose("effort", "low");
  await ui.type("Review");
  await ui.enter();
  assert.equal(ui.created[0]?.[5]?.model, "sonnet");
  assert.equal(ui.created[0]?.[5]?.effort, "low");
  const demo = await launch({ local: false });
  assert.equal(demo.element("chat-choices").hidden, true);
});

test("switching agents clears both overrides and keeps Codex effort on the first send", async () => {
  const ui = await launch({ firstLaunch: true });
  ui.choose("model", "opus");
  ui.choose("effort", "high");
  ui.choose("agent", "codex");
  assert.equal(ui.element("welcome-model").value, "");
  assert.equal(ui.element("welcome-detail").text, "Default");
  assert.match(ui.element("model-options").text, /GPT-6.3 Astra/);
  assert.doesNotMatch(ui.element("model-options").text, /Opus/);
  ui.choose("model", "gpt-6.2-sol");
  ui.choose("effort", "medium");
  ui.element("welcome-input").value = "Check the change";
  ui.element("welcome-form").fire("submit");
  await settle();
  assert.equal(ui.created[0]?.[5]?.model, "gpt-6.2-sol");
  assert.equal(ui.created[0]?.[5]?.effort, "medium");
  assert.equal(ui.element("agent-options").hidden, true);
  assert.equal(ui.element("chat-model").value, "gpt-6.2-sol");
  assert.equal(ui.element("chat-detail").text, "Medium");
  assert.match(ui.element("composer-input").placeholder, /Codex/);
  assert.match(ui.element("details-agent").text, /Codex/);
  assert.equal(ui.element("codex-access-note").hidden, false);
  assert.match(ui.element("workspace-list").text, /Codex/);
  const search = ui.element("workspace-search");
  ui.element("search-nav").click();
  search.value = "claude";
  search.fire("input");
  assert.equal(ui.element("workspace-search-results").children.length, 0);
  search.value = "codex";
  search.fire("input");
  assert.equal(ui.element("workspace-search-results").children.length, 1);
  assert.match(ui.element("workspace-search-results").text, /Codex/);
});

test("model changes remove unsupported effort and Auto omits both overrides on Default", async () => {
  const ui = await launch({
    catalog: {
      "claude-code": {
        models: [
          {
            id: "claude-opus-5-5",
            label: "Opus 5.5",
            efforts: ["low", "high"],
          },
          { id: "claude-haiku-5-5", label: "Haiku 5.5", efforts: ["low"] },
        ],
      },
      codex: { models: [] },
    },
  });
  ui.choose("model", "claude-opus-5-5");
  ui.choose("effort", "high");
  ui.choose("model", "claude-haiku-5-5");
  assert.equal(ui.element("chat-detail").text, "");
  assert.doesNotMatch(ui.element("effort-options").text, /High/);
  ui.choose("effort", "low");
  ui.choose("model", "");
  assert.equal(ui.element("chat-detail").text, "Low");
  ui.choose("effort", "");
  await ui.type("Use defaults");
  await ui.enter();
  assert.equal(ui.created[0]?.[5], undefined);
});

test("a refreshed catalog cannot leave a hidden effort on a draft or rewrite a retry", async () => {
  for (const retry of [false, true]) {
    const model: import("../src/desktop/model-catalog.js").ModelChoice = {
      id: "claude-opus-5-5",
      label: "Opus 5.5",
      efforts: ["high"],
    };
    const ui = await launch({
      catalog: { "claude-code": { models: [model] }, codex: { models: [] } },
    });
    ui.choose("model", model.id);
    ui.choose("effort", "high");
    await ui.type("Review");
    if (retry) {
      ui.failWith(new Error("Disconnected"));
      await ui.enter();
      ui.failWith(null);
    }
    model.efforts = [];
    await ui.poll();
    assert.equal(ui.element("chat-detail").text, retry ? "High" : "");
    if (retry) {
      ui.element("pending-retry").click();
      await settle();
      assert.deepEqual(ui.created[1], ui.created[0]);
      assert.equal(ui.created[1]?.[5]?.effort, "high");
    } else {
      await ui.enter();
      assert.equal(ui.created[0]?.[5]?.model, model.id);
      assert.equal(ui.created[0]?.[5]?.effort, undefined);
    }
  }
});

const earlier = (options: import("../src/domain.js").RunOptions): RunView => ({
  id: "run-earlier",
  workspaceId: "workspace",
  task: "Earlier work",
  status: "completed",
  simulation: false,
  permissionMode: "edits",
  maxRuntimeMs: 1800000,
  createdAt: 5,
  deadlineAt: null,
  leaseExpiresAt: null,
  ...options,
});

test("after a restart the composer waits for the history, then keeps the latest model", async () => {
  const ui = await launch({
    history: [earlier({ model: "opus", effort: "high" })],
    holdRuns: true,
  });
  await ui.type("Continue");
  await ui.enter();
  assert.equal(ui.created.length, 0, "no send before the model is known");
  assert.equal(ui.composer.disabled, false, "drafting continues");
  await ui.releaseRuns();
  assert.equal(ui.element("chat-model").value, "opus");
  await ui.enter();
  assert.equal(ui.created[0]?.[5]?.model, "opus");
  assert.equal(ui.created[0]?.[5]?.effort, "high");
});

test("Default chosen before the history loads stays Default", async () => {
  const ui = await launch({
    history: [earlier({ model: "opus", effort: "high" })],
    holdRuns: true,
  });
  ui.choose("model", "");
  await ui.releaseRuns();
  assert.equal(ui.element("chat-model").value, "");
  await ui.type("Use defaults");
  await ui.enter();
  assert.equal(ui.created.length, 1);
  assert.equal(ui.created[0]?.[5], undefined);
});

test("an unconfirmed Default message keeps Default after a restart and its retry", async () => {
  const ui = await launch({
    history: [earlier({ model: "sonnet" })],
    pending: {
      workspaceId: "workspace",
      task: "Uncertain work",
      maxRuntimeMs: 1800000,
      key: "key-before",
      permissionMode: "edits",
    },
  });
  assert.equal(ui.element("pending-bar").hidden, false);
  assert.equal(ui.element("chat-model").value, "");
  ui.element("pending-retry").click();
  await settle();
  await settle();
  assert.equal(ui.created[0]?.[3], "key-before");
  assert.equal(ui.created[0]?.[5], undefined);
  ui.runs[0]!.status = "completed";
  await ui.poll();
  await ui.type("Next");
  await ui.enter();
  assert.equal(ui.created.length, 2);
  assert.equal(ui.created[1]?.[5], undefined);
});

test("the restored model shows as soon as Send can use it, before long reads finish", async () => {
  const ui = await launch({
    history: [earlier({ model: "opus", effort: "high" })],
    holdRuns: true,
    holdEvents: true,
  });
  assert.equal(
    ui.element("composer-status").textContent,
    "Loading this workspace's messages",
  );
  await ui.type("Continue");
  assert.equal(ui.element("composer-submit").disabled, true);
  await ui.releaseRuns();
  assert.equal(ui.element("chat-model").value, "opus", "events still held");
  assert.equal(ui.element("composer-status").textContent, "");
  await ui.type("Continue now");
  assert.equal(ui.element("composer-submit").disabled, false);
  await ui.enter();
  assert.equal(ui.created[0]?.[5]?.model, "opus");
  await ui.releaseEvents();
});

test("when the history cannot load, Send uses the model shown and says so", async () => {
  const ui = await launch({
    history: [earlier({ model: "opus" })],
    failRuns: true,
  });
  await settle();
  assert.equal(
    ui.element("composer-status").textContent,
    "Messages did not load. Check the model before sending.",
  );
  assert.equal(ui.element("chat-model").value, "");
  await ui.type("Work anyway");
  await ui.enter();
  assert.equal(ui.created.length, 1);
  assert.equal(ui.created[0]?.[5], undefined, "Default, as shown");
});

test("a rejected unconfirmed message returns with its own model", async () => {
  const ui = await launch({
    history: [earlier({ model: "sonnet" })],
    pending: {
      workspaceId: "workspace",
      task: "Uncertain work",
      maxRuntimeMs: 1800000,
      key: "key-before",
      permissionMode: "edits",
      options: { model: "opus", effort: "high" },
    },
  });
  ui.failWith(new Error("Request rejected (409): Workspace has an active run"));
  ui.element("pending-retry").click();
  await settle();
  await settle();
  assert.equal(ui.composer.value, "Uncertain work");
  assert.equal(ui.element("chat-model").value, "opus");
  ui.failWith(null);
  await ui.enter();
  assert.equal(ui.created.length, 2);
  assert.equal(ui.created[1]?.[5]?.model, "opus");
  assert.equal(ui.created[1]?.[5]?.effort, "high");
});

test("Codex explains file access before sending and switching agents removes the hint", async () => {
  const ui = await launch({ firstLaunch: true });
  const note = ui.element("welcome-codex-note");
  assert.equal(note.hidden, true);
  ui.choose("agent", "codex");
  assert.equal(note.hidden, false);
  ui.choose("agent", "claude-code");
  assert.equal(note.hidden, true);
  ui.choose("agent", "codex");
  ui.element("welcome-input").value = "Read the tests";
  ui.element("welcome-create").click();
  await settle();
  assert.equal(ui.composer.value, "Read the tests");
  assert.equal(ui.created.length, 0);
  assert.match(ui.element("edits-description").text, /cannot read files/);
  assert.equal(ui.element("permission-mode").text, "Edits only");
});

test("Full access stays on an uncertain retry but ends when that message is rejected", async () => {
  const ui = await launch();
  ui.element("permission-toggle").click();
  ui.element("full-access-allow").click();
  ui.failWith(new Error("lost reply"));
  await ui.type("run tests");
  await ui.enter();
  assert.equal(ui.element("permission-mode").text, "Full access · once");
  ui.failWith(new Error("Request rejected (409): Workspace has an active run"));
  ui.element("pending-retry").click();
  await settle();
  await settle();
  assert.equal(ui.created[1]![3], ui.created[0]![3]);
  assert.equal(ui.created[1]![4], "full");
  assert.equal(ui.composer.value, "run tests");
  assert.equal(ui.element("permission-mode").text, "Edits only");
  ui.failWith(null);
  await ui.type("explain the test");
  await ui.enter();
  assert.equal(ui.created[2]![4], "edits");
});
