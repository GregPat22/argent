import { randomUUID } from "node:crypto";
import type { Writable } from "node:stream";
import { DomainError, type Run, type PermissionRequest } from "./domain.js";
import type { StreamEvent } from "./agent-stream.js";
import type { Store } from "./store.js";

const invalid = () =>
  new DomainError(409, "Invalid Claude Code permission exchange");
const stale = () =>
  new DomainError(409, "This permission request is no longer active.");
type Fields = Record<string, unknown>;
function fields(value: unknown): Fields {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw invalid();
  return value as Fields;
}

/** Only a live adapter owns the pipe. A restart cannot restore or replay it. */
export class ClaudePermissions {
  private readonly active = new Map<string, PermissionTurn>();

  constructor(private readonly store: Store) {}

  open(run: Run, input: Writable, signal: AbortSignal) {
    if (
      !run.leaseToken ||
      run.agent !== "claude-code" ||
      run.permissionMode !== "edits" ||
      this.active.has(run.id)
    )
      throw invalid();
    const turn = new PermissionTurn(
      this.store,
      run.id,
      run.leaseToken,
      input,
      signal,
    );
    this.active.set(run.id, turn);
    return turn;
  }

  close(id: string) {
    this.active.delete(id);
  }

  pending(id: string) {
    return this.active.get(id)?.pending();
  }

  answer(id: string, requestId: string, decision: "full" | "deny") {
    const turn = this.active.get(id);
    if (
      !turn ||
      (decision !== "full" && decision !== "deny") ||
      turn.pending()?.id !== requestId
    )
      throw stale();
    turn.answer(decision);
  }
}

interface Prompt {
  view: PermissionRequest;
  input: Fields;
  cliId: string;
}

/** Continue reading stdout while Claude waits, including withdrawal and exit. */
class PermissionTurn {
  private readonly prompts = new Map<string, Prompt>();
  private readonly seen = new Set<string>();
  private changeId = "";
  private granted = false;

  constructor(
    private readonly store: Store,
    private readonly id: string,
    private readonly token: string,
    private readonly input: Writable,
    private readonly signal: AbortSignal,
  ) {}

  pending(): PermissionRequest | undefined {
    if (this.signal.aborted || this.granted || !this.input.writable) return;
    return this.prompts.values().next().value?.view;
  }

  /** The mode Claude Code must report: Edits only until it confirms a grant. */
  expectedMode() {
    return this.granted && !this.changeId ? "bypassPermissions" : "acceptEdits";
  }

  private send(value: Fields) {
    if (this.signal.aborted || !this.input.writable) throw stale();
    this.input.write(JSON.stringify(value) + "\n");
  }

  private reply(cliId: string, input?: Fields) {
    this.prompts.delete(cliId);
    this.send({
      type: "control_response",
      response: {
        subtype: "success",
        request_id: cliId,
        response: input
          ? { behavior: "allow", updatedInput: input }
          : {
              behavior: "deny",
              message: "Permission denied. Continue without this action.",
            },
      },
    });
  }

  answer(decision: "full" | "deny") {
    const prompt = this.prompts.values().next().value;
    if (!prompt || !this.pending()) throw stale();
    this.store.recordClaudePermission(
      this.id,
      this.token,
      prompt.view.id,
      decision,
    );
    if (decision === "deny") return this.reply(prompt.cliId);
    this.granted = true;
    this.changeId = randomUUID();
    this.send({
      type: "control_request",
      request_id: this.changeId,
      request: { subtype: "set_permission_mode", mode: "bypassPermissions" },
    });
  }

  assertSettled() {
    if (this.changeId || this.prompts.size) throw invalid();
  }

  handle(event: StreamEvent) {
    if (event.type === "control_response") {
      const result = fields(event.response);
      if (!this.changeId || result.request_id !== this.changeId)
        throw invalid();
      if (
        result.subtype !== "success" ||
        fields(result.response).mode !== "bypassPermissions"
      )
        throw new DomainError(
          409,
          "Claude Code did not confirm Full access. The run stopped.",
        );
      this.changeId = "";
      this.store.appendLog(
        this.id,
        this.token,
        "Claude Code confirmed Full access for the rest of this message.",
        undefined,
        "status",
      );
      for (const prompt of this.prompts.values())
        this.reply(prompt.cliId, prompt.input);
      return;
    }
    const cliId = event.request_id;
    if (typeof cliId !== "string" || !cliId || cliId.length > 256)
      throw invalid();
    if (event.type === "control_cancel_request") {
      const prompt = this.prompts.get(cliId);
      if (prompt && !this.granted)
        this.store.recordClaudePermission(
          this.id,
          this.token,
          prompt.view.id,
          "withdrawn",
        );
      this.prompts.delete(cliId);
      return;
    }
    if (
      event.type !== "control_request" ||
      this.seen.has(cliId) ||
      this.seen.size >= 256
    )
      throw invalid();
    this.seen.add(cliId);
    const request = fields(event.request);
    if (request.subtype !== "can_use_tool") throw invalid();
    const input = fields(request.input);
    const command = input.command;
    // Never return provider-suggested permission updates or answer questions
    // on the user's behalf. The CLI handles later commands in its new mode.
    if (
      request.tool_name !== "Bash" ||
      typeof command !== "string" ||
      !command.trim() ||
      command.length > 4096 ||
      command.includes("\0") ||
      this.prompts.size >= 8 ||
      (this.granted && !this.changeId)
    ) {
      this.reply(cliId);
      return;
    }
    const view = { id: randomUUID(), command };
    if (!this.granted)
      this.store.recordClaudePermission(
        this.id,
        this.token,
        view.id,
        "requested",
      );
    this.prompts.set(cliId, { view, input, cliId });
  }
}
