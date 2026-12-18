import {
  inspectFile,
  mapWantsChanges,
  openProjectMap,
  renderProjectMap,
  wireProjectMap,
} from "./project-map.js";
import { agentName } from "./agent.js";
// The card column (spec 0020, "Cards"): Roadmap, Changes, Evidence and Pull
// request, in that order, each folded to one line from a record Argent holds. The
// layout stays still; only text and tone change, at the moments Argent
// records or reads something new. No card shows anything the agent wrote.
import type {
  PublicationStatus,
  RoadmapCandidates,
  RoadmapReading,
} from "../src/desktop/contracts.js";
import type { WorktreeEvidence } from "../src/domain.js";
import { actions, api } from "./actions.js";
import {
  changesLine,
  chipLine,
  evidenceLine,
  failedPhase,
  hallmarkName,
  headSourceText,
  judgingText,
  latestHead,
  lineKey,
  lineText,
  phaseOutcome,
  pullRequestLine,
  shortCommit,
  spoken,
  type EvidenceInput,
  type Head,
  type Line,
  type Part,
} from "./cards.js";
import { openCandidateReview } from "./candidate.js";
import {
  changedFile,
  changeFileButton,
  changesDocked,
  changesView,
  openChangesAt,
  retryChanges,
} from "./changes.js";
import { checkReading, openChecks } from "./checks.js";
import {
  branchSide,
  inline,
  nowAndNext,
  roadmapView,
  type ComparedItem,
  type RoadmapView,
} from "./roadmap.js";
import { needingYou, type Attention } from "./attention.js";
import { checkLine, publicationLine } from "./progress.js";
import type { Workspace } from "../src/domain.js";
import { byId, h, icon, setAttr, setClass, setText, show } from "./dom.js";
import { hallmarkArt } from "./hallmark.js";
import {
  clock,
  displayText,
  duration,
  isLocal,
  isWorking,
  plural,
  readableError,
  rowLabel,
} from "./model.js";
import { openPublicationStatus } from "./publication.js";
import { currentWorkspace, state, turnRecord } from "./state.js";

type CardKey = "roadmap" | "changes" | "evidence" | "publication" | "needs";
const CARDS: readonly CardKey[] = [
  "roadmap",
  "changes",
  "evidence",
  "publication",
  "needs",
];
/** The cards that fold into the strip above the docked diff. */
type StripKey = Exclude<CardKey, "roadmap" | "changes">;
const STRIP: readonly StripKey[] = ["evidence", "publication", "needs"];
const TITLES: Record<CardKey, string> = {
  roadmap: "Roadmap",
  changes: "Changes",
  evidence: "Evidence",
  publication: "Pull request",
  needs: "Needs you",
};

/** Expanded cards stay expanded across workspace switches for the window's life. */
const expanded = new Set<CardKey>();
/** A card opened from the folded strip, over the docked diff. */
let overlay: CardKey | "" = "";
/** Below 1,100 px the cards open as a popover from the header chip. */
let popped = false;
/** The workspace the cards last showed: a switch is not a change to animate. */
let shownFor = "";

/* ---------- Records this window holds ---------- */

const receipts = new Map<string, PublicationStatus | null>();
const receiptErrors = new Map<string, string>();
let receiptFor = "";
let receiptTurns = "";
let receiptVersion = 0;

/** Roadmap readings, read once per workspace and window (spec 0020, "Reading it"). */
const roadmaps = new Map<string, RoadmapReading>();
const roadmapErrors = new Map<string, string>();
const roadmapAsked = new Set<string>();
/** The newest request per workspace: an older reply is dropped. */
const roadmapVersions = new Map<string, number>();
/** The listing Choose… shows, while its dialog is open. */
let listing: {
  workspaceId: string;
  value?: RoadmapCandidates;
  error?: string;
} | null = null;

/** Check results this window has already seen struck. */
const struckSeen = new Set<string>();
/** The workspace in view has had an evidence reading since it was opened. */
let observed = "";

/** Lines currently drawn, by element id, and their clock spans. */
const drawn = new Map<string, string>();
const clocks = new Map<string, HTMLElement>();
const bodies = new Map<CardKey, string>();

function motion(): boolean {
  return (
    typeof matchMedia === "function" &&
    !matchMedia("(prefers-reduced-motion: reduce)").matches &&
    !document.hidden
  );
}
/**
 * Whether an element can show motion now. An animation on an element that
 * is not displayed (the chip in a wide window, the cards behind a closed
 * popover) never ends, so such an element changes without one.
 */
function moving(target: HTMLElement): boolean {
  return (
    motion() &&
    typeof target.checkVisibility === "function" &&
    target.checkVisibility()
  );
}
function narrow(): boolean {
  return (
    typeof matchMedia === "function" &&
    matchMedia("(max-width: 1099px)").matches
  );
}

/* ---------- Heads ---------- */

/** The newest completed turn's worktree record, if this window has it. */
function turnEvidence(): { evidence: WorktreeEvidence; at: number } | null {
  for (const run of state.runs) {
    if (run.status !== "completed" || run.simulation) continue;
    const evidence = turnRecord(run.id).artifact?.evidence;
    return evidence?.kind === "worktree-record"
      ? { evidence, at: run.createdAt }
      : null;
  }
  return null;
}

function heads(): { head: Head | null; turn: Head | null } {
  const id = state.selectedWorkspace;
  const turn = turnEvidence();
  const turnHead: Head | null = turn
    ? { sha: turn.evidence.headSha, at: turn.at, source: "turn" }
    : null;
  const summary = changesView(id).summary;
  const reading = checkReading();
  const check = reading.view;
  return {
    turn: turnHead,
    head: latestHead([
      turnHead,
      summary && { sha: summary.headSha, at: summary.at, source: "changes" },
      check?.result && check.freshness === "current"
        ? { sha: check.headSha, at: reading.at, source: "check" }
        : null,
      state.commits.get(id),
      receiptHead(receipts.get(id)),
    ]),
  };
}

/**
 * The receipt's commit was the workspace's head when the service recorded
 * the publication, so it counts at that time, also after a restart.
 */
function receiptHead(receipt: PublicationStatus | null | undefined) {
  return receipt
    ? {
        sha: receipt.headSha,
        at: receipt.recordedAt,
        source: "publication" as const,
      }
    : null;
}

function working(): boolean {
  return state.runs.some((run) => isWorking(run.status));
}

function evidenceInput(head: Head | null): EvidenceInput {
  const reading = checkReading();
  return {
    check: reading.view,
    readAt: reading.at,
    error: reading.error,
    working: state.runsLoaded === state.selectedWorkspace && working(),
    head,
    now: Date.now(),
  };
}

/* ---------- Publication receipt: read at the spec's moments ---------- */

async function readReceipt(id: string): Promise<void> {
  if (!state.connected || id !== state.selectedWorkspace) return;
  const version = ++receiptVersion;
  try {
    const receipt = await api().publicationStatus(id);
    if (version !== receiptVersion || id !== state.selectedWorkspace) return;
    receipts.set(id, receipt);
    receiptErrors.delete(id);
  } catch (error) {
    if (version !== receiptVersion || id !== state.selectedWorkspace) return;
    receiptErrors.set(id, readableError(error));
  }
  actions.render();
}

/* ---------- Roadmap: read at the base, once per workspace and window ---------- */

async function readRoadmap(
  id: string,
  read: () => Promise<RoadmapReading>,
): Promise<boolean> {
  if (!state.connected) return false;
  const version = (roadmapVersions.get(id) ?? 0) + 1;
  roadmapVersions.set(id, version);
  const latest = () => roadmapVersions.get(id) === version;
  roadmapErrors.delete(id);
  actions.render();
  try {
    const reading = await read();
    if (!latest()) return false;
    if (reading.workspaceId !== id)
      throw new Error("The roadmap reading named another workspace.");
    roadmaps.set(id, reading);
    roadmapErrors.delete(id);
    return true;
  } catch (error) {
    if (latest()) roadmapErrors.set(id, readableError(error));
    return false;
  } finally {
    if (latest()) actions.render();
  }
}

/** When the workspace opens; then only after a choice and on Retry. */
function roadmapMoments(): void {
  const workspace = currentWorkspace();
  const id = state.selectedWorkspace;
  if (
    !state.connected ||
    !isLocal(workspace) ||
    workspace!.archiveStatus ||
    roadmapAsked.has(id)
  )
    return;
  roadmapAsked.add(id);
  void readRoadmap(id, () => api().roadmap(id));
}

function retryRoadmap(): void {
  const id = state.selectedWorkspace;
  void readRoadmap(id, () => api().roadmap(id));
}

function followRoadmap(path: string): Promise<boolean> {
  const id = state.selectedWorkspace;
  return readRoadmap(id, () => api().chooseRoadmap(id, path));
}

/**
 * The card's view, parsed again only when its inputs change: the poll
 * re-renders every second, and a file can be 256 KiB. The key holds the
 * changes reading's own values (its diff is one string, compared by
 * reference while the reading is the same), so the branch text is derived
 * only on a miss.
 */
let roadmapMemo: { key: unknown[]; view: RoadmapView } | null = null;
function currentRoadmap(): RoadmapView {
  const id = state.selectedWorkspace;
  const reading = roadmaps.get(id);
  const archived = !!currentWorkspace()?.archiveStatus;
  const error = roadmapErrors.get(id) ?? "";
  const path = reading?.choice?.path;
  const found = path ? changedFile(id, path) : null;
  const change = found?.change;
  const key = [
    archived,
    reading,
    error,
    change?.status,
    change?.binary,
    change?.diff,
    found?.at,
  ];
  if (
    roadmapMemo &&
    roadmapMemo.key.length === key.length &&
    roadmapMemo.key.every((value, index) => value === key[index])
  )
    return roadmapMemo.view;
  const view = roadmapView({
    archived,
    reading,
    error,
    branch: found ? branchSide(found.change, found.at) : null,
  });
  roadmapMemo = { key, view };
  return view;
}

/* ---------- Choose…: the files at the base commit ---------- */

const roadmapDialog = () => byId<HTMLDialogElement>("roadmap-dialog");

function renderListing(): void {
  const list = byId("roadmap-list");
  const note = byId("roadmap-dialog-note");
  if (!listing) return;
  if (listing.error) {
    note.textContent = listing.error;
    list.replaceChildren();
    return;
  }
  const value = listing.value;
  if (!value) {
    note.textContent = "Reading the files at the base commit…";
    list.replaceChildren();
    return;
  }
  note.replaceChildren(
    value.entries.length
      ? `${plural(value.entries.length, "text file")} tracked at base `
      : "No Markdown or text file of 256 KiB or less is tracked at base ",
    h("code", {
      class: "commit",
      text: shortCommit(value.baseSha),
      title: value.baseSha,
    }),
    value.truncated
      ? ". Only the first 500 are listed, root first."
      : ". Argent shows the file you choose as written and checks nothing in it.",
  );
  const chosen = roadmaps.get(value.workspaceId)?.choice?.path;
  list.replaceChildren(
    ...value.entries.map((entry) =>
      h(
        "li",
        {},
        h(
          "button",
          {
            class: `roadmap-entry${entry.path === chosen ? " is-chosen" : ""}`,
            attrs: {
              type: "button",
              "aria-current": entry.path === chosen ? "true" : undefined,
            },
            on: {
              click: () => void chooseEntry(value.workspaceId, entry.path),
            },
          },
          h("span", { class: "file-name", text: displayText(entry.path) }),
          h("span", {
            class: "roadmap-size",
            text:
              entry.size < 1024
                ? `${entry.size} B`
                : `${Math.ceil(entry.size / 1024)} KiB`,
          }),
        ),
      ),
    ),
  );
}

async function chooseEntry(id: string, path: string): Promise<void> {
  if (id !== state.selectedWorkspace) return;
  if (await followRoadmap(path)) {
    listing = null;
    if (roadmapDialog().open) roadmapDialog().close();
  } else if (listing) {
    listing.error = roadmapErrors.get(id) ?? "The file could not be chosen.";
    roadmapErrors.delete(id);
    renderListing();
    actions.render();
  }
}

function openChooser(): void {
  const id = state.selectedWorkspace;
  if (!state.connected) return;
  listing = { workspaceId: id };
  renderListing();
  if (!roadmapDialog().open) roadmapDialog().showModal();
  void (async () => {
    try {
      const value = await api().roadmapCandidates(id);
      if (listing?.workspaceId !== id) return;
      listing.value = value;
    } catch (error) {
      if (listing?.workspaceId !== id) return;
      listing.error = readableError(error);
    }
    renderListing();
  })();
}

/** When the workspace opens, after reconnecting and when an agent turn ends. */
function receiptMoments(): void {
  const workspace = currentWorkspace();
  const key =
    state.connected &&
    isLocal(workspace) &&
    state.runsLoaded === state.selectedWorkspace
      ? state.selectedWorkspace
      : "";
  const turns = key ? (working() ? "working" : String(state.runs.length)) : "";
  if (key !== receiptFor) {
    receiptFor = key;
    receiptTurns = turns;
    if (key) void readReceipt(key);
    return;
  }
  if (turns === receiptTurns) return;
  const before = receiptTurns;
  receiptTurns = turns;
  if (before !== "" && turns !== "working") {
    void readReceipt(key);
  }
}

/* ---------- Drawing ---------- */

function copy(text: string, button: HTMLElement): void {
  const clipboard =
    typeof navigator === "undefined" ? undefined : navigator.clipboard;
  if (!clipboard) return;
  void clipboard.writeText(text).then(
    () => {
      setClass(button, "copied", true);
      setTimeout(() => setClass(button, "copied", false), 1400);
    },
    () => actions.showError(new Error("The value could not be copied.")),
  );
}

/** A short commit: monospaced, its full value described and copied on click. */
function commitButton(sha: string): HTMLButtonElement {
  const button: HTMLButtonElement = h("button", {
    class: "commit commit-copy",
    text: shortCommit(sha),
    title: `${sha} · click to copy`,
    attrs: { type: "button", "aria-description": sha },
    on: { click: () => copy(sha, button) },
  });
  return button;
}

/** The roadmap's progress track: a fine rule with one notch per item. */
function trackNode(line: Line): HTMLElement[] {
  const track = line.track;
  if (!track?.notches) return [];
  return [
    h(
      "span",
      { class: "track", attrs: { "aria-hidden": "true" } },
      ...track.notches.map((notch) =>
        h("span", {
          class: `notch notch-${notch.state}${notch.changed ? " notch-changed" : ""}`,
        }),
      ),
    ),
  ];
}

function nodes(id: string, line: Line): (Node | string)[] {
  clocks.delete(id);
  return [...trackNode(line), ...partNodes(id, line.parts)];
}

function partNodes(id: string, parts: readonly Part[]): (Node | string)[] {
  return parts.map((part) => {
    if (typeof part === "string") return part;
    if ("commit" in part)
      return h("code", {
        class: "commit",
        text: shortCommit(part.commit),
        title: part.commit,
      });
    // Repository names and text: literal, with hidden characters made visible.
    if ("file" in part)
      return h("code", { class: "file-name", text: lineText([part]) });
    if ("written" in part) return lineText([part]);
    const span = h("span", { class: "clock", text: part.clock });
    clocks.set(id, span);
    return span;
  });
}

/** Swap the line immediately. The entrance never gates content or clock updates. */
function paintGlance(id: string, line: Line, animate: boolean): void {
  const target = byId(id);
  const key = lineKey(line);
  const before = drawn.get(id);
  if (before === key) {
    const clockPart = line.parts.find(
      (part): part is { clock: string } =>
        typeof part !== "string" && "clock" in part,
    );
    const span = clocks.get(id);
    if (clockPart && span && span.textContent !== clockPart.clock)
      span.textContent = clockPart.clock;
    return;
  }
  drawn.set(id, key);
  target.replaceChildren(...nodes(id, line));
  if (animate && before !== undefined && moving(target))
    target.animate?.(
      [
        { opacity: 0.72, transform: "translateY(2px)" },
        { opacity: 1, transform: "none" },
      ],
      { duration: 120, easing: "ease-out" },
    );
}

/** A changed tone shows as a coloured edge that fades out over 1.6 s. */
function paintTone(target: HTMLElement, line: Line, animate: boolean): void {
  const before = target.dataset.tone;
  if (before !== line.tone) {
    target.dataset.tone = line.tone;
    if (animate && before && moving(target)) {
      setClass(target, "edge", false);
      void target.offsetWidth;
      setClass(target, "edge", true);
    }
  }
  const pulse = line.pulse ? "true" : "false";
  if (target.dataset.pulse !== pulse) target.dataset.pulse = pulse;
}

function cardName(key: CardKey, line: Line): string {
  return `${TITLES[key]}: ${spoken(line.parts, line.track)}`;
}

function paintCard(key: CardKey, line: Line, animate: boolean): void {
  const card = byId(`card-${key}`);
  paintTone(card, line, animate);
  paintGlance(`card-${key}-glance`, line, animate);
  const head = byId(`card-${key}-head`);
  const label = cardName(key, line);
  setAttr(head, "aria-label", label);
  setAttr(head, "title", label);
  setAttr(head, "aria-expanded", String(isOpen(key)));
  setClass(card, "open", isOpen(key));
}

function paintStrip(key: StripKey, line: Line): void {
  const chip = byId(`strip-${key}`);
  paintTone(chip, line, false);
  paintGlance(`strip-${key}-text`, line, false);
  const label = cardName(key, line);
  setAttr(chip, "aria-label", `${label}. Opens the card.`);
  setAttr(chip, "title", label);
  setAttr(chip, "aria-expanded", String(overlay === key));
}

let markBuilt = false;
function paintHallmark(input: EvidenceInput, line: Line): void {
  const mark = byId("card-evidence-mark");
  const chipMark = byId("cockpit-chip-mark");
  if (!markBuilt) {
    markBuilt = true;
    mark.append(hallmarkArt(), h("span", { class: "hm-glint" }));
    chipMark.append(hallmarkArt());
    for (const type of ["animationend", "animationcancel"])
      mark.addEventListener(type, (event) => {
        if ((event as AnimationEvent).animationName === "hallmark-glint")
          setClass(mark, "striking", false);
      });
  }
  const shown = line.hallmark ?? "absent";
  show("card-evidence-mark", shown !== "absent");
  show("cockpit-chip-mark", shown === "struck");
  if (mark.dataset.state !== shown) mark.dataset.state = shown;
  setAttr(mark, "aria-label", hallmarkName(input, clock));
  const check = input.check;
  const id = state.selectedWorkspace;
  if (shown === "struck" && check) {
    // The strike plays only when this window sees a result become struck
    // for the first time; reopening, a restart or an unchanged re-read
    // shows it struck without playing.
    const first = !struckSeen.has(check.id);
    struckSeen.add(check.id);
    if (first && observed === id && moving(mark)) {
      setClass(mark, "striking", false);
      void mark.offsetWidth;
      setClass(mark, "striking", true);
    }
  }
  if (check !== undefined) observed = id;
}

/* ---------- Needs you ---------- */

type Waiting = { workspace: Workspace; attention: Attention }[];

/** "2 workspaces need you · fix/login-redirect": the first in order. */
export function needsLine(waiting: Waiting): Line {
  const first = waiting[0];
  const count = waiting.length;
  return {
    parts: first
      ? [
          `${count} ${count === 1 ? "workspace needs" : "workspaces need"} you · `,
          first.workspace.local ? rowLabel(first.workspace) : "",
        ]
      : [],
    tone: "attention",
  };
}

const needsSpoken = (count: number): string =>
  `${count} ${count === 1 ? "workspace needs" : "workspaces need"} you`;

/** Whether Needs you was present at the last render, for its announcement. */
let needsShown = -1;

function needsBody(waiting: Waiting): [string, HTMLElement[]] {
  const signature = waiting
    .map(
      ({ workspace, attention }) =>
        `${workspace.id}|${lineText(attention.reason)}`,
    )
    .join("\n");
  const list = h("ul", {
    class: "needs-list",
    attrs: { "aria-label": "Workspaces that need you" },
  });
  for (const { workspace, attention } of waiting) {
    const branch = workspace.local ? rowLabel(workspace) : "";
    const reason = lineText(attention.reason);
    list.append(
      h(
        "li",
        {},
        h(
          "button",
          {
            class: "needs-row",
            attrs: { type: "button", "aria-label": `${branch}: ${reason}` },
            on: { click: () => actions.selectWorkspace(workspace.id) },
          },
          h("span", {
            class: "row-glyph attention",
            attrs: { "aria-hidden": "true" },
          }),
          h(
            "span",
            { class: "row-text" },
            h("span", { class: "row-label", text: branch }),
            h("span", { class: "row-reason", text: reason }),
          ),
        ),
      ),
    );
  }
  return [signature, [list]];
}

/* ---------- Expanded bodies ---------- */

function fact(term: string, ...value: (Node | string)[]): HTMLElement {
  return h("div", {}, h("dt", { text: term }), h("dd", {}, ...value));
}
function actionButton(
  text: string,
  onClick: () => void,
  disabled = false,
): HTMLButtonElement {
  return h("button", {
    class: "button small",
    text,
    attrs: { type: "button", disabled },
    on: { click: onClick },
  });
}
function note(text: string): HTMLElement {
  return h("p", { class: "card-note", text });
}

/** Item and heading text as written: code spans in the code face, nothing else interpreted. */
function writtenNodes(text: string): (Node | string)[] {
  return inline(text).map((segment) =>
    "code" in segment
      ? h("code", { class: "inline-code", text: displayText(segment.code) })
      : displayText(segment.text),
  );
}

const BRANCH_NOTES: Record<ComparedItem["status"], string> = {
  same: "",
  checked: "Checked on this branch, not at base",
  unchecked: "Unchecked on this branch, checked at base",
  added: "Added on this branch, not at base",
  reworded: "Reworded on this branch",
  removed: "Removed on this branch, still at base",
};

function roadmapItem(
  view: RoadmapView,
  entry: ComparedItem,
  tag: "now" | "next" | "",
  order: boolean,
): HTMLElement {
  // The base is the baseline; an item only on this branch shows its state there.
  const item = (view.source === "base" ? entry.base : null) ?? entry.branch!;
  const note = BRANCH_NOTES[entry.status];
  const baseSha = view.baseSha ?? "";
  const changed =
    view.source === "base" && entry.status !== "same"
      ? [
          h(
            "span",
            { class: "roadmap-branch" },
            `${note} `,
            ...(entry.status === "removed" || entry.status === "reworded"
              ? []
              : [commitButton(baseSha)]),
            ...(entry.status === "reworded" && entry.branch
              ? [" · now ", ...writtenNodes(entry.branch.text)]
              : []),
            " ",
            actionButton("See the change", () => inspectFile(view.path!)),
          ),
        ]
      : [];
  const row = h("li", {
    class: `roadmap-item${item.checked ? " is-checked" : ""}${entry.status === "removed" ? " is-removed" : ""}${tag === "now" ? " is-now" : ""}`,
  });
  const label =
    item.queue && tag ? (tag === "now" ? "first open" : "second open") : tag;
  const title = h(
    "span",
    { class: "plan-title" },
    h("span", {
      class: "roadmap-box",
      attrs: {
        role: "img",
        "aria-label": item.checked ? "Checked" : "Not checked",
      },
    }),
    h(
      "span",
      { class: "roadmap-text" },
      ...writtenNodes(item.text),
      ...(label ? [h("span", { class: "roadmap-tag", text: label })] : []),
      ...(order
        ? [
            h("span", {
              class: "roadmap-tag subtle",
              text: "checked out of order",
            }),
          ]
        : []),
    ),
  );
  if (item.queue) {
    const queue = item.queue;
    const fields = h("dl", { class: "queue-fields" });
    for (const [label, value] of [
      ["Status in file", queue.status],
      ["Depends on", queue.dependencies],
      ["Done when", queue.criteria],
    ] as const) {
      if (value)
        fields.append(
          h("dt", { text: label }),
          h("dd", {}, ...writtenNodes(value)),
        );
    }
    const details = h(
      "details",
      { class: "queue-item" },
      h("summary", {}, title, h("code", { text: "#" + queue.number })),
      fields,
    );
    row.append(details);
  } else row.append(title);
  row.append(...changed);
  return row;
}

/** Preserve document order while folding the completed prefix and child tasks. */
function planTree(view: RoadmapView): HTMLElement {
  const parsed = view.parsed;
  const list = h("ol", {
    class: "roadmap-list",
    attrs: { "aria-label": `Plan in ${displayText(view.path!)}` },
  });
  if (parsed?.kind === "sections") {
    for (const section of parsed.sections)
      list.append(
        h("li", { class: "roadmap-heading" }, ...writtenNodes(section.text)),
      );
    return list;
  }
  if (parsed?.kind !== "items") return list;
  const { now, next } = nowAndNext(parsed.items);
  const positions = new Map(parsed.items.map((item, index) => [item, index]));
  let parent = list;
  let section = -1;
  let previous: HTMLElement | null = null;
  let children: HTMLOListElement | null = null;
  let prefix: HTMLOListElement | null = null;
  const completed = view.items.findIndex(
    (entry) => !entry.base?.checked || entry.status !== "same",
  );
  // Folding across a section boundary would erase the document hierarchy.
  const fold =
    completed >= 3 &&
    view.items[completed]?.base?.queue !== undefined &&
    view.items
      .slice(0, completed)
      .every(
        (entry) => entry.base?.heading === view.items[completed]?.base?.heading,
      );
  for (let position = 0; position < view.items.length; position++) {
    const entry = view.items[position]!;
    const item = (view.source === "base" ? entry.base : null) ?? entry.branch!;
    const index = positions.get(item) ?? -1;
    const tag =
      index < 0 ? "" : index === now ? "now" : index === next ? "next" : "";
    const row = roadmapItem(
      view,
      entry,
      tag,
      now >= 0 && index > now && item.checked,
    );
    if (fold && position < completed) {
      if (!prefix) {
        prefix = h("ol", { class: "plan-group" });
        list.append(
          h(
            "li",
            {},
            h(
              "details",
              {},
              h("summary", {
                class: "roadmap-heading",
                text: `${completed} checked at base`,
              }),
              prefix,
            ),
          ),
        );
      }
      prefix.append(row);
      continue;
    }
    if (index >= 0 && section !== item.heading) {
      section = item.heading;
      previous = children = null;
      const title = view.headings[section]?.text;
      parent = list;
      if (title) {
        parent = h("ol", { class: "plan-group" });
        const group = h(
          "details",
          {},
          h("summary", { class: "roadmap-heading" }, ...writtenNodes(title)),
          parent,
        );
        group.open = true;
        list.append(h("li", {}, group));
      }
    }
    if (item.level === 2 && previous) {
      if (!children) {
        children = h("ol", { class: "plan-group" });
        const sub = h(
          "details",
          { class: "plan-children" },
          h("summary", { text: "Subtasks" }),
          children,
        );
        sub.open = true;
        previous.append(sub);
      }
      children.append(row);
    } else {
      parent.append(row);
      previous = row;
      children = null;
    }
  }
  return list;
}

let mapped: RoadmapView | undefined;
let mappedConnected = false;
function paintPlan(view: RoadmapView) {
  const dialog = byId<HTMLDialogElement>("project-map");
  if (!dialog.open) {
    mapped = undefined;
    return;
  }
  if (mapped === view && mappedConnected === state.connected) return;
  mappedConnected = state.connected;
  mapped = view;
  const target = byId("map-plan");
  if (!view.path || view.line.retry || !view.parsed) {
    const suggestion = roadmaps.get(state.selectedWorkspace)?.suggestion;
    target.replaceChildren(
      note(lineText(view.line.parts)),
      ...(view.line.retry
        ? [actionButton("Retry", retryRoadmap, !state.connected)]
        : suggestion
          ? [
              actionButton(
                "Follow " + suggestion,
                () => void followRoadmap(suggestion),
                !state.connected,
              ),
            ]
          : []),
      actionButton("Choose…", openChooser, !state.connected),
    );
    return;
  }
  const track = view.line.track;
  const path = displayText(view.path);
  const origin =
    view.source === "branch"
      ? "Added on this branch"
      : "Base " + shortCommit(view.baseSha!);
  target.replaceChildren(
    h(
      "p",
      { class: "map-source" },
      h("code", { text: path }),
      ` · ${origin} · Not verified by Argent`,
    ),
    ...(track
      ? [
          h(
            "div",
            { class: "map-progress" },
            h("progress", {
              attrs: {
                max: track.total,
                value: track.done,
                "aria-label": "Checked in the file",
              },
            }),
            h("span", { text: `${track.done} of ${track.total} checked` }),
          ),
        ]
      : [note(lineText(view.line.parts))]),
    ...(view.branchNote
      ? [
          note(
            view.branchNote === "deleted"
              ? "Deleted on this branch."
              : "Branch comparison unavailable.",
          ),
          actionButton("See the change", () => inspectFile(view.path!)),
        ]
      : []),
    planTree(view),
  );
}

let roadmapBodyMemo: {
  view: RoadmapView;
  connected: boolean;
  archived: boolean;
  body: [string, HTMLElement[]];
} | null = null;
let roadmapBodies = 0;
/** The expanded card, built again only when the view or connection changes. */
function roadmapBody(view: RoadmapView): [string, HTMLElement[]] {
  const archived = !!currentWorkspace()?.archiveStatus;
  if (
    roadmapBodyMemo?.view === view &&
    roadmapBodyMemo.connected === state.connected &&
    roadmapBodyMemo.archived === archived
  )
    return roadmapBodyMemo.body;
  const body = buildRoadmapBody(view, `${++roadmapBodies}`);
  if (!archived)
    body[1].unshift(
      h(
        "button",
        {
          class: "map-launch",
          attrs: { type: "button", "aria-haspopup": "dialog" },
          on: { click: openProjectMap },
        },
        icon("git-branch"),
        "Explore project map",
        icon("chevron-right"),
      ),
    );
  roadmapBodyMemo = { view, connected: state.connected, archived, body };
  return body;
}

function buildRoadmapBody(
  view: RoadmapView,
  signature: string,
): [string, HTMLElement[]] {
  const id = state.selectedWorkspace;
  const reading = roadmaps.get(id);
  const footer = (): HTMLElement =>
    h(
      "div",
      { class: "card-actions" },
      actionButton("Change file…", openChooser, !state.connected),
    );
  if (currentWorkspace()?.archiveStatus)
    return [
      signature,
      [note("Archiving removed the worktree. The roadmap is not read.")],
    ];
  if (view.line.retry)
    return [
      signature,
      [
        h(
          "p",
          { class: "card-note card-refused" },
          ...partNodes("", view.line.parts),
        ),
        h(
          "div",
          { class: "card-actions" },
          actionButton("Retry", retryRoadmap, !state.connected),
          ...(view.path
            ? [actionButton("Change file…", openChooser, !state.connected)]
            : []),
        ),
      ],
    ];
  if (!reading) return [signature, [note("Reading the roadmap…")]];
  if (!reading.choice) {
    const suggestion = reading.suggestion;
    return [
      signature,
      [
        suggestion
          ? h(
              "p",
              { class: "card-note" },
              h("code", { class: "file-name", text: suggestion }),
              " is at the root of base ",
              commitButton(reading.baseSha),
              ". Argent shows a file you follow as written and checks nothing in it.",
            )
          : note(
              "Choose a Markdown or text file in this repository. Argent shows it as written and checks nothing in it.",
            ),
        h(
          "div",
          { class: "card-actions" },
          ...(suggestion
            ? [
                actionButton(
                  `Follow ${suggestion}`,
                  () => void followRoadmap(suggestion),
                  !state.connected,
                ),
              ]
            : []),
          actionButton("Choose…", openChooser, !state.connected),
        ),
      ],
    ];
  }
  const path = view.path!;
  const content: HTMLElement[] = [];
  const parsed = view.parsed;
  if (parsed?.kind === "items" || parsed?.kind === "sections")
    content.push(planTree(view));
  if (view.branchNote)
    content.push(
      h(
        "p",
        { class: "card-note" },
        view.branchNote === "deleted"
          ? "Deleted on this branch, still at base. "
          : "This branch's version could not be compared. ",
        actionButton("See the change", () => inspectFile(path)),
      ),
    );
  const fileCode = () =>
    h("code", { class: "file-name", text: displayText(path) });
  const branch = changedFile(state.selectedWorkspace, path);
  content.push(
    view.source === "branch"
      ? h(
          "p",
          { class: "card-note" },
          "As written in ",
          fileCode(),
          ` on this branch, from the changes read at ${clock(branch?.at ?? 0)}; not in base `,
          commitButton(reading.baseSha),
          ". Not checked by Argent.",
        )
      : h(
          "p",
          { class: "card-note" },
          "As written in ",
          fileCode(),
          " at ",
          commitButton(reading.baseSha),
          ", not checked by Argent",
        ),
    footer(),
  );
  return [signature, content];
}

function changesBody(line: Line): [string, HTMLElement[]] {
  const workspace = currentWorkspace()!;
  const view = changesView(workspace.id);
  const signature = [
    workspace.archiveStatus ?? "",
    state.connected,
    view.pending,
    view.waiting,
    view.refused?.at ?? "",
    view.summary?.at ?? "",
    view.files ? view.files.length : "none",
    lineKey(line),
  ].join("|");
  if (bodies.get("changes") === signature) return [signature, []];
  if (workspace.archiveStatus)
    return [
      signature,
      [
        note(
          "Archiving removed the worktree and kept the branch with its commits. Changes are no longer read.",
        ),
      ],
    ];
  if (!state.connected)
    return [
      signature,
      [note("The local service is disconnected. Reconnect to read changes.")],
    ];
  if (view.pending && !view.files)
    return [signature, [note("Reading workspace changes…")]];
  if (view.waiting)
    return [
      signature,
      [
        note(
          "Changes are not read while the agent works. They are read once when its turn ends.",
        ),
      ],
    ];
  if (view.refused && (!view.summary || view.refused.at > view.summary.at))
    return [
      signature,
      [
        h("p", { class: "card-note card-refused", text: view.refused.reason }),
        h(
          "div",
          { class: "card-actions" },
          actionButton("Retry", retryChanges),
        ),
      ],
    ];
  if (!view.files || !view.summary)
    return [signature, [note("Reading workspace changes…")]];
  const list = h("div", {
    class: "card-files",
    attrs: { role: "group", "aria-label": "Changed files" },
  });
  for (const file of view.files) {
    const button = changeFileButton(file, () => openChangesAt(file.path));
    button.disabled = view.pending;
    list.append(button);
  }
  return [
    signature,
    [
      ...(view.pending
        ? [note("Refreshing… Showing the previous reading.")]
        : []),
      ...(view.files.length ? [list] : []),
      h(
        "p",
        { class: "card-note" },
        `Read live at ${clock(view.summary.at)} against base `,
        commitButton(view.summary.baseSha),
        " · not a test result",
      ),
    ],
  ];
}

function evidenceBody(
  input: EvidenceInput,
  line: Line,
): [string, HTMLElement[]] {
  const check = input.check;
  const signature = [
    check === undefined ? "unread" : (check?.id ?? "none"),
    check?.status ?? "",
    check?.freshness ?? "",
    check?.result?.outcome ?? "",
    input.readAt,
    input.working,
    input.error,
    state.connected,
    lineKey(line),
  ].join("|");
  const actions = (): HTMLElement =>
    h(
      "div",
      { class: "card-actions" },
      actionButton(
        "Review this commit",
        openCandidateReview,
        !state.connected || input.working,
      ),
      actionButton("Open Checks", () => openChecks(), !state.connected),
    );
  if (check === undefined)
    return [signature, [note(lineText(line.parts)), actions()]];
  if (check === null)
    return [
      signature,
      [
        note(`${lineText(line.parts)}.`),
        note(
          "Checks run only after you review the exact commit and record consent. Nothing runs on its own.",
        ),
        actions(),
      ],
    ];
  const reading = input.working
    ? `${clock(input.readAt)}, before this agent turn`
    : check.freshness === "current"
      ? `${clock(input.readAt)}, matched the workspace`
      : check.freshness === "stale"
        ? `${clock(input.readAt)}, did not match the workspace`
        : `${clock(input.readAt)}, freshness not read`;
  const facts = h(
    "dl",
    { class: "card-facts" },
    fact("Commit checked", commitButton(check.headSha)),
    fact("Started", clock(check.createdAt)),
    fact("Latest reading", reading),
  );
  const result = check.result;
  if (result) {
    facts.append(
      fact("Judging changes", judgingText(result.judgingChangeCount)),
    );
    if (result.outcome === "failed")
      facts.append(fact("First failure", failedPhase(result.phases)));
  }
  const body: HTMLElement[] = [facts];
  if (result) {
    const list = h("ol", {
      class: "card-phases",
      attrs: { "aria-label": "Commands in order" },
    });
    for (const phase of result.phases)
      list.append(
        h(
          "li",
          {},
          h("span", {
            class: "phase-head",
            text: `${phase.action} · ${phaseOutcome(phase)} · ${duration(phase.durationMs)}`,
          }),
          h("code", { class: "phase-argv", text: phase.argv.join(" ") }),
        ),
      );
    body.push(list);
  }
  body.push(actions());
  return [signature, body];
}

function publicationBody(
  receipt: PublicationStatus | null | undefined,
  head: Head | null,
  line: Line,
): [string, HTMLElement[]] {
  const signature = [
    receipt === undefined
      ? "unread"
      : receipt === null
        ? "none"
        : `${receipt.identity}|${receipt.status}|${receipt.phase}|${receipt.url ?? ""}`,
    head ? `${head.sha}|${head.source}|${head.at}` : "",
    state.connected,
    lineKey(line),
  ].join("|");
  const status = (): HTMLElement =>
    h(
      "div",
      { class: "card-actions" },
      actionButton(
        "Draft publication status",
        openPublicationStatus,
        !state.connected,
      ),
    );
  if (receipt === undefined) return [signature, [note(lineText(line.parts))]];
  if (receipt === null)
    return [
      signature,
      [
        note(
          "A draft can be opened with or without a check; its description says which.",
        ),
        status(),
      ],
    ];
  const facts = h(
    "dl",
    { class: "card-facts" },
    fact("Repository", receipt.repository),
    fact("Base", `${receipt.baseBranch} · `, commitButton(receipt.baseSha)),
    fact("Branch", receipt.branch),
    fact("Published commit", commitButton(receipt.headSha)),
    fact(
      "Latest head",
      ...(head
        ? [commitButton(head.sha), ` · ${headSourceText(head, clock)}`]
        : ["No head recorded"]),
    ),
  );
  const body: HTMLElement[] = [facts];
  if (receipt.status === "published" && receipt.url) {
    const url = receipt.url;
    const button: HTMLButtonElement = h(
      "button",
      {
        class: "button small",
        attrs: { type: "button" },
        on: { click: () => copy(url, button) },
      },
      icon("copy"),
      "Copy URL",
    );
    body.push(
      h("p", { class: "card-url mono", text: url }),
      h("div", { class: "card-actions" }, button, ...status().children),
    );
  } else {
    body.push(
      note(
        "The outcome was not confirmed. Inspect the destination on GitHub before taking any further action.",
      ),
      status(),
    );
  }
  return [signature, body];
}

function isOpen(key: CardKey): boolean {
  return expanded.has(key) || overlay === key;
}

/** Only build visible content. Paint responses without waiting for pointer movement. */
function paintBody(key: CardKey, build: () => [string, HTMLElement[]]): void {
  const body = byId(`card-${key}-body`);
  const visible = isOpen(key);
  show(`card-${key}-body`, visible);
  if (!visible) {
    bodies.delete(key);
    return;
  }
  const [signature, content] = build();
  if (bodies.get(key) === signature) return;
  bodies.set(key, signature);
  body.replaceChildren(...content);
}

/* ---------- Expanding, the strip and the chip ---------- */

/** Cards below an expanding one glide to their new place by transform. */
function toggle(key: CardKey): void {
  const below = CARDS.slice(CARDS.indexOf(key) + 1).map((name) =>
    byId(`card-${name}`),
  );
  const measure = (element: HTMLElement) =>
    typeof element.getBoundingClientRect === "function"
      ? element.getBoundingClientRect().top
      : 0;
  const before = below.map(measure);
  if (expanded.has(key)) expanded.delete(key);
  else expanded.add(key);
  // A whole render: expanding the Changes card is a request to read.
  actions.render();
  const body = byId(`card-${key}-body`);
  if (isOpen(key) && moving(body)) {
    setClass(body, "revealing", false);
    void body.offsetWidth;
    setClass(body, "revealing", true);
  }
  if (!motion()) return;
  below.forEach((element, index) => {
    const delta = before[index]! - measure(element);
    if (delta && typeof element.animate === "function")
      element.animate(
        [{ transform: `translateY(${delta}px)` }, { transform: "none" }],
        { duration: 180, easing: "cubic-bezier(.22,1,.36,1)" },
      );
  });
}

function setOverlay(key: CardKey | ""): void {
  overlay = key;
  actions.render();
  if (key) byId(`card-${key}-head`).focus();
}
function setPopped(value: boolean, focus = true): void {
  popped = value;
  actions.render();
  if (value) byId("card-roadmap-head").focus();
  else if (focus) byId("cockpit-chip").focus();
}

/** Whether the Changes card is expanded where the person can see it. */
export function cockpitWantsChanges(): boolean {
  const workspace = currentWorkspace();
  return (
    isLocal(workspace) &&
    !workspace!.archiveStatus &&
    (mapWantsChanges() ||
      (expanded.has("changes") && !changesDocked() && (!narrow() || popped)))
  );
}

/* ---------- Workspace details ---------- */

function renderDetails(head: Head | null): void {
  const workspace = currentWorkspace();
  const local = workspace?.local;
  setText("details-worktree", local?.worktreePath ?? "");
  setText("details-branch", local?.branch ?? "");
  // The symbol and branch stay fixed when a person renames the workspace.
  setText(
    "details-name",
    workspace?.name
      ? workspace.symbol
        ? `${workspace.name} (${workspace.symbol})`
        : workspace.name
      : "",
  );
  show("details-name-row", !!local && !!workspace?.name);
  setText(
    "details-agent",
    "Local, not a sandbox: " + agentName(workspace?.agent) + " runs as you.",
  );
  setText("details-base", local ? shortCommit(local.baseSha) : "");
  setAttr(byId("details-base"), "title", local?.baseSha ?? "");
  setText(
    "details-head",
    head
      ? `${shortCommit(head.sha)} · ${headSourceText(head, clock)}`
      : "No commit recorded yet",
  );
  setAttr(byId("details-head"), "title", head?.sha ?? "");
  const latest = state.runs.find((run) => !run.simulation);
  setText(
    "details-mode",
    !latest
      ? "No agent turn yet"
      : latest.permissionMode === "full"
        ? "Full access"
        : "Edits only",
  );
}

/* ---------- Render ---------- */

export function renderCockpit(): void {
  const workspace = currentWorkspace();
  const local = isLocal(workspace);
  renderProjectMap();
  // Scripted demos have no repository, changes, checks or pull request.
  show("cockpit", local);
  setClass(byId("workspace-content"), "with-cards", local);
  show("cockpit-chip", local);
  if (!local) {
    if (popped) popped = false;
    overlay = "";
    return;
  }
  receiptMoments();
  roadmapMoments();
  const switched = shownFor !== state.selectedWorkspace;
  if (switched) {
    shownFor = state.selectedWorkspace;
    observed = "";
    drawn.clear();
    bodies.clear();
  }
  const animate = !switched;
  const docked = changesDocked();
  if (!docked && overlay) overlay = "";
  const cockpit = byId("cockpit");
  setClass(cockpit, "is-docked", docked);
  setClass(cockpit, "is-popped", popped);
  if ((cockpit.dataset.overlay ?? "") !== overlay)
    cockpit.dataset.overlay = overlay;
  show("card-strip", docked);
  setAttr(byId("cockpit-chip"), "aria-expanded", String(popped));

  const { head, turn } = heads();
  const view = changesView(state.selectedWorkspace);
  const turnEvidenceNow = turnEvidence();
  const changes = changesLine({
    archived: !!workspace!.archiveStatus,
    turn:
      turn && turnEvidenceNow
        ? {
            sha: turn.sha,
            files: turnEvidenceNow.evidence.changedFiles,
            at: turn.at,
          }
        : null,
    reading: view.summary,
    refused: view.refused,
    head,
    baseSha: workspace!.local!.baseSha,
  });
  const roadmap = currentRoadmap();
  const input = evidenceInput(head);
  const evidence = evidenceLine(input);
  const receipt = receipts.get(state.selectedWorkspace);
  const publication = pullRequestLine({
    receipt,
    error: receiptErrors.get(state.selectedWorkspace) ?? "",
    head,
  });

  const waiting = needingYou(
    state.workspaces,
    state.summaries,
    state.selectedWorkspace,
    Date.now(),
  );
  const needs = needsLine(waiting);
  const present = waiting.length > 0;
  if (!present) {
    expanded.delete("needs");
    if (overlay === "needs") overlay = "";
  }

  paintPlan(roadmap);
  paintCard("roadmap", roadmap.line, animate);
  paintCard("changes", changes, animate);
  paintCard("evidence", evidence, animate);
  paintCard("publication", publication, animate);
  show("card-needs", present);
  show("strip-needs", present);
  if (present) {
    paintCard("needs", needs, animate);
    paintStrip("needs", needs);
  }
  paintHallmark(input, evidence);
  paintStrip("evidence", evidence);
  paintStrip("publication", publication);
  // Only the arrival of Needs you is announced, politely; a switch between
  // workspaces or the first render of the window is not an arrival.
  const count = waiting.length;
  if (needsShown === 0 && count > 0 && !switched)
    setText("needs-announcer", needsSpoken(count));
  else if (count === 0) setText("needs-announcer", "");
  needsShown = count;

  const chip = chipLine(input);
  paintTone(byId("cockpit-chip"), chip, false);
  paintGlance("cockpit-chip-text", chip, animate);
  // " · 2": the full wording stays in the chip's accessible name.
  setText("cockpit-chip-needs", present ? ` · ${count}` : "");
  show("cockpit-chip-needs", present);
  setAttr(
    byId("cockpit-chip"),
    "aria-label",
    `${cardName("evidence", evidence)}${present ? `. ${needsSpoken(count)}` : ""}. ${popped ? "Hide" : "Show"} the cards.`,
  );

  paintBody("roadmap", () => roadmapBody(roadmap));
  paintBody("changes", () => changesBody(changes));
  paintBody("evidence", () => evidenceBody(input, evidence));
  paintBody("publication", () => publicationBody(receipt, head, publication));
  paintBody("needs", () => needsBody(waiting));
  renderDetails(head);
}

export function wireCockpit(): void {
  wireProjectMap();
  for (const key of CARDS) {
    byId(`card-${key}-head`).addEventListener("click", () => toggle(key));
  }
  for (const key of STRIP) {
    byId(`strip-${key}`).addEventListener("click", () =>
      setOverlay(overlay === key ? "" : key),
    );
  }
  byId("cockpit-chip").addEventListener("click", () => setPopped(!popped));
  const cockpit = byId("cockpit");
  // Escape closes a card opened over the dock, or the narrow popover.
  cockpit.addEventListener("keydown", (event) => {
    if ((event as KeyboardEvent).key !== "Escape") return;
    if (overlay) {
      event.preventDefault();
      event.stopPropagation();
      const key = overlay;
      setOverlay("");
      byId(`strip-${key}`).focus();
    } else if (popped) {
      event.preventDefault();
      event.stopPropagation();
      setPopped(false);
    }
  });
  document.addEventListener("pointerdown", (event) => {
    const target = event.target as Node | null;
    if (!target || typeof cockpit.contains !== "function") return;
    if (cockpit.contains(target) || byId("cockpit-chip").contains(target))
      return;
    if (overlay) setOverlay("");
    if (popped) setPopped(false, false);
  });
  if (typeof matchMedia === "function")
    matchMedia("(max-width: 1099px)").addEventListener?.("change", () => {
      if (popped && !narrow()) popped = false;
      actions.render();
    });
  roadmapDialog().addEventListener("close", () => {
    listing = null;
  });
  byId("details-copy-path").addEventListener("click", () => {
    const path = currentWorkspace()?.local?.worktreePath;
    if (path) copy(path, byId("details-copy-path"));
  });
  byId("workspace-details").addEventListener("toggle", (event) =>
    setAttr(
      byId("workspace-repository"),
      "aria-expanded",
      String((event as ToggleEvent).newState === "open"),
    ),
  );
}

/**
 * Conversation records share the cards’ check and publication readings.
 */
export function conversationRecords(): {
  check: { line: Line; sha: string } | null;
  publication: { line: Line; sha: string } | null;
} {
  const workspace = currentWorkspace();
  if (!isLocal(workspace) || state.runsLoaded !== state.selectedWorkspace)
    return { check: null, publication: null };
  const { head } = heads();
  const input = evidenceInput(head);
  const evidence = evidenceLine(input);
  const receipt = receipts.get(state.selectedWorkspace);
  const now = Date.now();
  return {
    check: input.check
      ? {
          line: checkLine(input.check, evidence.tone, now),
          sha: input.check.headSha,
        }
      : null,
    publication: receipt
      ? { line: publicationLine(receipt), sha: receipt.headSha }
      : null,
  };
}

/** A commit made through Argent's Commit dialog in this window. */
export function noteCommit(workspaceId: string, sha: string): void {
  state.commits.set(workspaceId, { sha, at: Date.now(), source: "commit" });
}
/** After a publication action, or when the status dialog reads a receipt. */
export function notePublication(
  workspaceId: string,
  receipt?: PublicationStatus,
): void {
  if (receipt) {
    // The service's own receipt for the action: no second reading.
    if (workspaceId === state.selectedWorkspace) receiptVersion++;
    receipts.set(workspaceId, receipt);
    receiptErrors.delete(workspaceId);
    actions.render();
  } else if (workspaceId === state.selectedWorkspace)
    void readReceipt(workspaceId);
}
