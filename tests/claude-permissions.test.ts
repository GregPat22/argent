import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PassThrough } from "node:stream";
import { test, type TestContext } from "node:test";
import { ClaudePermissions } from "../src/claude-permissions.js";
import { Store } from "../src/store.js";
import { makeServer } from "../src/http.js";
import type { RunView } from "../src/domain.js";

function fixture(t: TestContext) {
  const store = new Store(":memory:");
  t.after(() => store.close());
  const workspace = store.createLocalWorkspace(
    randomUUID(),
    {
      repositoryPath: "/repo",
      worktreePath: "/worktree",
      branch: "argent/fixture",
      baseSha: "a".repeat(40),
    },
    randomUUID(),
  );
  const submit = (mode = "edits") =>
    store.createRun(workspace.id, "Preview", "key", undefined, undefined, mode);
  submit();
  const run = store.claim(60000)!;
  const host = new ClaudePermissions(store);
  const pipe = new PassThrough();
  const abort = new AbortController();
  const turn = host.open(run, pipe, abort.signal);
  const request = (id: string, command = "npm run desktop", tool = "Bash") =>
    turn.handle({
      type: "control_request",
      request_id: id,
      request: {
        subtype: "can_use_tool",
        tool_name: tool,
        input: { command },
        permission_suggestions: [{ type: "setMode" }],
      },
    });
  const read = () => JSON.parse(pipe.read().toString());
  return { store, run, host, pipe, abort, turn, request, read, submit };
}

test("a live prompt is read-only on reconnect, consumed once and scoped to the same run", async (t) => {
  const { store, run, host, pipe, turn, request, read, submit } = fixture(t);
  const token = randomUUID();
  const server = makeServer(store, token, { permissions: host });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}/runs/${run.id}`;
  const headers = { authorization: "Bearer " + token };
  const get = async () =>
    (await (await fetch(url, { headers })).json()) as RunView;
  const post = (body: object) =>
    fetch(url + "/permission", {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
  request("first");
  assert.throws(() => turn.assertSettled(), /Invalid/);
  const pending = (await get()).permissionRequest!;
  assert.equal(pending.command, "npm run desktop");
  assert.deepEqual((await get()).permissionRequest, pending);
  assert.equal(pipe.read(), null);
  const decision = { requestId: pending.id, decision: "full" };
  assert.equal(
    (await post({ ...decision, command: "replacement" })).status,
    400,
  );
  assert.equal((await post({ ...decision, decision: "always" })).status, 400);
  assert.equal(
    (await post({ ...decision, requestId: randomUUID() })).status,
    409,
  );
  assert.equal(pipe.read(), null);
  assert.equal((await post(decision)).status, 200);
  assert.equal((await post(decision)).status, 409);
  assert.equal((await get()).permissionRequest, undefined);
  assert.equal(store.getRun(run.id).permissionMode, "full");
  assert.equal(submit().id, run.id);
  assert.throws(() => submit("full"), /different payload/);
  const change = read();
  assert.deepEqual(change.request, {
    subtype: "set_permission_mode",
    mode: "bypassPermissions",
  });
  assert.equal(pipe.read(), null);
  turn.handle({
    type: "control_response",
    response: {
      subtype: "success",
      request_id: change.request_id,
      response: { mode: "bypassPermissions" },
    },
  });
  assert.deepEqual(read().response, {
    subtype: "success",
    request_id: "first",
    response: {
      behavior: "allow",
      updatedInput: { command: "npm run desktop" },
    },
  });
  turn.assertSettled();
  const events = store.events(run.id);
  assert.equal(
    events.filter((e) => e.type === "run.permission_full").length,
    1,
  );
  assert.doesNotMatch(JSON.stringify(events), /npm run desktop/);
});

test("Deny, withdrawn requests and duplicate ids never authorize later commands", (t) => {
  const { run, store, host, turn, pipe, request, read } = fixture(t);
  request("one");
  const first = host.pending(run.id)!;
  request("two");
  host.answer(run.id, first.id, "deny");
  assert.equal(read().response.response.behavior, "deny");
  assert.equal(store.getRun(run.id).permissionMode, "edits");
  assert.throws(() => host.answer(run.id, first.id, "full"), /active/);
  const second = host.pending(run.id)!;
  turn.handle({ type: "control_cancel_request", request_id: "two" });
  assert.throws(() => host.answer(run.id, second.id, "full"), /active/);
  assert.throws(() => request("two"), /Invalid/);
  assert.equal(pipe.read(), null);
  request("big", "x".repeat(4097));
  assert.equal(read().response.response.behavior, "deny");
  request("unsupported", "anything", "AskUserQuestion");
  assert.equal(read().response.response.behavior, "deny");
  assert.equal(host.pending(run.id), undefined);
});

for (const reason of [
  "cancel",
  "lost lease",
  "abort",
  "closed pipe",
  "restart",
] as const) {
  test("no grant after " + reason, (t) => {
    const { host, store, run, request, pipe, abort } = fixture(t);
    request("first");
    const id = host.pending(run.id)!.id;
    if (reason === "cancel") store.cancel(run.id);
    if (reason === "lost lease") store.reconcile(run.leaseExpiresAt!);
    if (reason === "abort") abort.abort();
    if (reason === "closed pipe") pipe.end();
    if (reason === "restart") host.close(run.id);
    assert.throws(() => host.answer(run.id, id, "full"));
    assert.equal(store.getRun(run.id).permissionMode, "edits");
    assert.equal(pipe.read(), null);
  });
}

test("a rejected mode switch cannot release the pending command", (t) => {
  const { host, run, request, turn, pipe, read } = fixture(t);
  request("first");
  host.answer(run.id, host.pending(run.id)!.id, "full");
  const change = read();
  assert.throws(() => turn.assertSettled(), /Invalid/);
  assert.throws(
    () =>
      turn.handle({
        type: "control_response",
        response: { subtype: "error", request_id: change.request_id },
      }),
    /did not confirm/,
  );
  assert.equal(pipe.read(), null);
});

test("Stop during the mode switch prevents the command reply", (t) => {
  const { host, store, run, request, turn, pipe, read } = fixture(t);
  request("first");
  host.answer(run.id, host.pending(run.id)!.id, "full");
  const change = read();
  store.cancel(run.id);
  assert.throws(() =>
    turn.handle({
      type: "control_response",
      response: {
        subtype: "success",
        request_id: change.request_id,
        response: { mode: "bypassPermissions" },
      },
    }),
  );
  assert.equal(pipe.read(), null);
});
