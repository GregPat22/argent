import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  readConnection,
  isServiceAlive,
} from "../src/desktop/service-client.js";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { LocalWorkspace, ScriptedAgent } from "../src/adapters.js";
import { DesktopClient } from "../src/desktop/bridge.js";
import type { Workspace, RunView, Page } from "../src/domain.js";
import { CodexAgent } from "../src/codex.js";
import {
  createLocalWorkspace,
  LocalWorktreeWorkspace,
} from "../src/local-worktree.js";
import { Store } from "../src/store.js";
import { Worker } from "../src/worker.js";
import { git } from "./local-check-fixture.js";

const thread = "11111111-2222-4333-8444-555555555555";

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "argent-codex-")));
  const executable = join(root, "fake.cjs");
  const database = join(root, "store.sqlite");
  const repo = join(root, "repo"),
    worktrees = join(root, "worktrees");
  const scenario = join(root, "scenario");
  const record = join(root, "record");
  const mode = (value: string) => writeFileSync(scenario, value);
  mode("ok");
  writeFileSync(
    executable,
    `#!${process.execPath}
const fs=require("node:fs");
const mode=fs.readFileSync(${JSON.stringify(scenario)},"utf8");
const args=process.argv.slice(2);
if(args[0]==="--version"){
 if(process.cwd()!=="/") process.exit(2);
 console.log(mode==="old"?"codex-cli 0.1.0":mode==="new"?"codex-cli 0.179.1":mode==="major"?"codex-cli 1.0.0":mode==="newest"?"codex-cli 0.179.0":"codex-cli 0.177.1");process.exit(0);
}
if(args.join(" ")==="login status"){
 if(process.cwd()!=="/") process.exit(2);
 console.error(mode==="key"?"Logged in using an API key: private":mode==="out"?"Not logged in":"Logged in using ChatGPT");
 process.exit(mode==="out"?1:0);
}
const input=fs.readFileSync(0,"utf8");
const option=args.find((arg)=>arg.startsWith("model_catalog_json="));
const catalog=option?{path:JSON.parse(option.slice(19)),text:fs.readFileSync(JSON.parse(option.slice(19)),"utf8")}:null;
fs.writeFileSync(${JSON.stringify(record)}, JSON.stringify({args,input,cwd:process.cwd(),env:Object.keys(process.env),catalog}));
const emit=(type,extra={})=>console.log(JSON.stringify({type,...extra}));
console.error("private diagnostic");
if(mode==="malformed"){console.log("{");process.exit(0);}
emit("thread.started",{thread_id:mode==="mismatch"?"dddddddd-2222-4333-8444-555555555555":"${thread}"});
if(mode==="notice") emit("item.completed",{item:{type:"error",message:"private diagnostic"}});
emit("turn.started");
if(mode==="hang"){setInterval(()=>{},1000);}
else{
 fs.writeFileSync("result.txt",input);
 if(mode.startsWith("{")){const script=JSON.parse(mode);for(const event of script.events)emit(event.type,event);if("exit" in script)process.exit(script.exit);}
 if(mode==="huge")emit("item.completed",{item:{type:"command_execution",aggregated_output:"A".repeat(33<<20)}});
 emit("item.completed",{item:{type:"file_change",status:"completed"}});
 emit("item.completed",{item:{type:"agent_message",text:"finished"}});
 if(mode!=="missing")emit(mode==="failure"?"turn.failed":"turn.completed");
 if(mode==="exit")process.exitCode=1;
}
`,
    { mode: 0o700 },
  );
  mkdirSync(repo);
  git(repo, "init", "-q", "--initial-branch=main");
  git(repo, "commit", "--allow-empty", "-qm", "start");
  const stores: Store[] = [];
  const open = () => {
    const store = new Store(database);
    stores.push(store);
    const codex = new CodexAgent(store, {
      executable,
      env: {
        PATH: process.env.PATH,
        HOME: root,
        OPENAI_API_KEY: "forbidden",
        GH_TOKEN: "forbidden",
        CODEX_HOME: "forbidden",
        CLAUDE_CONFIG_DIR: "forbidden",
      },
    });
    const scripted = new ScriptedAgent(0);
    const worker = new Worker(store, new LocalWorkspace(root), scripted, 2000, {
      workspace: new LocalWorktreeWorkspace(store, worktrees),
      agent: scripted,
      codex,
    });
    return { store, codex, worker };
  };
  t.after(() => {
    for (const store of stores) store.close();
    rmSync(root, { recursive: true, force: true });
  });
  return {
    database,
    root,
    executable,
    repo,
    worktrees,
    mode,
    open,
    read: () =>
      JSON.parse(readFileSync(record, "utf8")) as {
        cwd: string;
        args: string[];
        input: string;
        env: string[];
        catalog: { path: string; text: string } | null;
      },
  };
}

test("Codex keeps its own thread, stdin, permissions, model and independent evidence across service instances", async (t) => {
  const f = fixture(t),
    { store, worker } = f.open();
  await assert.rejects(
    createLocalWorkspace(store, f.worktrees, f.repo, "unknown"),
    /Choose/,
  );
  const workspace = await createLocalWorkspace(
    store,
    f.worktrees,
    f.repo,
    "codex",
  );
  const { id } = workspace;
  assert.equal(workspace.agent, "codex");
  assert.throws(
    () =>
      store.createRun(id, "hi", "effort", undefined, undefined, "edits", {
        effort: "ultra",
      }),
    /effort/,
  );
  const input = "literal $(exit 9) task";
  const run = store.createRun(id, input, "key", undefined, undefined, "full", {
    model: "gpt-test",
    effort: "high",
  });
  assert.equal(store.events(run.id)[0]!.data.agent, "codex");
  assert.equal(await worker.tick(), true);
  assert.equal(store.getRun(run.id).status, "completed");
  const first = f.read();
  assert.equal(first.cwd, workspace.local!.worktreePath);
  assert.equal(first.input, input);
  assert.ok(!first.args.includes(input));
  for (const name of [
    "GH_TOKEN",
    "OPENAI_API_KEY",
    "CODEX_HOME",
    "CLAUDE_CONFIG_DIR",
  ])
    assert.ok(!first.env.includes(name));
  assert.deepEqual(first.args.slice(-5, -3), [
    "-c",
    'model_reasoning_effort="high"',
  ]);
  assert.deepEqual(first.args.slice(-3), ["--model", "gpt-test", "-"]);
  assert.ok(first.args.includes("danger-full-access"));
  assert.ok(first.args.includes('forced_login_method="chatgpt"'));
  assert.ok(first.args.includes("--ignore-user-config"));
  const events = JSON.stringify(store.events(run.id));
  assert.match(events, /finished/);
  assert.doesNotMatch(events, /private diagnostic|reportedModel/);
  const evidence = store.evidence(run.id);
  assert.ok(
    evidence.kind === "worktree-record" &&
      evidence.changedFiles === 1 &&
      !evidence.tested,
  );
  const again = f.open();
  assert.equal(again.store.getWorkspace(id).agent, "codex");
  assert.equal(again.store.getRun(run.id).effort, "high");
  assert.throws(
    () =>
      again.store.createRun(id, input, "key", undefined, undefined, "full", {
        model: "gpt-test",
        effort: "low",
      }),
    /different payload/,
  );
  assert.equal(again.store.getRun(run.id).model, "gpt-test");
  assert.equal(
    again.store.createRun(id, input, "key", undefined, undefined, "full", {
      model: "gpt-test",
      effort: "high",
    }).id,
    run.id,
  );
  assert.throws(
    () => again.store.createRun(id, input, "key", undefined, undefined, "full"),
    /different payload/,
  );
  f.mode("notice");
  const next = again.store.createRun(id, "follow-up", "follow");
  await again.worker.tick();
  assert.equal(again.store.getRun(next.id).status, "completed");
  // A startup notice is a status note, not a failed tool, and keeps the
  // CLI's own text out of the record.
  const logs = again.store
    .events(next.id)
    .filter((event) => event.type === "agent.log");
  assert.ok(
    logs.some(
      (event) =>
        event.data.kind === "status" &&
        String(event.data.message).startsWith(
          "Codex reported a startup warning",
        ),
    ),
  );
  assert.ok(!logs.some((event) => event.data.kind === "tool_error"));
  assert.doesNotMatch(
    JSON.stringify(again.store.events(next.id)),
    /private diagnostic/,
  );
  f.mode("huge");
  const large = again.store.createRun(id, "large output", "large");
  await again.worker.tick();
  assert.equal(again.store.getRun(large.id).status, "completed");
  assert.match(
    JSON.stringify(again.store.events(large.id)),
    /skipped a result from Codex that is over 32 MiB.*finished/,
  );
  const { args } = f.read();
  assert.ok(!args.includes("--model"));
  assert.ok(!args.some((arg) => arg.startsWith("model_reasoning_effort=")));
  for (const option of [
    "shell_tool",
    "unified_exec",
    "hooks",
    "plugins",
    "apps",
  ])
    assert.equal(args[args.indexOf(option) - 1], "--disable");
  assert.ok(args.includes("workspace-write"));
  assert.deepEqual(args.slice(-3), ["resume", thread, "-"]);
  assert.deepEqual(store.agentSession(id), { id: thread, started: true });
});

test("Codex rejects credentials other than ChatGPT and unchecked versions without leaking diagnostics", async (t) => {
  const f = fixture(t),
    { codex } = f.open();
  const probe = () => codex.checkReadiness(new AbortController().signal);
  await probe();
  f.mode("newest");
  await probe();
  const expected: Record<string, RegExp> = {
    key: /ChatGPT/,
    out: /ChatGPT/,
    old: /0\.177\.1 or newer.*Update codex/,
    new: /0\.179\.1 is newer than Argent has checked.*0\.177\.1 to 0\.179\.0/,
    major: /1\.0\.0 is newer than Argent has checked/,
  };
  for (const [mode, message] of Object.entries(expected)) {
    f.mode(mode);
    await assert.rejects(
      probe(),
      (err: Error) =>
        !err.message.includes("private") && message.test(err.message),
    );
  }
});

test("a missing Codex CLI names how to install it and sign in", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "argent-codex-missing-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new Store(join(root, "platform.sqlite"));
  t.after(() => store.close());
  const codex = new CodexAgent(store, {
    executable: join(root, "absent", "codex"),
    env: { PATH: join(root, "absent"), HOME: root },
  });
  await assert.rejects(
    codex.checkReadiness(new AbortController().signal),
    (err: Error) =>
      /Codex CLI not found/.test(err.message) &&
      /brew install --cask codex/.test(err.message) &&
      /codex login/.test(err.message) &&
      /ARGENT_CODEX_PATH/.test(err.message),
  );
});

test(
  "Codex rejects bad streams, thread substitution and nonzero exits, and cancels an active process",
  { timeout: 30000 },
  async (t) => {
    const f = fixture(t),
      { store, worker } = f.open();
    const { id } = await createLocalWorkspace(
      store,
      f.worktrees,
      f.repo,
      "codex",
    );
    for (const mode of [
      "malformed",
      "failure",
      "mismatch",
      "missing",
      "exit",
      "hang",
    ]) {
      f.mode(mode);
      const run = store.createRun(id, "test", mode, 10000);
      const tick = worker.tick();
      if (mode === "hang") {
        while (
          !store
            .events(run.id)
            .some((event) => event.data.message === "Session resumed.") &&
          store.getRun(run.id).status === "running"
        )
          await delay(20);
        store.cancel(run.id);
      }
      await tick;
      assert.equal(
        store.getRun(run.id).status,
        mode === "hang" ? "cancelled" : "failed",
        mode,
      );
      assert.throws(() => store.evidence(run.id));
      assert.doesNotMatch(
        JSON.stringify(store.events(run.id)),
        /private diagnostic/,
      );
    }
    assert.equal(store.agentSession(id).id, thread);
    const db = new DatabaseSync(f.database);
    try {
      db.prepare(
        "UPDATE local_worktrees SET agent_session_id = ? WHERE workspace_id = ?",
      ).run("--last", id);
    } finally {
      db.close();
    }
    f.mode("ok");
    const invalid = store.createRun(id, "do not dispatch", "corrupt");
    await worker.tick();
    assert.equal(store.getRun(invalid.id).status, "failed");
    assert.equal(
      f.read().input,
      "test",
      "a corrupt ID cannot select another conversation",
    );
  },
);

test("a failed Codex turn keeps the reason Codex gave, and a missing one keeps Argent's advice", async (t) => {
  const f = fixture(t),
    { store, worker } = f.open();
  const { id } = await createLocalWorkspace(
    store,
    f.worktrees,
    f.repo,
    "codex",
  );
  // The wording Codex CLI 0.179.0 printed for a usage limit.
  const limit =
    "You’ve hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro), visit https://chatgpt.com/settings/usage to purchase more credits or try again at 6:03 PM.";
  const advice =
    "Codex failed. Check sign-in, model availability and the selected permissions.";
  const exited =
    "Codex exited without a successful turn. Check the CLI and model availability.";
  const error = (message: unknown) => ({ type: "error", message });
  const ended = (error?: unknown) => ({ type: "turn.failed", error });
  const cases: [object[], number, string | null, string][] = [
    [[error(limit), ended({ message: limit })], 1, limit, "Codex failed."],
    [[error(limit), ended()], 1, limit, "Codex failed."],
    // The process can end before it says that the turn failed.
    [[error(limit)], 1, limit, "Codex failed."],
    [[error(limit)], 0, limit, "Codex failed."],
    [[error("  ")], 1, null, exited],
    [[error({ text: "x" }), ended(null)], 1, null, advice],
    [[ended("x")], 1, null, advice],
    [[ended({ message: "\0" })], 1, null, advice],
    [[error(limit), error(undefined), ended()], 1, limit, "Codex failed."],
    // A warning after the cause does not hide it.
    [
      [
        error(limit),
        { type: "item.completed", item: { type: "error", message: "warning" } },
      ],
      1,
      limit,
      "Codex failed.",
    ],
  ];
  for (const [index, [script, exit, reported, reason]] of cases.entries()) {
    f.mode(JSON.stringify({ events: script, exit }));
    const run = store.createRun(id, "test", `failure-${index}`, 10000);
    await worker.tick();
    const events = store.events(run.id);
    assert.equal(store.getRun(run.id).status, "failed");
    assert.throws(() => store.evidence(run.id));
    assert.equal(events.at(-1)!.type, "run.failed");
    assert.equal(events.at(-1)!.data.reason, reason);
    const errors = events.filter((item) => item.data.kind === "tool_error");
    // Without a request kind the chat shows it as Codex's own reason.
    assert.deepEqual(
      errors.map(({ data }) => [data.message, data.request]),
      reported ? [[reported, undefined]] : [],
    );
  }
});

test("Codex keeps working through a lost connection, and its later failure is not blamed on it", async (t) => {
  const f = fixture(t),
    { store, worker } = f.open();
  const { id } = await createLocalWorkspace(
    store,
    f.worktrees,
    f.repo,
    "codex",
  );
  // What Codex CLI 0.179.0 printed when its stream was cut twice.
  const lost = [1, 2].map((attempt) => ({
    type: "error",
    message: `Reconnecting... ${attempt}/5 (stream disconnected before completion: Transport error)`,
  }));
  const reply = {
    type: "item.completed",
    item: { type: "agent_message", text: "Still here" },
  };
  const messages = (run: string) =>
    store.events(run).map(({ data }) => data.message);
  const note = "Codex is reconnecting to the model service.";

  f.mode(JSON.stringify({ events: lost }));
  const recovered = store.createRun(id, "test", "recovered", 10000);
  await worker.tick();
  assert.equal(store.getRun(recovered.id).status, "completed");
  assert.equal(store.evidence(recovered.id).passed, true);
  assert.equal(
    messages(recovered.id).filter((text) => text === note).length,
    1,
    "one note for one interruption",
  );
  assert.doesNotMatch(JSON.stringify(messages(recovered.id)), /1\/5/);

  // Any sign of work after a reconnection clears it as the cause.
  for (const [index, next] of [
    { type: "item.updated", item: { type: "todo_list" } },
    { type: "item.started", item: { type: "command_execution" } },
  ].entries()) {
    f.mode(JSON.stringify({ events: [...lost, next], exit: 1 }));
    const run = store.createRun(id, "test", `stale-${index}`, 10000);
    await worker.tick();
    assert.match(
      String(store.events(run.id).at(-1)!.data.reason),
      /^Codex exited without a successful turn/,
    );
  }

  // Another problem that Codex got past stays visible.
  const problems = [
    { type: "error", message: "Service note" },
    { type: "error", message: "Another note" },
    lost[0],
    reply,
    { type: "error" },
  ];
  f.mode(JSON.stringify({ events: problems }));
  const noted = store.createRun(id, "test", "noted", 10000);
  await worker.tick();
  assert.equal(store.getRun(noted.id).status, "completed");
  assert.deepEqual(
    messages(noted.id).filter((text) => /a problem/.test(String(text))),
    [
      "Codex reported a problem: Service note",
      "Codex reported a problem: Another note",
      "Codex reported a problem without an explanation.",
    ],
  );

  f.mode(JSON.stringify({ events: [...lost, reply, ...lost, reply], exit: 1 }));
  const later = store.createRun(id, "test", "later", 10000);
  await worker.tick();
  assert.equal(store.getRun(later.id).status, "failed");
  assert.throws(() => store.evidence(later.id));
  assert.equal(messages(later.id).filter((text) => text === note).length, 2);
  assert.match(
    String(store.events(later.id).at(-1)!.data.reason),
    /^Codex exited without a successful turn/,
  );
});

test(
  "desktop probes the workspace agent, rejects sign-out before enqueue and keeps accepted requests idempotent",
  { timeout: 30000 },
  async (t) => {
    const f = fixture(t);
    const service = join(f.root, "service");
    const old = process.env.ARGENT_CODEX_PATH;
    const oldClaude = process.env.ARGENT_CLAUDE_PATH;
    process.env.ARGENT_CODEX_PATH = f.executable;
    process.env.ARGENT_CLAUDE_PATH = join(f.root, "missing");
    const client = new DesktopClient(service, async () => f.repo);
    async function request<T>(name: string, ...args: unknown[]) {
      const result = await client.call(name, args);
      if (!result.ok) throw Error(result.error);
      return result.value as T;
    }
    try {
      await request("startService");
      const workspace = await request<Workspace>(
        "createLocalWorkspace",
        undefined,
        "codex",
      );
      const other = await request<Workspace>(
        "createLocalWorkspace",
        workspace.id,
        "claude-code",
      );
      assert.equal(workspace.agent, "codex");
      assert.equal(other.agent, "claude-code");
      await assert.rejects(
        request("createLocalWorkspace", workspace.id, "unknown"),
        /Choose/,
      );
      const submit = (id: string) =>
        request<RunView>("createRun", id, "write", 15000, "first", "edits", {
          model: "gpt-test",
          effort: "high",
        });
      await assert.rejects(submit(other.id), /Claude Code CLI not found/);
      f.mode("out");
      await assert.rejects(submit(workspace.id), /codex login/);
      assert.equal(
        (await request<Page<RunView>>("listRuns", workspace.id)).items.length,
        0,
      );
      f.mode("ok");
      const accepted = await submit(workspace.id);
      let current = accepted;
      while (current.status === "queued" || current.status === "running") {
        await delay(50);
        current = await request<RunView>("getRun", accepted.id);
      }
      assert.equal(current.status, "completed");
      assert.equal(current.agent, "codex");
      assert.equal(current.model, "gpt-test");
      assert.equal(current.effort, "high");
      f.mode("out");
      assert.equal((await submit(workspace.id)).id, accepted.id);
      assert.equal(
        (await request<Page<RunView>>("listRuns", workspace.id)).items.length,
        1,
      );
    } finally {
      if (old === undefined) delete process.env.ARGENT_CODEX_PATH;
      else process.env.ARGENT_CODEX_PATH = old;
      if (oldClaude === undefined) delete process.env.ARGENT_CLAUDE_PATH;
      else process.env.ARGENT_CLAUDE_PATH = oldClaude;
      const connection = readConnection(service);
      if (connection) {
        await request("stopService");
        const until = Date.now() + 5000;
        while (Date.now() < until && (await isServiceAlive(connection)))
          await delay(50);
        assert.equal(await isServiceAlive(connection), false);
      }
    }
  },
);

test("pre-Codex workspaces, queued turns and sessions keep Claude Code on upgrade", async (t) => {
  const f = fixture(t);
  const old = new Store(f.database);
  const { id } = await createLocalWorkspace(old, f.worktrees, f.repo);
  old.markAgentSessionStarted(id);
  const session = old.agentSession(id);
  const run = old.createRun(id, "kept task", "legacy");
  old.close();
  const db = new DatabaseSync(f.database);
  try {
    db.exec(
      "ALTER TABLE workspaces DROP COLUMN local_agent; ALTER TABLE runs DROP COLUMN local_agent;",
    );
  } finally {
    db.close();
  }
  const { store } = f.open();
  assert.equal(store.getWorkspace(id).agent, "claude-code");
  assert.deepEqual(store.agentSession(id), session);
  assert.equal(store.getRun(run.id).agent, "claude-code");
  assert.equal(store.createRun(id, "kept task", "legacy").id, run.id);
});

test("Codex gets a copy of its model catalog with sub-agents removed, or a notice when it cannot", async (t) => {
  const f = fixture(t),
    { store, worker } = f.open();
  const cache = join(f.root, ".codex", "models_cache.json");
  mkdirSync(join(f.root, ".codex"));
  const original = JSON.stringify({
    fetched_at: "2026-12-20T00:00:00Z",
    models: [
      { slug: "gpt-test", multi_agent_version: "v2", tool_mode: "kept" },
      { slug: "gpt-other", multi_agent_version: "v1" },
    ],
  });
  writeFileSync(cache, original);
  const { id } = await createLocalWorkspace(
    store,
    f.worktrees,
    f.repo,
    "codex",
  );
  const notice = /may offer sub-agents/;
  const turn = async (key: string) => {
    const run = store.createRun(id, "task", key);
    await worker.tick();
    assert.equal(store.getRun(run.id).status, "completed");
    return { record: f.read(), events: JSON.stringify(store.events(run.id)) };
  };

  const first = await turn("with-catalog");
  assert.ok(first.record.catalog);
  const option = first.record.args.indexOf(
    `model_catalog_json=${JSON.stringify(first.record.catalog.path)}`,
  );
  assert.equal(first.record.args[option - 1], "-c");
  assert.deepEqual(JSON.parse(first.record.catalog.text), {
    models: [
      { slug: "gpt-test", multi_agent_version: null, tool_mode: "kept" },
      { slug: "gpt-other", multi_agent_version: null },
    ],
  });
  assert.throws(() => readFileSync(first.record.catalog!.path), /ENOENT/);
  assert.equal(readFileSync(cache, "utf8"), original);
  assert.doesNotMatch(first.events, notice);

  for (const [key, content] of [
    ["malformed", "{"],
    ["no-models", JSON.stringify({ models: [] })],
    ["bad-model", JSON.stringify({ models: [{ slug: 1 }] })],
  ] as const) {
    writeFileSync(cache, content);
    const { record, events } = await turn(key);
    assert.equal(record.catalog, null, key);
    assert.ok(!record.args.some((arg) => arg.startsWith("model_catalog_json")));
    assert.match(events, notice, key);
  }
  rmSync(cache);
  symlinkSync(join(f.root, "elsewhere.json"), cache);
  writeFileSync(join(f.root, "elsewhere.json"), original);
  const linked = await turn("symlink");
  assert.equal(linked.record.catalog, null);
  assert.match(linked.events, notice);
});
