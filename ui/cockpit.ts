// The card column (spec 0020, "Cards"): Changes, Evidence and Pull request,
// in that order, each folded to one line from a record Argent holds. The
// layout stays still; only text and tone change, at the moments Argent
// records or reads something new. No card shows anything the agent wrote.
import type { PublicationStatus } from "../src/desktop/contracts.js";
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
  changeFileButton,
  changesDocked,
  changesView,
  openChangesAt,
  retryChanges,
} from "./changes.js";
import { checkReading, openChecks } from "./checks.js";
import { needingYou, type Attention } from "./attention.js";
import {
  checkLine,
  nextStep,
  publicationLine,
  type NextStep,
} from "./progress.js";
import type { Workspace } from "../src/domain.js";
import { byId, h, icon, setAttr, setClass, setText, show } from "./dom.js";
import { hallmarkArt } from "./hallmark.js";
import { clock, duration, isLocal, isWorking, readableError } from "./model.js";
import { openPublicationStatus } from "./publication.js";
import { currentWorkspace, state, turnRecord } from "./state.js";

type CardKey = "changes" | "evidence" | "publication" | "needs";
const CARDS: readonly CardKey[] = [
  "changes",
  "evidence",
  "publication",
  "needs",
];
/** The cards that fold into the strip above the docked diff. */
type StripKey = Exclude<CardKey, "changes">;
const STRIP: readonly StripKey[] = ["evidence", "publication", "needs"];
const TITLES: Record<CardKey, string> = {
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
/** Commits made through Argent's Commit dialog in this window. */
const commits = new Map<string, Head>();
let receiptFor = "";
let receiptTurns = "";
let receiptVersion = 0;

/** Check results this window has already seen struck. */
const struckSeen = new Set<string>();
/** The workspace in view has had an evidence reading since it was opened. */
let observed = "";

/** Lines currently drawn, by element id, and their clock spans. */
const drawn = new Map<string, string>();
const queued = new Map<string, Line>();
const clocks = new Map<string, HTMLElement>();
const bodies = new Map<CardKey, string>();

/* ---------- Pointer: nothing grows above the pointer while it rests ---------- */

let pointerInside = false;
let heldSince = 0;
let holdTimer: ReturnType<typeof setTimeout> | undefined;
const HOLD_MS = 2000;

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
      commits.get(id),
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

/**
 * Whether the base commit's commands are approved, for the next step: read
 * once when a turn ends, from the configuration at the base commit and the
 * stored approval, never the worktree.
 */
let approvalVersion = 0;
async function readApproval(id: string): Promise<void> {
  const version = ++approvalVersion;
  try {
    const shown = await api().commandConfiguration(id);
    if (version !== approvalVersion || shown.workspaceId !== id) return;
    if (shown.configuration) state.approvals.set(id, !!shown.approval);
    else state.approvals.delete(id);
  } catch {
    if (version === approvalVersion) state.approvals.delete(id);
  }
  actions.render();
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
    if (before === "working") void readApproval(key);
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

function nodes(id: string, parts: readonly Part[]): (Node | string)[] {
  clocks.delete(id);
  return parts.map((part) => {
    if (typeof part === "string") return part;
    if ("commit" in part)
      return h("code", {
        class: "commit",
        text: shortCommit(part.commit),
        title: part.commit,
      });
    const span = h("span", { class: "clock", text: part.clock });
    clocks.set(id, span);
    return span;
  });
}

/**
 * Draws a glance line. A changed line fades out in 90 ms and the new one
 * rises 3 px and fades in over 160 ms; a clock that advances swaps in place.
 */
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
    if (queued.has(id)) queued.set(id, line);
    return;
  }
  drawn.set(id, key);
  if (!animate || before === undefined || !moving(target)) {
    queued.delete(id);
    setClass(target, "glance-out", false);
    setClass(target, "glance-in", false);
    target.replaceChildren(...nodes(id, line.parts));
    return;
  }
  const waiting = queued.has(id);
  queued.set(id, line);
  if (waiting) return;
  setClass(target, "glance-in", false);
  setClass(target, "glance-out", true);
}
/** Ends a glance transition; one cut short (the element hid) ends at once. */
function settleGlance(id: string, event: Event): void {
  const target = byId(id);
  const name = (event as AnimationEvent).animationName;
  if (name === "glance-out") {
    const line = queued.get(id);
    queued.delete(id);
    setClass(target, "glance-out", false);
    if (!line) return;
    target.replaceChildren(...nodes(id, line.parts));
    if (event.type === "animationend" && moving(target))
      setClass(target, "glance-in", true);
  } else if (name === "glance-in") setClass(target, "glance-in", false);
}
function wireGlance(id: string): void {
  for (const type of ["animationend", "animationcancel"])
    byId(id).addEventListener(type, (event) => settleGlance(id, event));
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
  return `${TITLES[key]}: ${spoken(line.parts)}`;
}

function paintCard(key: CardKey, line: Line, animate: boolean): void {
  const card = byId(`card-${key}`);
  paintTone(card, line, animate);
  paintGlance(`card-${key}-glance`, line, animate);
  const head = byId(`card-${key}-head`);
  setAttr(head, "aria-label", cardName(key, line));
  setAttr(head, "aria-expanded", String(isOpen(key)));
  setClass(card, "open", isOpen(key));
}

function paintStrip(key: StripKey, line: Line): void {
  const chip = byId(`strip-${key}`);
  paintTone(chip, line, false);
  paintGlance(`strip-${key}-text`, line, false);
  setAttr(chip, "aria-label", `${cardName(key, line)}. Opens the card.`);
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
          first.workspace.local?.branch ?? "",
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
    const branch = workspace.local?.branch ?? "";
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
  if (view.pending) return [signature, [note("Reading workspace changes…")]];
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
  for (const file of view.files)
    list.append(changeFileButton(file, () => openChangesAt(file.path)));
  return [
    signature,
    [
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

/** Rebuilds an open card's reason, holding growth while the pointer rests. */
function paintBody(
  key: CardKey,
  [signature, content]: [string, HTMLElement[]],
  direct: boolean,
): void {
  const body = byId(`card-${key}-body`);
  const visible = isOpen(key);
  show(`card-${key}-body`, visible);
  if (!visible) {
    bodies.delete(key);
    return;
  }
  if (bodies.get(key) === signature) return;
  if (!direct && bodies.has(key) && pointerInside) {
    const now = Date.now();
    if (!heldSince) heldSince = now;
    if (now - heldSince < HOLD_MS) {
      if (holdTimer === undefined)
        holdTimer = setTimeout(
          () => {
            holdTimer = undefined;
            actions.render();
          },
          HOLD_MS - (now - heldSince),
        );
      return;
    }
  }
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
  directNext = true;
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
  directNext = true;
  actions.render();
  if (key) byId(`card-${key}-head`).focus();
}
function setPopped(value: boolean, focus = true): void {
  popped = value;
  directNext = true;
  actions.render();
  if (value) byId("card-changes-head").focus();
  else if (focus) byId("cockpit-chip").focus();
}

/** Whether the Changes card is expanded where the person can see it. */
export function cockpitWantsChanges(): boolean {
  const workspace = currentWorkspace();
  return (
    isLocal(workspace) &&
    !workspace!.archiveStatus &&
    expanded.has("changes") &&
    !changesDocked() &&
    (!narrow() || popped)
  );
}

/* ---------- Workspace details ---------- */

function renderDetails(head: Head | null): void {
  const workspace = currentWorkspace();
  const local = workspace?.local;
  setText("details-worktree", local?.worktreePath ?? "");
  setText("details-branch", local?.branch ?? "");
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

/** The next render follows a person's action: show its result at once. */
let directNext = false;

export function renderCockpit(): void {
  const direct = directNext;
  directNext = false;
  const workspace = currentWorkspace();
  const local = isLocal(workspace);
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
  const switched = shownFor !== state.selectedWorkspace;
  if (switched) {
    shownFor = state.selectedWorkspace;
    observed = "";
    drawn.clear();
    queued.clear();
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

  paintBody("changes", changesBody(changes), direct);
  paintBody("evidence", evidenceBody(input, evidence), direct);
  paintBody("publication", publicationBody(receipt, head, publication), direct);
  paintBody("needs", needsBody(waiting), direct);
  renderDetails(head);
}

export function wireCockpit(): void {
  for (const key of CARDS) {
    byId(`card-${key}-head`).addEventListener("click", () => toggle(key));
    wireGlance(`card-${key}-glance`);
  }
  for (const key of STRIP) {
    byId(`strip-${key}`).addEventListener("click", () =>
      setOverlay(overlay === key ? "" : key),
    );
    wireGlance(`strip-${key}-text`);
  }
  wireGlance("cockpit-chip-text");
  byId("cockpit-chip").addEventListener("click", () => setPopped(!popped));
  const cockpit = byId("cockpit");
  cockpit.addEventListener("pointerenter", () => {
    pointerInside = true;
    heldSince = 0;
  });
  cockpit.addEventListener("pointerleave", () => {
    pointerInside = false;
    heldSince = 0;
    if (holdTimer !== undefined) clearTimeout(holdTimer);
    holdTimer = undefined;
    actions.render();
  });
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
 * The records the conversation shows after its turns (spec 0020, "Progress
 * lines" and "The next step"): the latest check and receipt, each with the
 * commit it names, and the next step. Built from the same readings as the
 * cards, so the conversation and the cards never disagree.
 */
export function conversationRecords(): {
  check: { line: Line; sha: string } | null;
  publication: { line: Line; sha: string } | null;
  next: NextStep | null;
} {
  const workspace = currentWorkspace();
  if (!isLocal(workspace) || state.runsLoaded !== state.selectedWorkspace)
    return { check: null, publication: null, next: null };
  const { head } = heads();
  const input = evidenceInput(head);
  const evidence = evidenceLine(input);
  const receipt = receipts.get(state.selectedWorkspace);
  const turn = turnEvidence();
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
    next: nextStep({
      workspace: workspace!,
      runs: state.runs,
      turn: turn
        ? {
            headSha: turn.evidence.headSha,
            files: turn.evidence.changedFiles,
          }
        : null,
      head: head?.sha ?? null,
      check: input.check,
      receipt,
      approved: state.approvals.get(state.selectedWorkspace),
    }),
  };
}

/** A commit made through Argent's Commit dialog in this window. */
export function noteCommit(workspaceId: string, sha: string): void {
  commits.set(workspaceId, { sha, at: Date.now(), source: "commit" });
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
