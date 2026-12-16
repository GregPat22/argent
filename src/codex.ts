import type { AgentAdapter, AgentMessage } from "./adapters.js";
import { eventLines } from "./agent-stream.js";
import { agentEnvironment, findExecutable } from "./claude-code.js";
import {
  isCodexThread,
  DomainError,
  UncertainExecutionError,
  type Run,
} from "./domain.js";
import type { RecoveryOwner } from "./local-agent-recovery.js";
import {
  captureProcess,
  captureProcessResult,
  launchProcess,
} from "./process-group.js";
import type { Store } from "./store.js";

interface CodexOptions {
  executable?: string;
  env?: NodeJS.ProcessEnv;
  recoveryOwner?: RecoveryOwner | undefined;
  killGraceMs?: number;
}

function argumentsFor(run: Run, thread: string | null) {
  // Put exec options before the resume subcommand, including the permission
  // mode for THIS turn. Never use --last or trust a repository automatically.
  return [
    "exec",
    "--json",
    "--ignore-user-config",
    "--ignore-rules",
    "-c",
    'model_provider="openai"',
    "-c",
    'forced_login_method="chatgpt"',
    "-c",
    'approval_policy="never"',
    "-c",
    'web_search="disabled"',
    "--disable",
    "hooks",
    "--disable",
    "plugins",
    "--disable",
    "apps",
    "--disable",
    "multi_agent",
    "--disable",
    "shell_snapshot",
    "--sandbox",
    run.permissionMode === "full" ? "danger-full-access" : "workspace-write",
    ...(run.permissionMode === "edits"
      ? ["--disable", "shell_tool", "--disable", "unified_exec"]
      : []),
    ...(run.effort ? ["-c", `model_reasoning_effort="${run.effort}"`] : []),
    ...(run.model ? ["--model", run.model] : []),
    ...(thread ? ["resume", thread] : []),
    "-",
  ];
}

const invalid = () =>
  new DomainError(409, "Codex returned an invalid event stream");
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw invalid();
  return value as Record<string, unknown>;
}

function itemMessage(
  value: unknown,
  completed: boolean,
): AgentMessage | undefined {
  const item = record(value);
  if (typeof item.type !== "string") throw invalid();
  if (item.type === "agent_message" && completed) {
    if (typeof item.text !== "string") throw invalid();
    return { kind: "text", text: item.text };
  }
  if (item.type === "command_execution") {
    if (!completed)
      return { kind: "tool", request: "command", text: "Running a command" };
    if (item.status === "failed")
      return { kind: "tool_error", request: "command", text: "Command failed" };
  }
  if (item.type === "file_change" && completed) {
    return item.status === "failed"
      ? { kind: "tool_error", request: "edit", text: "File change failed" }
      : { kind: "tool", request: "edit", text: "File change" };
  }
  return undefined;
}

/** The CLI issues its own thread UUID. Only the matching lease may bind it. */
export class CodexAgent implements AgentAdapter {
  constructor(
    private readonly store: Store,
    private readonly options: CodexOptions = {},
  ) {}

  private async probe(signal: AbortSignal) {
    const source = this.options.env ?? process.env;
    const command = findExecutable(
      this.options.executable ?? source.ARGENT_CODEX_PATH ?? "codex",
      source,
    );
    if (!command)
      throw new DomainError(
        409,
        "Codex CLI not found. Install the official Codex CLI (for example brew install --cask codex), then run codex login in Terminal and choose ChatGPT. If already installed, set ARGENT_CODEX_PATH to the executable.",
      );
    const env = agentEnvironment(source);
    delete env.CLAUDE_CONFIG_DIR;
    const outside = { cwd: "/", env };
    const limits = { signal, timeoutMs: 5000, maxBuffer: 1024 };
    try {
      const version = await captureProcess(
        command,
        ["--version"],
        outside,
        limits,
      );
      const match = /^codex-cli (\d+)\.(\d+)\.(\d+)$/.exec(
        version.toString().trim(),
      );
      if (
        !match ||
        (Number(match[1]) === 0 &&
          (Number(match[2]) < 177 ||
            (Number(match[2]) === 177 && Number(match[3]) < 1)))
      )
        throw new DomainError(
          409,
          "Codex CLI 0.177.1 or newer is required. Update codex and retry.",
        );
      const status = await captureProcessResult(
        command,
        ["login", "status"],
        outside,
        { ...limits, allowedExitCodes: [0, 1], outputStream: "stderr" },
      );
      if (
        status.code !== 0 ||
        status.stdout.toString().trim() !== "Logged in using ChatGPT"
      )
        throw new DomainError(
          409,
          "Codex requires a ChatGPT sign-in. Run codex login in Terminal and choose ChatGPT.",
        );
      return { command, env };
    } catch (error) {
      if (
        error instanceof UncertainExecutionError ||
        error instanceof DomainError
      )
        throw error;
      signal.throwIfAborted();
      throw new DomainError(
        409,
        "Codex readiness could not be verified. Check codex --version and codex login status in Terminal.",
      );
    }
  }

  async checkReadiness(signal: AbortSignal) {
    await this.probe(signal);
  }

  async *execute(
    run: Run,
    directory: string,
    signal: AbortSignal,
  ): AsyncIterable<AgentMessage> {
    signal.throwIfAborted();
    if (run.agent !== "codex" || !run.leaseToken) throw invalid();
    const { command, env } = await this.probe(signal);
    const session = this.store.agentSession(run.workspaceId);
    if (session.started && !isCodexThread(session.id))
      throw new DomainError(409, "Invalid saved Codex thread");
    const execution = launchProcess(
      command,
      argumentsFor(run, session.started ? session.id : null),
      { cwd: directory, env },
      signal,
      this.options.killGraceMs ?? 3000,
    );
    const { child, exited } = execution;
    try {
      child.stderr.resume();
      child.stdin.on("error", () => {});
      if (this.options.recoveryOwner && child.pid !== undefined)
        this.store.recordAgentGroup(
          run.id,
          run.leaseToken,
          this.options.recoveryOwner,
          child.pid,
        );
      child.stdin.end(run.task);
      yield {
        kind: "status",
        text:
          run.permissionMode === "full"
            ? "Codex started with full access."
            : "Codex started with command tools disabled.",
      };
      let phase: "thread" | "turn" | "active" | "done" = "thread";
      for await (const line of eventLines(child.stdout, "Codex")) {
        let value: unknown;
        try {
          value = JSON.parse(
            new TextDecoder("utf8", { fatal: true }).decode(line),
          );
        } catch {
          throw invalid();
        }
        const event = record(value);
        if (typeof event.type !== "string" || phase === "done") throw invalid();
        switch (event.type) {
          case "error":
          case "turn.failed":
            throw new DomainError(
              409,
              "Codex failed. Check sign-in, model availability and the selected permissions.",
            );
          case "thread.started":
            if (phase !== "thread" || typeof event.thread_id !== "string")
              throw invalid();
            this.store.bindCodexThread(run.id, run.leaseToken, event.thread_id);
            phase = "turn";
            yield {
              kind: "status",
              text: session.started ? "Session resumed." : "Session started.",
            };
            break;
          case "turn.started":
            if (phase !== "turn") throw invalid();
            phase = "active";
            break;
          case "item.started":
          case "item.completed": {
            // The CLI can emit startup notices between the thread and turn.
            if (
              phase === "turn" &&
              event.type === "item.completed" &&
              record(event.item).type === "error"
            ) {
              yield {
                kind: "tool_error",
                text: "Codex reported a startup warning. Check your CLI and model selection.",
              };
              break;
            }
            if (phase !== "active") throw invalid();
            const message = itemMessage(
              event.item,
              event.type === "item.completed",
            );
            if (message) yield message;
            break;
          }
          case "turn.completed":
            if (phase !== "active") throw invalid();
            phase = "done";
            break;
        }
      }
      const outcome = await exited;
      signal.throwIfAborted();
      if (outcome.error || outcome.code !== 0 || phase !== "done")
        throw new DomainError(
          409,
          "Codex exited without a successful turn. Check the CLI and model availability.",
        );
      yield { kind: "status", text: "Codex finished." };
    } finally {
      await execution.dispose();
    }
  }
}
