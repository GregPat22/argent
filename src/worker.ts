import type {
  AgentAdapter,
  AgentMessage,
  ExecutionAdapters,
  ToolRequest,
  WorkspaceAdapter,
} from "./adapters.js";
import {
  DomainError,
  LOG_CHARACTERS,
  UncertainExecutionError,
} from "./domain.js";
import { Store } from "./store.js";

export class Worker {
  constructor(
    private readonly store: Store,
    private readonly workspaces: WorkspaceAdapter,
    private readonly agent: AgentAdapter,
    private readonly leaseMs = 5000,
    // Real local execution is opt-in: without it, local-worktree runs fail safely.
    private readonly local?: ExecutionAdapters,
  ) {}

  async tick(shutdown?: AbortSignal): Promise<boolean> {
    this.store.reconcile();
    if (shutdown?.aborted) return false;
    const run = this.store.claim(this.leaseMs);
    if (!run) return false;
    const token = run.leaseToken!;
    const controller = new AbortController();
    const stop = () => controller.abort("worker_shutdown");
    shutdown?.addEventListener("abort", stop, { once: true });
    const deadline = setTimeout(
      () => controller.abort("runtime_exceeded"),
      Math.max(0, run.deadlineAt! - Date.now()),
    );
    const heartbeat = setInterval(
      () => {
        try {
          const current = this.store.heartbeat(run.id, token, this.leaseMs);
          if (current.status === "cancelling")
            controller.abort("user_cancelled");
        } catch {
          controller.abort("lease_lost");
        }
      },
      Math.max(20, Math.floor(this.leaseMs / 4)),
    );

    try {
      this.store.requireAgentRun(run.id);
      const workspace = this.store.getWorkspace(run.workspaceId);
      const real = workspace.provider === "local-worktree";
      if (real && !this.local)
        throw new DomainError(409, "local_execution_not_configured");
      const adapters = real
        ? this.local!
        : { workspace: this.workspaces, agent: this.agent };
      if (real && workspace.agent !== run.agent)
        throw new DomainError(409, "Agent mismatch");
      const agent = run.agent === "codex" ? this.local?.codex : adapters.agent;
      if (!agent) throw new DomainError(409, "Codex is not configured");
      const directory = await adapters.workspace.prepare(
        workspace,
        controller.signal,
      );
      controller.signal.throwIfAborted();
      const iterator = agent
        .execute(run, directory, controller.signal)
        [Symbol.asyncIterator]();
      let reportedModel: string | undefined;
      try {
        for (;;) {
          const next = await iterator.next();
          if (next.done) break;
          controller.signal.throwIfAborted();
          if (
            real &&
            typeof next.value !== "string" &&
            next.value.kind === "status" &&
            next.value.cliModel
          )
            reportedModel = next.value.cliModel;
          const line = normalize(next.value, real);
          this.store.appendLog(
            run.id,
            token,
            line.text,
            undefined,
            line.kind,
            line.request,
            line.cut,
          );
        }
      } finally {
        // Explicitly await cleanup: for-await preserves a consumer error over
        // an IteratorClose error, which can hide unconfirmed process termination.
        await iterator.return?.();
      }
      controller.signal.throwIfAborted();
      const current = this.store.getRun(run.id);
      if (current.status === "cancelling") {
        this.store.finish(run.id, token, "cancelled", {
          reason: "user_cancelled",
        });
      } else {
        const evidence = await adapters.workspace.verify(
          directory,
          run,
          controller.signal,
        );
        controller.signal.throwIfAborted();
        this.store.finish(
          run.id,
          token,
          "completed",
          {
            outcome: real ? "worktree_recorded" : "simulation_passed",
            ...(reportedModel ? { reportedModel } : {}),
          },
          evidence,
        );
      }
    } catch (error) {
      const current = this.store.getRun(run.id);
      // A lost worker cannot assert an outcome. Reconciliation will mark uncertainty.
      if (
        current.leaseToken === token &&
        (current.leaseExpiresAt ?? 0) > Date.now() &&
        ["running", "cancelling"].includes(current.status)
      ) {
        const reason: unknown = controller.signal.reason;
        const status =
          error instanceof UncertainExecutionError ||
          reason === "worker_shutdown" ||
          reason === "lease_lost"
            ? "needs_attention"
            : current.status === "cancelling"
              ? "cancelled"
              : "failed";
        this.store.finish(run.id, token, status, {
          reason:
            error instanceof UncertainExecutionError
              ? error.message
              : typeof reason === "string"
                ? reason
                : error instanceof DomainError
                  ? error.message
                  : "adapter_or_verification_failed",
        });
      }
    } finally {
      clearInterval(heartbeat);
      clearTimeout(deadline);
      shutdown?.removeEventListener("abort", stop);
    }
    return true;
  }
}

function normalize(
  message: AgentMessage,
  real: boolean,
): {
  kind: "text" | "tool" | "tool_error" | "status";
  text: string;
  request?: ToolRequest;
  cut: boolean;
} {
  const line =
    typeof message === "string"
      ? { kind: "text" as const, text: message }
      : message;
  // Keep the run moving: an over-long agent line is cut, not fatal. A cut
  // reply is marked, so the chat can say that Argent does not have the rest.
  const reply = real && line.kind === "text";
  const max = reply ? LOG_CHARACTERS.reply : LOG_CHARACTERS.line;
  const written = line.text.replaceAll("\0", "");
  const clean = written.trim() ? written : "(empty)";
  const cut = clean.length > max;
  let text = clean;
  if (cut) {
    const end = max - 1;
    // Never leave half of a character that takes two code units.
    text = `${clean.slice(0, /[\uD800-\uDBFF]/.test(clean[end - 1]!) ? end - 1 : end)}…`;
  }
  return {
    kind: line.kind,
    text,
    ...(line.request ? { request: line.request } : {}),
    cut: cut && reply,
  };
}
