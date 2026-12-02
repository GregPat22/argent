// The desktop bridge's checks of the roadmap card's replies (spec 0020,
// "Roadmap file rules"). Every field has exactly the expected shape or the
// whole reply is refused. The file's text is display data, never markup,
// never an instruction and never evidence.
import { DomainError } from "../domain.js";
import {
  ROADMAP_LIMITS,
  ROADMAP_SUGGESTION,
  roadmapName,
  type RoadmapCandidates,
  type RoadmapReading,
} from "../roadmap-file.js";

const SHA = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const REFUSALS = ["too-large", "not-utf8", "link", "submodule", "directory"];

const object = (item: unknown): item is Record<string, unknown> =>
  !!item && typeof item === "object" && !Array.isArray(item);
const exactly = (
  item: unknown,
  keys: string[],
): item is Record<string, unknown> =>
  object(item) &&
  Object.keys(item).length === keys.length &&
  keys.every((key) => Object.hasOwn(item, key));
const count = (item: unknown, max: number): item is number =>
  typeof item === "number" &&
  Number.isSafeInteger(item) &&
  item >= 0 &&
  item <= max;

export function validateRoadmapReading(
  value: unknown,
  workspaceId: string,
): RoadmapReading {
  const invalid = () =>
    new DomainError(
      502,
      "The service returned an invalid roadmap reading. Retry to read it again.",
    );
  if (
    !exactly(value, [
      "kind",
      "workspaceId",
      "baseSha",
      "choice",
      "suggestion",
      "file",
      "checked",
    ]) ||
    value.kind !== "workspace-roadmap" ||
    value.workspaceId !== workspaceId ||
    typeof value.baseSha !== "string" ||
    !SHA.test(value.baseSha) ||
    value.checked !== false
  )
    throw invalid();
  const { choice, suggestion, file } = value;
  if (choice === null) {
    if (
      file !== null ||
      (suggestion !== null && suggestion !== ROADMAP_SUGGESTION)
    )
      throw invalid();
    return value as unknown as RoadmapReading;
  }
  if (
    !exactly(choice, ["path", "chosenAt"]) ||
    !roadmapName(choice.path) ||
    !count(choice.chosenAt, Number.MAX_SAFE_INTEGER) ||
    suggestion !== null ||
    !object(file) ||
    file.path !== choice.path
  )
    throw invalid();
  if (file.state === "absent") {
    if (!exactly(file, ["path", "state"])) throw invalid();
  } else if (file.state === "refused") {
    if (
      !exactly(file, ["path", "state", "reason"]) ||
      typeof file.reason !== "string" ||
      !REFUSALS.includes(file.reason)
    )
      throw invalid();
  } else if (
    file.state !== "read" ||
    !exactly(file, ["path", "state", "text"]) ||
    typeof file.text !== "string" ||
    Buffer.byteLength(file.text) > ROADMAP_LIMITS.fileBytes
  )
    throw invalid();
  return value as unknown as RoadmapReading;
}

export function validateRoadmapCandidates(
  value: unknown,
  workspaceId: string,
): RoadmapCandidates {
  const invalid = () =>
    new DomainError(
      502,
      "The service returned an invalid file listing. Try again.",
    );
  if (
    !exactly(value, [
      "kind",
      "workspaceId",
      "baseSha",
      "entries",
      "truncated",
    ]) ||
    value.kind !== "roadmap-candidates" ||
    value.workspaceId !== workspaceId ||
    typeof value.baseSha !== "string" ||
    !SHA.test(value.baseSha) ||
    typeof value.truncated !== "boolean" ||
    !Array.isArray(value.entries) ||
    value.entries.length > ROADMAP_LIMITS.entries
  )
    throw invalid();
  const paths = new Set<string>();
  for (const entry of value.entries as unknown[]) {
    if (
      !exactly(entry, ["path", "size"]) ||
      !roadmapName(entry.path) ||
      paths.has(entry.path) ||
      !count(entry.size, ROADMAP_LIMITS.fileBytes)
    )
      throw invalid();
    paths.add(entry.path);
  }
  return value as unknown as RoadmapCandidates;
}

/**
 * The paths this window was offered for each workspace: the last validated
 * listing and the suggestion of the last validated reading. A choice the
 * renderer sends must be one of them; the service checks it again against
 * its own listing.
 */
export class RoadmapOffers {
  private readonly offered = new Map<
    string,
    { listed: Set<string>; suggested: string | null }
  >();

  /** A new listing replaces the one before it. */
  listed(candidates: RoadmapCandidates): void {
    this.offer(candidates.workspaceId).listed = new Set(
      candidates.entries.map((entry) => entry.path),
    );
  }

  /** A new reading replaces the suggestion before it. */
  read(reading: RoadmapReading): void {
    this.offer(reading.workspaceId).suggested = reading.suggestion;
  }

  allows(workspaceId: string, path: unknown): path is string {
    const offer = this.offered.get(workspaceId);
    return (
      roadmapName(path) &&
      !!offer &&
      (offer.suggested === path || offer.listed.has(path))
    );
  }

  private offer(workspaceId: string) {
    let offer = this.offered.get(workspaceId);
    if (!offer) {
      // A bounded memory: a window offers a few listings, never thousands.
      if (this.offered.size >= 100)
        this.offered.delete(this.offered.keys().next().value!);
      offer = { listed: new Set(), suggested: null };
      this.offered.set(workspaceId, offer);
    }
    return offer;
  }
}
