import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { ClaudeCodeAgent } from "../src/claude-code.js";
import { ClaudePermissions } from "../src/claude-permissions.js";
import { Store } from "../src/store.js";

// The CLI adds a turn of its own to report a background command. The event
// order here was captured from Claude Code 2.1.358 with a local model fixture.
const init = (mode = "acceptEdits", session?: string) => ({
  type: "system",
  subtype: "init",
  model: "fake-model",
  permissionMode: mode,
  ...(session ? { session_id: session } : {}),
});
const result = (fields: object = {}) => ({
  type: "result",
  subtype: "success",
  is_error: false,
  num_turns: 3,
  duration_ms: 2000,
  result: "done",
  ...fields,
});
const notice = (fields: object = {}) =>
  result({
    num_turns: 0,
    duration_ms: 0,
    result: "",
    origin: { kind: "task-notification" },
    ...fields,
  });
const ask = {
  type: "control_request",
  request_id: "ask",
  request: {
    subtype: "can_use_tool",
    tool_name: "Bash",
    input: { command: "node -e 1" },
  },
};
/** The fake CLI waits for an answer to its request, or for its input to end. */
const ANSWERED = "answered";
const CLOSED = "closed";
type Step = object | typeof ANSWERED | typeof CLOSED;

async function play(
  t: TestContext,
  steps: Step[],
  options: { mode?: "edits" | "full"; decision?: "full" | "deny" } = {},
) {
  const root = mkdtempSync(join(tmpdir(), "argent-turns-"));
  const store = new Store(":memory:");
  t.after(() => {
    store.close();
    rmSync(root, { recursive: true, force: true });
  });
  const workspace = store.createLocalWorkspace(
    randomUUID(),
    {
      repositoryPath: "/repo",
      worktreePath: root,
      branch: "argent/fixture",
      baseSha: "a".repeat(40),
    },
    randomUUID(),
  );
  const executable = join(root, "claude");
  writeFileSync(
    executable,
    `#!${process.execPath}
if (process.argv.includes("--version")) { console.log("2.1.358 (Claude Code)"); process.exit(0); }
const args = process.argv;
const session = args[(args.indexOf("--session-id") + 1 || args.indexOf("--resume") + 1)];
let closed = false, answered = false, wake = () => {};
const out = (event) => process.stdout.write(JSON.stringify(event) + "\\n");
process.stdin.on("end", () => { closed = true; wake(); });
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  let message; try { message = JSON.parse(line); } catch { return; }
  if (message.type === "control_request")
    out({ type: "control_response", response: { subtype: "success", request_id: message.request_id, response: { mode: message.request.mode } } });
  if (message.type === "control_response") { answered = true; wake(); }
});
(async () => {
  for (const step of ${JSON.stringify(steps)}) {
    if (typeof step === "string")
      while (!(step === "closed" ? closed : answered)) {
        if (closed) { console.error("Stream closed"); process.exit(3); }
        await new Promise((resolve) => (wake = resolve));
      }
    else out(step.subtype === "init" ? { session_id: session, ...step } : step);
  }
  process.exitCode = 0;
  process.stdin.destroy();
})();
`,
  );
  chmodSync(executable, 0o755);
  store.createRun(
    workspace.id,
    "Task",
    "key",
    undefined,
    undefined,
    options.mode ?? "edits",
  );
  const run = store.claim(60_000)!;
  const permissions = new ClaudePermissions(store);
  const agent = new ClaudeCodeAgent(store, {
    executable,
    permissions,
    killGraceMs: 200,
  });
  const signal = AbortSignal.timeout(10_000);
  const answering = setInterval(() => {
    const pending = permissions.pending(run.id);
    if (pending)
      permissions.answer(run.id, pending.id, options.decision ?? "deny");
  }, 5);
  const said: string[] = [];
  try {
    for await (const message of agent.execute(run, root, signal))
      said.push(typeof message === "string" ? message : message.text);
  } finally {
    clearInterval(answering);
  }
  return said;
}

test("a report about an earlier message's command leaves this message its answer and its permission requests", async (t) => {
  const said = await play(t, [
    init(),
    notice(),
    init(),
    ask,
    ANSWERED,
    result(),
    CLOSED,
  ]);
  assert.equal(said.filter((text) => text.startsWith("Session ")).length, 1);
  assert.equal(
    said.at(-1),
    "Claude Code finished after 3 turns in 2 s.",
    "the summary describes the answer, not the report",
  );
});

test("a background command that ends after the answer does not fail the run", async (t) => {
  const said = await play(t, [
    init(),
    result(),
    CLOSED,
    init(),
    notice({ num_turns: 1 }),
  ]);
  assert.equal(said.at(-1), "Claude Code finished after 3 turns in 2 s.");
});

test("a granted message keeps Full access in the turn that reports its command", async (t) => {
  await play(
    t,
    [
      init(),
      ask,
      ANSWERED,
      result(),
      CLOSED,
      init("bypassPermissions"),
      notice(),
    ],
    { decision: "full" },
  );
});

for (const [name, second] of [
  ["Full access nobody granted", init("bypassPermissions")],
  ["another session", init("acceptEdits", "someone-else")],
] as const)
  test(`a later turn that reports ${name} stops the run`, async (t) => {
    await assert.rejects(
      play(t, [init(), notice(), second, result()]),
      /did not confirm the requested session and permissions/,
    );
  });

test("a report is never taken for the answer", async (t) => {
  await assert.rejects(
    play(t, [init("bypassPermissions"), notice()], { mode: "full" }),
    /Claude Code failed/,
  );
});

test("a failed report after the answer fails the run", async (t) => {
  await assert.rejects(
    play(t, [init(), result(), CLOSED, init(), notice({ is_error: true })]),
    /Claude Code failed/,
  );
});
