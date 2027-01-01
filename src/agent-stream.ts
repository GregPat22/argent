import { DomainError } from "./domain.js";

// The most of one event Argent holds in memory. One event carries a whole tool
// result, and Claude Code puts two copies of a file it read in it. The run's
// deadline bounds the whole stream, so its total size has no limit of its own.
const MAX_EVENT_MIB = 32;
// Enough to read the type that starts an event.
const HEAD_BYTES = 256;

/** Stands for an event over the limit that Argent dropped without reading. */
export const SKIPPED = Symbol("skipped event");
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
  origin?: unknown;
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

// Argent reads only tool errors from these. A permission request, the session's
// start and the final result have other types, so they are never skipped.
const CLAUDE_SKIPPABLE = new Set(["user"]);

/** Bound raw JSONL before decoding/parsing, including a stream without newlines. */
export async function* readAgentEvents(
  source: AsyncIterable<Buffer>,
): AsyncIterable<StreamEvent | typeof SKIPPED> {
  for await (const line of eventLines(source, "Claude Code", CLAUDE_SKIPPABLE))
    yield line === SKIPPED ? SKIPPED : parse(line);
}

/** The note a person sees in place of a skipped event. */
export function skippedNote(agent: string): string {
  return `Argent skipped a result from ${agent} that is over ${MAX_EVENT_MIB} MiB. If it was an error, it is not shown here. The run continues.`;
}

/** The type of an event that starts with it, as both CLIs write them. */
function leadingType(head: Buffer): string | undefined {
  return /^\s*\{\s*"type"\s*:\s*"([a-z_.]+)"\s*,/.exec(
    head.toString("latin1"),
  )?.[1];
}

/**
 * Yields one line per event. An event over the limit whose type is in
 * `skippable` is dropped as it arrives and reported as SKIPPED; any other
 * stops the run, because the run may depend on it.
 */
export async function* eventLines(
  source: AsyncIterable<Buffer>,
  agent: string,
  skippable: ReadonlySet<string>,
): AsyncIterable<Buffer | typeof SKIPPED> {
  // Pieces of the current line, joined once: a large event spans many chunks.
  let pieces: Buffer[] = [];
  let size = 0;
  let skipping = false;
  for await (const chunk of source) {
    let start = 0;
    for (;;) {
      const end = chunk.indexOf(10, start);
      if (!skipping) {
        const piece = chunk.subarray(start, end < 0 ? chunk.length : end);
        size += piece.length;
        pieces.push(piece);
        if (size > MAX_EVENT_MIB << 20) {
          const type = leadingType(Buffer.concat(pieces, HEAD_BYTES));
          if (type === undefined || !skippable.has(type))
            throw new DomainError(
              409,
              `${agent} sent a larger event than Argent accepts (${MAX_EVENT_MIB} MiB), so Argent stopped it. Its file changes are still in this workspace. Send a message to continue.`,
            );
          skipping = true;
          pieces = [];
          yield SKIPPED;
        }
      }
      if (end < 0) break;
      const line = Buffer.concat(pieces);
      pieces = [];
      size = 0;
      skipping = false;
      start = end + 1;
      if (line.some((byte) => byte > 32)) yield line;
    }
  }
  if (pieces.length && size) yield Buffer.concat(pieces, size);
}
