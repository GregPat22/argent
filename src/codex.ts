import { constants } from "node:fs";
import { mkdtemp, open, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import type { AgentAdapter, AgentMessage } from "./adapters.js";
import { eventLines, SKIPPED, skippedNote } from "./agent-stream.js";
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

function argumentsFor(run: Run, thread: string | null, catalog: string | null) {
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
    // JSON string escapes are valid TOML basic-string escapes.
    ...(catalog ? ["-c", `model_catalog_json=${JSON.stringify(catalog)}`] : []),
    ...(run.effort ? ["-c", `model_reasoning_effort="${run.effort}"`] : []),
    ...(run.model ? ["--model", run.model] : []),
    ...(thread ? ["resume", thread] : []),
    "-",
  ];
}

// These carry an item's content. The events that start, end or fail a turn have
// other types, so they are never skipped.
const SKIPPABLE = new Set(["item.started", "item.updated", "item.completed"]);

const CATALOG_LIMIT = 4 * 1024 * 1024;

/**
 * The CLI's catalog can mark a model as offering sub-agents, which
 * `--disable multi_agent` does not remove. Copy the CLI's own cached catalog
 * with that marker cleared for every model. The cache is a private CLI format:
 * anything unexpected returns null and the caller says sub-agents may remain.
 */
async function catalogWithoutSubagents(
  home: string | undefined,
): Promise<string | null> {
  if (!home || !isAbsolute(home)) return null;
  try {
    const file = await open(
      join(home, ".codex", "models_cache.json"),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    let text: string;
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > CATALOG_LIMIT) return null;
      const buffer = Buffer.alloc(stat.size + 1);
      const { bytesRead } = await file.read(buffer);
      if (bytesRead !== stat.size) return null;
      text = buffer.toString("utf8", 0, bytesRead);
    } finally {
      await file.close();
    }
    const models = (JSON.parse(text) as { models?: unknown }).models;
    if (
      !Array.isArray(models) ||
      !models.length ||
      models.some(
        (model) =>
          !model ||
          typeof model !== "object" ||
          Array.isArray(model) ||
          typeof (model as { slug?: unknown }).slug !== "string",
      )
    )
      return null;
    return JSON.stringify({
      models: models.map((model: object) => ({
        ...model,
        multi_agent_version: null,
      })),
    });
  } catch {
    return null;
  }
}

const invalid = () =>
  new DomainError(409, "Codex returned an invalid event stream");
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw invalid();
  return value as Record<string, unknown>;
}

/** The CLI's explanation in an `error` or `turn.failed` event, if it gave one. */
function failureText(event: Record<string, unknown>): string {
  const { message } =
    event.type === "turn.failed"
      ? ((event.error ?? {}) as Record<string, unknown>)
      : event;
  return typeof message === "string" ? message.replaceAll("\0", "").trim() : "";
}

/**
 * Ends the run. The CLI's own words name the cause and the remedy, such as when
 * a usage limit resets, and the chat attributes them to Codex.
 */
function* failed(reported: string, advice: string): Generator<AgentMessage> {
  if (reported) yield { kind: "tool_error", text: reported };
  throw new DomainError(409, reported ? "Codex failed." : advice);
}

/** Only chooses the note in the chat; the run does not depend on this wording. */
const RECONNECTING = /^Reconnecting\b/;

/** A problem that did not end the turn. A reconnection already has its note. */
function* noted(problem: string | null): Generator<AgentMessage> {
  if (problem === null || RECONNECTING.test(problem)) return;
  yield {
    kind: "status",
    text: problem
      ? `Codex reported a problem: ${problem}`
      : "Codex reported a problem without an explanation.",
  };
}

/** Whether an event shows Codex getting on with the turn. */
function continues(event: Record<string, unknown>): boolean {
  const item = event.item as { type?: unknown } | null | undefined;
  return (
    event.type === "turn.completed" ||
    (String(event.type).startsWith("item.") && item?.type !== "error")
  );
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

/**
 * Codex versions whose Edits only tools have been checked (spec 0013, L1.6).
 * A newer CLI can add tools, so it is refused until it has been checked.
 */
const oldestCodexVersion = [0, 177, 1];
const newestCodexVersion = [0, 179, 0];

function compareVersions(a: readonly number[], b: readonly number[]) {
  for (let i = 0; i < 3; i++) {
    const difference = (a[i] ?? 0) - (b[i] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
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
      const reported = match?.slice(1).map(Number);
      if (!reported || compareVersions(reported, oldestCodexVersion) < 0)
        throw new DomainError(
          409,
          `Codex CLI ${oldestCodexVersion.join(".")} or newer is required. Update codex and retry.`,
        );
      if (compareVersions(reported, newestCodexVersion) > 0)
        throw new DomainError(
          409,
          `Codex CLI ${reported.join(".")} is newer than Argent has checked. A new version can add tools that Edits only has not been checked against. Install a Codex CLI from ${oldestCodexVersion.join(".")} to ${newestCodexVersion.join(".")}, or wait for an Argent update, then retry.`,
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
    const catalog = await catalogWithoutSubagents(env.HOME);
    let catalogDirectory: string | null = null;
    let catalogPath: string | null = null;
    if (catalog) {
      try {
        catalogDirectory = await mkdtemp(join(tmpdir(), "argent-codex-"));
        catalogPath = join(catalogDirectory, "models.json");
        await writeFile(catalogPath, catalog, { mode: 0o600, flag: "wx" });
      } catch {
        catalogPath = null;
      }
    }
    const removeCatalog = async () => {
      if (catalogDirectory)
        await rm(catalogDirectory, { recursive: true, force: true }).catch(
          () => {},
        );
    };
    let execution: ReturnType<typeof launchProcess>;
    try {
      signal.throwIfAborted();
      execution = launchProcess(
        command,
        argumentsFor(run, session.started ? session.id : null, catalogPath),
        { cwd: directory, env },
        signal,
        this.options.killGraceMs ?? 3000,
      );
    } catch (error) {
      await removeCatalog();
      throw error;
    }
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
      if (!catalogPath)
        yield {
          kind: "status",
          text: "Codex's model list could not be read, so Codex may offer sub-agents in this turn.",
        };
      let phase: "thread" | "turn" | "active" | "done" = "thread";
      // The CLI's latest problem, until it gets on with the turn.
      let problem: string | null = null;
      for await (const line of eventLines(child.stdout, "Codex", SKIPPABLE)) {
        if (line === SKIPPED) {
          if (phase !== "active") throw invalid();
          yield* noted(problem);
          problem = null;
          yield { kind: "status", text: skippedNote("Codex") };
          continue;
        }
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
        if (phase === "active" && continues(event)) {
          yield* noted(problem);
          problem = null;
        }
        switch (event.type) {
          case "error": {
            // Not the end: the CLI also reports each reconnection this way,
            // then carries on. Only a failed turn or its exit ends the run.
            const next = failureText(event);
            // An error without words must not hide one that has them.
            if (!next && problem) break;
            if (problem && problem !== next) yield* noted(problem);
            if (RECONNECTING.test(next) && !RECONNECTING.test(problem ?? ""))
              yield {
                kind: "status",
                text: "Codex is reconnecting to the model service.",
              };
            problem = next;
            break;
          }
          case "turn.failed":
            yield* failed(
              failureText(event) || (problem ?? ""),
              "Codex failed. Check sign-in, model availability and the selected permissions.",
            );
            break;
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
            // The turn continues, so this is a note, not a failed tool. The
            // CLI's text stays out of Argent's record.
            if (
              phase === "turn" &&
              event.type === "item.completed" &&
              record(event.item).type === "error"
            ) {
              yield {
                kind: "status",
                text: "Codex reported a startup warning, for example a model that differs from earlier in this conversation or is missing from its catalog. Argent does not record the CLI's text.",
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
        yield* failed(
          phase === "done" ? "" : (problem ?? ""),
          "Codex exited without a successful turn. Check the CLI and model availability.",
        );
      yield { kind: "status", text: "Codex finished." };
    } finally {
      await execution.dispose();
      await removeCatalog();
    }
  }
}
