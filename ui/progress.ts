// Progress lines and the next step (spec 0020, "The conversation"). Each
// phase of a turn is one line, and one line after the latest turn says what
// to do next. Every count, time and commit comes from Argent's records:
// run events, the worktree record, the check reading, the publication
// receipt and the workspace flags. Nothing here reads what the agent wrote.
// No DOM.
import type {
  LocalCheckView,
  PublicationStatus,
} from "../src/desktop/contracts.js";
import type { RunEvent, RunView, Workspace } from "../src/domain.js";
import {
  draftNumber,
  failedPhase,
  judgingText,
  type Line,
  type Part,
  type Tone,
} from "./cards.js";

/** A real run's log limit (src/store.ts): beyond it counts are a minimum. */
const LOG_LIMIT = 2000;

const ACTIVE = ["queued", "running", "cancelling"];
const TERMINAL_EVENTS = [
  "run.completed",
  "run.failed",
  "run.cancelled",
  "run.needs_attention",
];

/** "41s", "1m 02s": a duration as the progress lines show it. */
export function elapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}

/** From the run's start to its terminal event, or to now while it works. */
export function runTimes(
  run: RunView,
  events: readonly RunEvent[],
): { start: number; end: number | null } {
  const started = events.find((event) => event.type === "run.started");
  const ended = events.findLast((event) =>
    TERMINAL_EVENTS.includes(event.type),
  );
  return {
    start: started?.createdAt ?? run.createdAt,
    end: ended?.createdAt ?? null,
  };
}

export interface ToolCounts {
  calls: number;
  errors: number;
  /** Bash requests; null when an event lacks the recorded kind. */
  commands: number | null;
  /** The run reached its log limit, so these are a minimum. */
  atLeast: boolean;
}

/**
 * Tool requests the agent's CLI reported, never effects Argent observed.
 * A tool error counts only when it carries the kind of request it answers:
 * an error without one is the CLI's own failure. Runs recorded before the
 * kind existed count every tool error, as they always did.
 */
export function toolCounts(events: readonly RunEvent[]): ToolCounts {
  let calls = 0;
  let errors = 0;
  let commands = 0;
  let unkinded = 0;
  let logs = 0;
  const kinded = events.some(
    (event) =>
      event.type === "agent.log" && typeof event.data.request === "string",
  );
  for (const event of events) {
    if (event.type !== "agent.log") continue;
    logs++;
    const kind = event.data.kind;
    const request = event.data.request;
    if (kind === "tool") {
      calls++;
      if (typeof request !== "string") unkinded++;
      else if (request === "command") commands++;
    } else if (kind === "tool_error" && (!kinded || request !== undefined))
      errors++;
  }
  return {
    calls,
    errors,
    commands: calls && !unkinded ? commands : null,
    atLeast: logs >= LOG_LIMIT,
  };
}

const plural = (count: number, noun: string) =>
  `${count} ${noun}${count === 1 ? "" : "s"}`;

/** The line for the agent run itself, in every state. */
export function runLine(
  run: RunView,
  events: readonly RunEvent[],
  reason: string,
  now: number,
): Line {
  const { start, end } = runTimes(run, events);
  const took = elapsed((end ?? now) - start);
  // An ended run whose terminal event is not read yet: its events are still
  // loading, so its time and counts would be partial. Say only the state.
  if (end === null && !ACTIVE.includes(run.status))
    return run.status === "completed"
      ? { parts: ["Completed"], tone: "silver" }
      : run.status === "failed"
        ? { parts: [`Failed${reason ? ` · ${reason}` : ""}`], tone: "fault" }
        : run.status === "cancelled"
          ? { parts: ["Cancelled"], tone: "silver" }
          : { parts: ["Outcome unknown · needs inspection"], tone: "fault" };
  switch (run.status) {
    case "queued":
      return { parts: ["Queued"], tone: "running", pulse: true };
    case "running":
      return { parts: ["Working ", { clock: took }], tone: "running" };
    case "cancelling":
      return { parts: ["Stopping"], tone: "running" };
    case "completed": {
      const counts = toolCounts(events);
      const least = counts.atLeast ? "at least " : "";
      const parts: Part[] = [
        `Worked ${took} · ${least}${plural(counts.calls, "tool call")}`,
      ];
      if (counts.errors)
        parts.push(` · ${least}${plural(counts.errors, "tool error")}`);
      if (counts.commands)
        parts.push(` · ${least}${plural(counts.commands, "command")}`);
      return { parts, tone: "silver" };
    }
    case "failed":
      return {
        parts: [`Failed after ${took}${reason ? ` · ${reason}` : ""}`],
        tone: "fault",
      };
    case "cancelled":
      return { parts: [`Cancelled after ${took}`], tone: "silver" };
    case "needs_attention":
      return {
        parts: [`Outcome unknown after ${took} · needs inspection`],
        tone: "fault",
      };
  }
}

/** "Argent recorded abc1234 · 5 files · not tested". */
export function recordLine(headSha: string, files: number): Line {
  return {
    parts: [
      "Argent recorded ",
      { commit: headSha },
      ` · ${plural(files, "file")} · not tested`,
    ],
    tone: "silver",
  };
}

/**
 * The latest check, after the turn whose head it checked. Green only while
 * the Evidence card is green, which the caller passes as `evidenceTone`.
 */
export function checkLine(
  check: LocalCheckView,
  evidenceTone: Tone,
  now: number,
): Line {
  const commit = { commit: check.headSha };
  const ran = check.result
    ? check.result.phases.reduce((sum, phase) => sum + phase.durationMs, 0)
    : null;
  const time = ran === null ? "" : ` · ${elapsed(ran)}`;
  switch (check.status) {
    case "queued":
      return {
        parts: [
          "Check queued · ",
          commit,
          " · ",
          { clock: elapsed(now - check.createdAt) },
        ],
        tone: "running",
        pulse: true,
      };
    case "running":
      return {
        parts: [
          "Checks running · ",
          commit,
          " · ",
          { clock: elapsed(now - check.createdAt) },
        ],
        tone: "running",
        pulse: true,
      };
    case "cancelling":
      return { parts: ["Stopping the check · ", commit], tone: "running" };
    case "cancelled":
      return { parts: ["Check cancelled · ", commit, time], tone: "silver" };
    case "needs_attention":
      return {
        parts: ["Check interrupted · ", commit, " · needs inspection"],
        tone: "fault",
      };
  }
  const result = check.result;
  if (!result)
    return {
      parts: ["Check failed before a result · ", commit],
      tone: "fault",
    };
  if (result.outcome === "failed")
    return {
      parts: [
        "Checks failed for ",
        commit,
        ` · ${failedPhase(result.phases)}${time}`,
      ],
      tone: evidenceTone === "fault" ? "fault" : "silver",
    };
  return {
    parts: [
      "Checks passed for ",
      commit,
      ` · ${judgingText(result.judgingChangeCount)}${time}`,
    ],
    tone: evidenceTone === "verified" ? "verified" : "silver",
  };
}

/** The publication receipt, after the turn whose head it published. */
export function publicationLine(receipt: PublicationStatus): Line {
  if (receipt.status === "needs_attention")
    return {
      parts: [
        receipt.phase === "push"
          ? "Branch push outcome unknown · needs inspection"
          : "Draft creation outcome unknown · needs inspection",
      ],
      tone: "attention",
    };
  const number = draftNumber(receipt.url, receipt.repository);
  return {
    parts: [
      number === null ? "Draft opened for " : `Draft #${number} opened for `,
      { commit: receipt.headSha },
    ],
    tone: "silver",
  };
}

/** What the next step asks for: the action is one the window already has. */
export type NextAction =
  "reconcile" | "checks" | "publication" | "commands" | "review" | null;

export interface NextStep {
  parts: Part[];
  action: NextAction;
}

export interface NextInput {
  workspace: Workspace;
  /** Newest first, as the window holds them. */
  runs: readonly RunView[];
  /** The newest completed turn's worktree record, if this window has it. */
  turn: { headSha: string; files: number } | null;
  /** The latest head (spec 0020, "Words used here"). */
  head: string | null;
  /** Undefined until the first reading in this window. */
  check: LocalCheckView | null | undefined;
  receipt: PublicationStatus | null | undefined;
  /** Whether the base commit's commands are approved; undefined if unread. */
  approved: boolean | undefined;
}

/**
 * The next step after the latest turn: the first matching row of the spec's
 * table, or null when the progress line already shows the work or nothing
 * is known yet. It names commits only, never the agent's words.
 */
export function nextStep(input: NextInput): NextStep | null {
  const { workspace, runs, check, receipt } = input;
  const latest = runs.find((run) => !run.simulation);
  if (!latest || workspace.archiveStatus === "archived") return null;
  const next = (action: NextAction, ...parts: Part[]): NextStep => ({
    parts,
    action,
  });
  if (runs.some((run) => run.status === "needs_attention"))
    return next("reconcile", "Check what happened before continuing");
  if (check?.status === "needs_attention")
    return next("checks", "Check what happened before continuing");
  if (workspace.commitNeedsAttention)
    return next(null, "Inspect the commit outcome");
  if (receipt?.status === "needs_attention")
    return next("publication", "Inspect the publication outcome");
  if (workspace.archiveStatus === "needs_attention")
    return next(null, "Inspect the archive outcome");
  if (
    runs.some((run) => ACTIVE.includes(run.status)) ||
    (check && ACTIVE.includes(check.status))
  )
    return null;
  if (latest.status === "failed" || latest.status === "cancelled")
    return next(null, "Send a follow-up or a new task");
  const head = input.head;
  if (
    input.turn &&
    input.turn.files > 0 &&
    input.turn.headSha === workspace.local?.baseSha &&
    head === input.turn.headSha
  )
    return next(null, "Commit the changes to check them");
  if (input.approved === false)
    return next("commands", "Approve the commands in Commands");
  if (check === undefined || receipt === undefined || !head) return null;
  if (check === null || (check.headSha !== head && check.freshness !== "stale"))
    return next("review", "Review ", { commit: head }, " for checks");
  const passed = check.result?.outcome === "passed";
  if (check.freshness === "current" && !passed)
    return next(
      "checks",
      "Read the failed phase in Checks, then send a follow-up",
    );
  if (check.freshness !== "current")
    return next("review", "Review ", { commit: head }, " for checks");
  if (!receipt)
    return next("review", "Open a draft pull request for ", {
      commit: check.headSha,
    });
  if (receipt.headSha !== head)
    return next(
      "publication",
      "The draft shows ",
      { commit: receipt.headSha },
      "; the workspace is at ",
      { commit: head },
    );
  return next("publication", "Review the draft on GitHub; merging is yours");
}
