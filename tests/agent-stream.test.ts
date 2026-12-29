import assert from "node:assert/strict";
import { test } from "node:test";
import { eventLines, readAgentEvents } from "../src/agent-stream.js";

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

test("oversized newline-free output is rejected before JSON parsing", async () => {
  const chunk = Buffer.alloc(1 << 20, 120);
  let sent = 0;
  async function* endless() {
    for (;;) {
      sent++;
      yield chunk;
    }
  }
  await assert.rejects(async () => {
    for await (const event of readAgentEvents(endless()))
      assert.fail(event.type);
  }, /Claude Code sent a larger event than Argent accepts \(32 MiB\).*still in this workspace/);
  assert.equal(sent, 33, "reading stops at the limit");
});

test("a stream of acceptable events still has a total limit", async () => {
  const chunk = Buffer.alloc(1 << 20, 120);
  chunk[chunk.length - 1] = 10;
  let sent = 0;
  async function* endless() {
    for (;;) {
      sent++;
      yield chunk;
    }
  }
  let lines = 0;
  await assert.rejects(async () => {
    for await (const line of eventLines(endless(), "Codex"))
      lines += line.length ? 1 : 0;
  }, /Codex sent more output in one run than Argent accepts \(512 MiB\)/);
  assert.equal(sent, 513);
  assert.equal(lines, 512);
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
