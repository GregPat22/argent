import assert from "node:assert/strict";
import { test } from "node:test";
import { eventLines, readAgentEvents, SKIPPED } from "../src/agent-stream.js";

async function collect(...chunks: Buffer[]) {
  async function* source() {
    yield* chunks;
  }
  const result = [];
  for await (const event of readAgentEvents(source())) result.push(event);
  return result;
}

test("JSONL handles split UTF-8, CRLF and a final line without a newline", async () => {
  const data = Buffer.from(
    JSON.stringify({
      type: "assistant",
      message: { content: [{ type: "text", text: "hello ☀" }] },
    }) +
      "\r\n" +
      JSON.stringify({ type: "result", subtype: "success", is_error: false }),
  );
  const split = data.indexOf(Buffer.from("☀")) + 1;
  const events = await collect(data.subarray(0, split), data.subarray(split));
  assert.equal(events.length, 2);
  assert.ok(events[0] !== SKIPPED);
  assert.deepEqual(events[0]!.message!.content, [
    { type: "text", text: "hello ☀" },
  ]);
});

test("a large event in pipe-sized chunks arrives whole, with its neighbours", async () => {
  const image = {
    type: "user",
    message: { content: [{ type: "tool_result", content: "A".repeat(20e6) }] },
  };
  const next = { type: "system", subtype: "status" };
  const data = Buffer.from(
    [next, image, next].map((event) => JSON.stringify(event)).join("\n\n"),
  );
  const chunks = [];
  for (let at = 0; at < data.length; at += 65536)
    chunks.push(data.subarray(at, at + 65536));
  assert.deepEqual(await collect(...chunks), [next, image, next]);
});

const MIB = 1 << 20;
const status = { type: "system", subtype: "status" };
const line = (value: unknown) => Buffer.from(JSON.stringify(value) + "\n");
/** A line of the given size in pipe-sized chunks, starting with `head`. */
function* big(head: string, size: number, end = "\n") {
  yield Buffer.from(head);
  const chunk = Buffer.alloc(65536, 120);
  for (let sent = 0; sent < size; sent += chunk.length) yield chunk;
  yield Buffer.from(`"}${end}`);
}

test("an oversized tool result is skipped and the events around it still arrive", async () => {
  const result = '{"type":"user","message":"';
  assert.deepEqual(
    await collect(
      line(status),
      ...big(result, 40 * MIB),
      ...big(result, 40 * MIB),
      line(status),
    ),
    [status, SKIPPED, SKIPPED, status],
  );
  // Cut off by the CLI's exit: reported once, never parsed as an event.
  assert.deepEqual(await collect(...big(result, 40 * MIB, "")), [SKIPPED]);
  // The whole event and the next one in a single chunk.
  assert.deepEqual(
    await collect(Buffer.concat([...big(result, 40 * MIB), line(status)])),
    [SKIPPED, status],
  );
});

test("an oversized event that the run may depend on stops reading at the limit", async () => {
  for (const head of [
    '{"type":"control_request","request_id":"',
    '{"type":"result","result":"',
    '{"type":"system","subtype":"',
    '{"type":"assistant","message":"',
    // The type is not where Argent can read it without parsing.
    '{"message":{"type":"user"},"text":"',
    '{"text":"\\"type\\":\\"user\\"',
    "",
  ]) {
    let sent = 0;
    async function* endless() {
      yield Buffer.from(head);
      for (;;) {
        sent++;
        yield Buffer.alloc(MIB, 120);
      }
    }
    await assert.rejects(
      async () => {
        for await (const event of readAgentEvents(endless()))
          assert.fail(String(event));
      },
      /Claude Code sent a larger event than Argent accepts \(32 MiB\).*still in this workspace/,
      head,
    );
    assert.ok(sent <= 33, `${head}: reading stops at the limit`);
  }
});

test("a long run of acceptable events has no total limit", async () => {
  const chunk = Buffer.alloc(MIB, 120);
  chunk[chunk.length - 1] = 10;
  async function* long() {
    for (let sent = 0; sent < 600; sent++) yield chunk;
  }
  let lines = 0;
  for await (const event of eventLines(long(), "Codex", new Set()))
    lines += event === SKIPPED ? 0 : 1;
  assert.equal(lines, 600);
});

test("untrusted JSON cannot use invalid shapes or truthy result fields", async () => {
  for (const value of [
    null,
    [],
    { type: "assistant", message: { content: [null] } },
    { type: "result", subtype: "success", is_error: "false" },
    { type: "result", subtype: "success" },
    { type: "system", model: {} },
  ]) {
    await assert.rejects(
      collect(Buffer.from(JSON.stringify(value))),
      /invalid event/,
    );
  }
});
