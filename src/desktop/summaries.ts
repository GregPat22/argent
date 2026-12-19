// The desktop bridge's view of workspace summaries (spec 0020, "The attention
// rule"). The renderer receives only fields it can state as records: every
// value is checked here, and anything unexpected refuses the whole reply.
import { GIT_OBJECT_ID, DomainError, type RunStatus } from "../domain.js";
import { githubRepository, isPublicationUrl } from "../publication-record.js";
import type {
  SummaryAgentRun,
  SummaryCheck,
  SummaryPublication,
  WorkspaceSummary,
} from "../workspace-summary.js";
import { SUMMARY_LIMIT } from "../workspace-summary.js";
import { WORKSPACE_ID } from "./command-configuration.js";

export type {
  SummaryAgentRun,
  SummaryCheck,
  SummaryPublication,
  WorkspaceSummary,
} from "../workspace-summary.js";
export { SUMMARY_LIMIT } from "../workspace-summary.js";

const STATUSES: readonly RunStatus[] = [
  "queued",
  "running",
  "cancelling",
  "completed",
  "failed",
  "cancelled",
  "needs_attention",
];
const ACTIVE: readonly RunStatus[] = ["queued", "running", "cancelling"];

const invalid = () => new DomainError(502, "Invalid workspace summary");
const matches = (value: unknown, pattern: RegExp): value is string =>
  typeof value === "string" && pattern.exec(value)?.[0] === value;
const time = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const status = (value: unknown): value is RunStatus =>
  STATUSES.includes(value as RunStatus);
/** Exactly these keys, so nothing unlisted reaches the renderer. */
const shaped = (value: unknown, keys: readonly string[]): boolean =>
  !!value &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  Object.keys(value).length === keys.length &&
  keys.every((key) => Object.hasOwn(value, key));

/** An end time exists exactly when the run is terminal. */
const ended = (state: RunStatus, value: unknown): value is number | null =>
  ACTIVE.includes(state) ? value === null : time(value);

function agent(value: unknown): SummaryAgentRun | null {
  if (value === null) return null;
  const run = value as SummaryAgentRun;
  if (
    !shaped(value, [
      "id",
      "status",
      "createdAt",
      "endedAt",
      "headSha",
      ...(run?.awaitingPermission === true && run.status === "running"
        ? ["awaitingPermission"]
        : []),
    ]) ||
    !matches(run.id, WORKSPACE_ID) ||
    !status(run.status) ||
    !time(run.createdAt) ||
    !ended(run.status, run.endedAt) ||
    !(
      run.headSha === null ||
      (run.status === "completed" && matches(run.headSha, GIT_OBJECT_ID))
    )
  )
    throw invalid();
  return { ...run };
}

function check(value: unknown): SummaryCheck | null {
  if (value === null) return null;
  const run = value as SummaryCheck;
  if (
    !shaped(value, ["id", "status", "outcome", "headSha", "endedAt"]) ||
    !matches(run.id, WORKSPACE_ID) ||
    !status(run.status) ||
    !matches(run.headSha, GIT_OBJECT_ID) ||
    !ended(run.status, run.endedAt) ||
    !(
      run.outcome === null ||
      ((run.outcome === "passed" || run.outcome === "failed") &&
        !ACTIVE.includes(run.status))
    )
  )
    throw invalid();
  return { ...run };
}

function publication(value: unknown): SummaryPublication | null {
  if (value === null) return null;
  const receipt = value as SummaryPublication;
  if (
    !shaped(value, [
      "status",
      "phase",
      "headSha",
      "url",
      "repository",
      "recordedAt",
    ]) ||
    !githubRepository(receipt.repository) ||
    !matches(receipt.headSha, GIT_OBJECT_ID) ||
    !time(receipt.recordedAt)
  )
    throw invalid();
  const published =
    receipt.status === "published" &&
    receipt.phase === "complete" &&
    isPublicationUrl(receipt.url, receipt.repository);
  const uncertain =
    receipt.status === "needs_attention" &&
    (receipt.phase === "push" || receipt.phase === "draft") &&
    receipt.url === null;
  if (!published && !uncertain) throw invalid();
  return { ...receipt };
}

/** The ids a renderer may ask about: distinct workspace identifiers. */
export function summaryIds(value: unknown): string[] {
  if (
    !Array.isArray(value) ||
    value.length > SUMMARY_LIMIT ||
    !value.every((id) => matches(id, WORKSPACE_ID)) ||
    new Set(value).size !== value.length
  )
    throw new DomainError(400, "Expected up to 100 workspace identifiers");
  return value as string[];
}

/** One summary per requested id, in the requested order. */
export function validateWorkspaceSummaries(
  value: unknown,
  ids: readonly string[],
): WorkspaceSummary[] {
  const items = (value as { items?: unknown } | null)?.items;
  if (
    !shaped(value, ["items"]) ||
    !Array.isArray(items) ||
    items.length !== ids.length
  )
    throw invalid();
  return items.map((item, index) => {
    const summary = item as WorkspaceSummary;
    if (
      !shaped(item, ["kind", "workspaceId", "agent", "check", "publication"]) ||
      summary.kind !== "workspace-summary" ||
      summary.workspaceId !== ids[index]
    )
      throw invalid();
    return {
      kind: "workspace-summary",
      workspaceId: summary.workspaceId,
      agent: agent(summary.agent),
      check: check(summary.check),
      publication: publication(summary.publication),
    };
  });
}
