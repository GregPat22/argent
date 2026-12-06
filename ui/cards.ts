// The cockpit's cards as pure views over records (spec 0020, "Cards"). Every
// glance line here is one row of the spec's tables, built only from what
// Argent recorded or read: never from anything the agent wrote. No DOM.
import type {
  LocalCheckView,
  PublicationStatus,
} from "../src/desktop/contracts.js";
import type { CheckPhase } from "../src/local-checks.js";
import { displayText, plural } from "./model.js";

/** Hue appears only when it reports state; green means verified. */
export type Tone = "silver" | "running" | "verified" | "attention" | "fault";
export type HallmarkState = "struck" | "worn" | "absent";

/**
 * A glance line in pieces: plain text, a commit shown short (its full value
 * stays available), a clock that swaps in place without a transition, a
 * repository file name in the code face, or text as written in a repository
 * file. The last two are untrusted: they are shown with visible escapes.
 */
export type Part =
  | string
  | { commit: string }
  | { clock: string }
  | { file: string }
  | { written: string };

/** One notch of the roadmap's progress track. */
export interface Notch {
  state: "done" | "now" | "open";
  /** The item changed on this branch: a short underline. */
  changed: boolean;
}
export interface Track {
  /** One per item up to 24; null beyond, where the text says "9 of 31". */
  notches: Notch[] | null;
  done: number;
  total: number;
}

export interface Line {
  parts: Part[];
  tone: Tone;
  /** Queued or running: the tone dot pulses. */
  pulse?: true;
  /** The Evidence card's assay mark. */
  hallmark?: HallmarkState;
  /** A refused reading: the expanded card offers Retry. */
  retry?: true;
  /** The roadmap's progress track, drawn before the text. */
  track?: Track;
}

export const shortCommit = (sha: string): string => sha.slice(0, 7);

/** The line as plain text, for accessible names and tests. */
export function lineText(parts: readonly Part[]): string {
  return parts
    .map((part) =>
      typeof part === "string"
        ? part
        : "commit" in part
          ? shortCommit(part.commit)
          : "clock" in part
            ? part.clock
            : displayText("file" in part ? part.file : part.written),
    )
    .join("");
}

/** What a transition compares: a clock that advances is not a new line. */
export function lineKey(line: Line): string {
  return `${line.tone}|${line.hallmark ?? ""}|${line.track ? JSON.stringify(line.track) : ""}|${JSON.stringify(
    line.parts.map((part) =>
      typeof part === "string"
        ? part
        : "commit" in part
          ? `@${part.commit}`
          : "clock" in part
            ? "#"
            : part,
    ),
  )}`;
}

/** The line as a sentence for a screen reader: separators become commas. */
export function spoken(parts: readonly Part[], track?: Track): string {
  const count = track ? `${track.done} of ${track.total} checked, ` : "";
  return count + lineText(parts).replaceAll(" · ", ", ");
}

/** Where the latest head was recorded or read. */
export type HeadSource =
  "turn" | "changes" | "check" | "commit" | "publication";
export interface Head {
  sha: string;
  /** When Argent recorded or read it, in this window's clock. */
  at: number;
  source: HeadSource;
}

/**
 * The latest head (spec 0020, "Words used here"): the newest by time of the
 * turn record, a changes reading, a current check reading, a commit made
 * through Argent in this window and the publication receipt, at the time the
 * service recorded the publication. A stale check reading says nothing about
 * the head, so callers pass a check head only for a current reading.
 */
export function latestHead(
  heads: readonly (Head | null | undefined)[],
): Head | null {
  let newest: Head | null = null;
  for (const head of heads)
    if (head && (!newest || head.at >= newest.at)) newest = head;
  return newest;
}

export function headSourceText(head: Head, clock: (at: number) => string) {
  switch (head.source) {
    case "turn":
      return "recorded at the end of the latest turn";
    case "changes":
      return `read from the worktree at ${clock(head.at)}`;
    case "check":
      return `matched by the check reading at ${clock(head.at)}`;
    case "commit":
      return `committed through Argent at ${clock(head.at)}`;
    case "publication":
      return `pushed for the draft at ${clock(head.at)}`;
  }
}

/* ---------- Changes ---------- */

export interface ChangesSummary {
  files: number;
  added: number;
  removed: number;
  headSha: string;
  baseSha: string;
  at: number;
}
export interface ChangesInput {
  archived: boolean;
  /** The newest completed turn's worktree record. */
  turn: { sha: string; files: number; at: number } | null;
  /** The latest changes reading in this window. */
  reading: ChangesSummary | null;
  /** The latest reading the service refused, with its reason. */
  refused: { reason: string; at: number } | null;
  head: Head | null;
  baseSha: string;
}

export function changesLine(input: ChangesInput): Line {
  const silver = (...parts: Part[]): Line => ({ parts, tone: "silver" });
  if (input.archived)
    return input.head
      ? silver("Archived · branch kept at ", { commit: input.head.sha })
      : silver("Archived · branch kept, no commit recorded");
  const reading = input.reading;
  const turn = input.turn;
  const refused = input.refused;
  if (
    refused &&
    (!reading || refused.at > reading.at) &&
    (!turn || refused.at > turn.at)
  )
    return { parts: [refused.reason], tone: "silver", retry: true };
  if (reading && (!turn || reading.at > turn.at))
    return reading.files
      ? silver(
          `${plural(reading.files, "file")} · +${reading.added} −${reading.removed}`,
        )
      : silver("No changes against base ", { commit: reading.baseSha });
  if (turn)
    return silver(
      `${plural(turn.files, "file")} at `,
      { commit: turn.sha },
      " · recorded at turn end",
    );
  return silver("No changes recorded yet");
}

/* ---------- Evidence ---------- */

export interface EvidenceInput {
  /** Undefined until the first reading in this window. */
  check: LocalCheckView | null | undefined;
  /** When that reading was requested. */
  readAt: number;
  /** The reason the first reading failed, while none has succeeded. */
  error: string;
  /** An agent turn is queued, running or stopping in this workspace. */
  working: boolean;
  head: Head | null;
  now: number;
}

/** Elapsed time as minutes and two-digit seconds: "1m 02s". */
export function elapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}

/** A phase's recorded outcome: "exited 1", "timed out". */
export function phaseOutcome(phase: CheckPhase): string {
  switch (phase.outcome) {
    case "exited":
      return `exited ${phase.exitCode}`;
    case "timed_out":
      return "timed out";
    case "output_limit":
      return "hit the output limit";
    case "signaled":
      return `ended by ${phase.signal}`;
  }
}

/** The first phase that did not exit zero, with its recorded outcome. */
export function failedPhase(phases: readonly CheckPhase[]): string {
  const phase = phases.find(
    (item) => item.outcome !== "exited" || item.exitCode !== 0,
  );
  return phase
    ? `${phase.action} ${phaseOutcome(phase)}`
    : "no failed phase recorded";
}

export function judgingText(count: number | undefined): string {
  return count === undefined
    ? "judging changes not recorded"
    : plural(count, "judging change");
}

export function evidenceLine(input: EvidenceInput): Line {
  const { check } = input;
  const line = (
    tone: Tone,
    hallmark: HallmarkState,
    ...parts: Part[]
  ): Line => ({ parts, tone, hallmark });
  if (check === undefined)
    return line(
      "silver",
      "absent",
      input.working
        ? "Not read while the agent works · read when its turn ends"
        : input.error || "Reading the latest check…",
    );
  if (check === null)
    return input.head
      ? line("silver", "absent", "No check recorded for ", {
          commit: input.head.sha,
        })
      : line("silver", "absent", "No commit recorded yet");
  const commit = { commit: check.headSha };
  const clock = { clock: elapsed(input.now - check.createdAt) };
  switch (check.status) {
    case "queued":
      return {
        ...line("running", "absent", "Check queued · ", commit, " · ", clock),
        pulse: true,
      };
    case "running":
      return {
        ...line("running", "absent", "Checks running · ", commit, " · ", clock),
        pulse: true,
      };
    case "cancelling":
      return line("running", "absent", "Stopping the check · ", commit);
    case "cancelled":
      return line("silver", "absent", "Check cancelled · ", commit);
    case "needs_attention":
      return line(
        "fault",
        "absent",
        "Check interrupted · ",
        commit,
        " · needs inspection",
      );
  }
  const result = check.result;
  if (!result)
    return line("fault", "absent", "Check failed before a result · ", commit);
  const passed = result.outcome === "passed";
  // While the agent works, the last reading cannot say whether the files
  // still match, and Argent does not read: no green until the turn ends.
  if (input.working)
    return line(
      "silver",
      passed ? "worn" : "absent",
      passed ? "Passed on " : "Failed on ",
      commit,
      " · read before this turn",
    );
  if (check.freshness === "current")
    return passed
      ? line(
          "verified",
          "struck",
          "Passed for ",
          commit,
          ` · ${judgingText(result.judgingChangeCount)}`,
        )
      : line(
          "fault",
          "absent",
          "Failed for ",
          commit,
          ` · ${failedPhase(result.phases)}`,
        );
  if (check.freshness === "stale") {
    const head = input.head;
    const moved =
      !!head &&
      ((head.source === "commit" && head.at >= input.readAt) ||
        ((head.source === "turn" || head.source === "changes") &&
          head.at > input.readAt)) &&
      head.sha !== check.headSha;
    return line(
      "silver",
      passed ? "worn" : "absent",
      passed ? "Stale · passed on " : "Stale · failed on ",
      commit,
      ...(moved ? [", workspace at ", { commit: head.sha }] : []),
    );
  }
  return line(
    "silver",
    "absent",
    passed ? "Passed on " : "Failed on ",
    commit,
    " · freshness not read",
  );
}

/**
 * The narrow-window chip: the Evidence outcome and commit only, such as
 * "Passed · abc1234". The full line stays its accessible name.
 */
export function chipLine(input: EvidenceInput): Line {
  const full = evidenceLine(input);
  const check = input.check;
  const commit = (sha: string): Part[] => [" · ", { commit: sha }];
  const parts = ((): Part[] => {
    if (check === undefined) return ["Evidence"];
    if (check === null)
      return input.head
        ? ["No check", ...commit(input.head.sha)]
        : ["No commit yet"];
    const outcome =
      check.status === "queued"
        ? "Queued"
        : check.status === "running"
          ? "Running"
          : check.status === "cancelling"
            ? "Stopping"
            : check.status === "cancelled"
              ? "Cancelled"
              : check.status === "needs_attention"
                ? "Interrupted"
                : !check.result
                  ? "Failed"
                  : !input.working && check.freshness === "stale"
                    ? "Stale"
                    : check.result.outcome === "passed"
                      ? "Passed"
                      : "Failed";
    return [outcome, ...commit(check.headSha)];
  })();
  return { ...full, parts };
}

/** The hallmark's accessible name, built from the same records. */
export function hallmarkName(
  input: EvidenceInput,
  clock: (at: number) => string,
): string {
  const line = evidenceLine(input);
  const check = input.check;
  if (!check || line.hallmark === "absent" || !line.hallmark) return "";
  const commit = shortCommit(check.headSha);
  if (line.hallmark === "struck")
    return `Hallmark: checks passed for ${commit}, matching the reading at ${clock(input.readAt)}`;
  return input.working
    ? `Worn hallmark: checks passed on ${commit}, read before this agent turn`
    : `Worn hallmark: checks passed on ${commit}, no longer matching the reading at ${clock(input.readAt)}`;
}

/* ---------- Pull request ---------- */

/**
 * The draft's number from its recorded URL, by the same rule as the
 * service's `publicationNumber`: a GitHub pull request URL of the recorded
 * repository with a positive 32-bit number. Anything else gives null.
 */
export function draftNumber(
  url: string | null,
  repository: string,
): number | null {
  if (
    typeof url !== "string" ||
    !/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?\/[A-Za-z0-9._-]{1,100}$/.test(
      repository,
    ) ||
    [".", ".."].includes(repository.split("/")[1]!) ||
    /\.git$/i.test(repository)
  )
    return null;
  const prefix = `https://github.com/${repository}/pull/`;
  if (!url.startsWith(prefix)) return null;
  const suffix = url.slice(prefix.length);
  if (!/^[1-9][0-9]{0,9}$/.test(suffix)) return null;
  const number = Number(suffix);
  return number <= 0x7fffffff ? number : null;
}

export interface PullRequestInput {
  /** Undefined until the first reading in this window. */
  receipt: PublicationStatus | null | undefined;
  error: string;
  head: Head | null;
}

export function pullRequestLine(input: PullRequestInput): Line {
  const { receipt } = input;
  if (receipt === undefined)
    return {
      parts: [input.error || "Reading the publication record…"],
      tone: "silver",
    };
  if (receipt === null) return { parts: ["No draft"], tone: "silver" };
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
  const label = number === null ? "Draft" : `Draft #${number}`;
  const head = input.head;
  // A draft is never green: a pull request is not evidence.
  if (head && head.sha !== receipt.headSha)
    return {
      parts: [
        `${label} shows `,
        { commit: receipt.headSha },
        " · workspace at ",
        { commit: head.sha },
      ],
      tone: "attention",
    };
  return {
    parts: [`${label} · `, { commit: receipt.headSha }],
    tone: "silver",
  };
}
