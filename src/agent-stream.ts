import { DomainError } from "./domain.js";

// One event carries a whole tool result, and Claude Code puts two copies of an
// image it read in it, so an ordinary screenshot passes 1 MiB. Only one event
// is held at a time; the stream limit stops a runaway process.
const MAX_EVENT_MIB = 32;
const MAX_STREAM_MIB = 512;
export interface StreamEvent {
  type: string;
  subtype?: string;
  request_id?: unknown;
  request?: unknown;
  response?: unknown;
  permissionMode?: unknown;
  session_id?: string;
  model?: string;
  is_error?: boolean;
  num_turns?: number;
  duration_ms?: number;
  result?: unknown;
  message?: { content?: unknown };
}

function parse(line: Buffer): StreamEvent {
  const invalid = () =>
    new DomainError(409, "Claude Code returned an invalid event");
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf8", { fatal: true }).decode(line));
  } catch {
    throw invalid();
  }
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw invalid();
  const event = value as Record<string, unknown>;
  if (typeof event.type !== "string") throw invalid();
  for (const key of ["subtype", "session_id", "model"])
    if (event[key] !== undefined && typeof event[key] !== "string")
      throw invalid();
  for (const key of ["num_turns", "duration_ms"])
    if (
      event[key] !== undefined &&
      (!Number.isSafeInteger(event[key]) || (event[key] as number) < 0)
    )
      throw invalid();
  if (event.is_error !== undefined && typeof event.is_error !== "boolean")
    throw invalid();
  if (
    event.type === "result" &&
    (typeof event.subtype !== "string" || typeof event.is_error !== "boolean")
  )
    throw invalid();
  if (["assistant", "user"].includes(event.type)) {
    const message = event.message;
    if (!message || typeof message !== "object" || Array.isArray(message))
      throw invalid();
    const content = (message as Record<string, unknown>).content;
    if (
      !Array.isArray(content) ||
      content.some(
        (block) => !block || typeof block !== "object" || Array.isArray(block),
      )
    )
      throw invalid();
  }
  return event as unknown as StreamEvent;
}

/** Bound raw JSONL before decoding/parsing, including a stream without newlines. */
export async function* readAgentEvents(
  source: AsyncIterable<Buffer>,
): AsyncIterable<StreamEvent> {
  for await (const line of eventLines(source, "Claude Code")) yield parse(line);
}

export async function* eventLines(
  source: AsyncIterable<Buffer>,
  agent: string,
): AsyncIterable<Buffer> {
  const stopped = (what: string, limit: number) =>
    new DomainError(
      409,
      `${agent} ${what} than Argent accepts (${limit} MiB), so Argent stopped it. Its file changes are still in this workspace. Send a message to continue.`,
    );
  // Pieces of the current line, joined once: a large event spans many chunks.
  let pieces: Buffer[] = [];
  let size = 0;
  let total = 0;
  for await (const chunk of source) {
    total += chunk.length;
    if (total > MAX_STREAM_MIB << 20)
      throw stopped("sent more output in one run", MAX_STREAM_MIB);
    let start = 0;
    for (;;) {
      const end = chunk.indexOf(10, start);
      const piece = chunk.subarray(start, end < 0 ? chunk.length : end);
      size += piece.length;
      if (size > MAX_EVENT_MIB << 20)
        throw stopped("sent a larger event", MAX_EVENT_MIB);
      pieces.push(piece);
      if (end < 0) break;
      const line = Buffer.concat(pieces, size);
      pieces = [];
      size = 0;
      start = end + 1;
      if (line.some((byte) => byte > 32)) yield line;
    }
  }
  if (size) yield Buffer.concat(pieces, size);
}
