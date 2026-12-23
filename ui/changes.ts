import type { WorkspaceChange, WorkspaceChanges } from "../src/domain.js";
import { actions, api } from "./actions.js";
import type { ChangesSummary } from "./cards.js";
import { byId, enable, h, setClass, setText, show } from "./dom.js";
import { renderDiff } from "./diff-view.js";
import {
  diffStats,
  displayText,
  isLocal,
  isWorking,
  MESSAGE_CHARACTERS,
  overLimit,
  readableError,
} from "./model.js";
export { displayText } from "./model.js";
import { currentWorkspace, keepDraft, state } from "./state.js";

/*
 * Changes are read only on request (spec 0013): when the docked panel opens
 * or Changes expands in a card or the project map, then while open when
 * another workspace is selected, after reconnecting and once when an agent
 * turn ends. Nothing reads while an agent turn runs, and a folded card or a
 * closed panel never reads. The panel and the card show the same reading.
 */
let generation = 0;
let pending = false;
/** The workspace and connection the open views were last read for. */
let wantKey = "";
/** A reading is owed: `fresh` clears the panel first, `auto` keeps it. */
let need: "" | "fresh" | "auto" = "";
let result: WorkspaceChanges | null = null;
/** The latest successful reading, kept for the roadmap card's branch side. */
let latest: { changes: WorkspaceChanges; at: number } | null = null;
let selected = "";
/** The panel is docked beside the conversation and stays open while you work. */
let open = false;
/** The Changes card is expanded where a person can see it. */
let cardOpen = false;
/** The last agent-turn state seen: a finished turn reads the changes again. */
let seenTurns = "";
/** The latest reading, or refusal, per workspace in this window. */
const summaries = new Map<string, ChangesSummary>();
const refusals = new Map<string, { reason: string; at: number }>();

const fileName = (path: string) => displayText(JSON.stringify(path));

function lineCounts(counted: { added: number; removed: number }): string {
  return `+${counted.added} −${counted.removed}`;
}

// Service readings are immutable. Reuse the bounded line comparison across
// the glance, file list, dock and polls. Old readings can be collected.
const stats = new WeakMap<WorkspaceChange, ReturnType<typeof diffStats>>();
function counts(file: WorkspaceChange) {
  let value = stats.get(file);
  if (!value) {
    value = diffStats(file.binary ? "" : file.diff);
    stats.set(file, value);
  }
  return value;
}

/** One changed file, drawn the same way in the panel and in the card. */
export function changeFileButton(
  file: WorkspaceChange,
  onSelect: () => void,
): HTMLButtonElement {
  // The quoted label is split at its last slash so the file name stands
  // out; both parts are the same escaped text, shown whole.
  const label = fileName(file.path);
  const slash = label.lastIndexOf("/") + 1;
  return h(
    "button",
    {
      class: "changes-file",
      data: { path: file.path },
      attrs: { type: "button", "aria-pressed": "false" },
      on: { click: onSelect },
    },
    h("span", {
      class: `file-status file-${file.status}`,
      text: file.status,
    }),
    h(
      "span",
      { class: "file-name" },
      slash > 0 &&
        h("span", { class: "file-dir", text: label.slice(0, slash) }),
      h("span", { class: "file-base", text: label.slice(slash) }),
    ),
    h("span", {
      class: "file-counts",
      text: file.binary ? "binary" : lineCounts(counts(file)),
    }),
  );
}

export interface ChangesView {
  /** The latest reading of this workspace in this window. */
  summary: ChangesSummary | null;
  /** The latest refused reading, with the service's reason. */
  refused: { reason: string; at: number } | null;
  pending: boolean;
  /** A reading is owed and waits for the agent's turn to end. */
  waiting: boolean;
  /** The files of the latest reading, for the workspace in view only. */
  files: WorkspaceChange[] | null;
}

export function changesView(workspaceId: string): ChangesView {
  const inView = workspaceId === state.selectedWorkspace;
  return {
    summary: summaries.get(workspaceId) ?? null,
    refused: refusals.get(workspaceId) ?? null,
    pending: inView && pending,
    waiting: inView && !!need && turns() === "working",
    files:
      inView && result?.workspaceId === workspaceId
        ? result.files
        : inView &&
            pending &&
            latest?.changes.workspaceId === workspaceId &&
            latest.changes.baseSha === currentWorkspace()?.local?.baseSha
          ? latest.changes.files
          : null,
  };
}

/**
 * What the latest changes reading of a workspace says about one file: the
 * change, null when the file is unchanged, or undefined with no reading. A
 * file renamed away counts as deleted.
 */
export function changedFile(
  workspaceId: string,
  path: string,
): { change: WorkspaceChange; at: number } | null | undefined {
  if (!latest || latest.changes.workspaceId !== workspaceId) return undefined;
  const change =
    latest.changes.files.find((file) => file.path === path) ??
    latest.changes.files.find((file) => file.previousPath === path);
  if (!change) return null;
  return {
    change:
      change.path === path
        ? change
        : { ...change, status: "deleted", binary: false, diff: "" },
    at: latest.at,
  };
}

/** The cockpit says whether the Changes card is expanded and in view. */
export function setChangesCardOpen(value: boolean): void {
  cardOpen = value;
}
export function changesDocked(): boolean {
  return open;
}

/** Drops the reading and invalidates any reading in flight. */
function clear(): void {
  generation++;
  pending = false;
  result = null;
  selected = "";
  empty();
}
/** Removes what the panel shows; the card keeps the reading. */
function empty(): void {
  byId("changes-files").replaceChildren();
  byId("changes-diff").replaceChildren();
  setText("changes-diff", "");
  setText("changes-file-title", "");
  setText("changes-meta", "");
  setText("changes-base", "");
  show("changes-content", false);
}
function status(text: string): void {
  setText("changes-status", text);
  byId("changes-status").setAttribute("aria-busy", String(pending));
  enable(
    "changes-refresh",
    state.connected && isLocal(currentWorkspace()) && !pending,
  );
}
const commentDialog = () => byId<HTMLDialogElement>("comment-dialog");
let commentTarget: { reading: WorkspaceChanges; reference: string } | null =
  null;

function startComment(reading: WorkspaceChanges, reference: string) {
  if (result !== reading || state.selectedWorkspace !== reading.workspaceId)
    return;
  commentTarget = { reading, reference };
  setText("comment-location", reference);
  setText("comment-error", "");
  byId<HTMLTextAreaElement>("comment-text").value = "";
  commentDialog().showModal();
  byId("comment-text").focus();
}

function addComment(event: Event) {
  event.preventDefault();
  const draft = byId<HTMLTextAreaElement>("composer-input");
  if (
    !commentTarget ||
    result !== commentTarget.reading ||
    !open ||
    state.selectedWorkspace !== commentTarget.reading.workspaceId ||
    draft.disabled ||
    draft.readOnly
  ) {
    setText(
      "comment-error",
      "The reading or workspace changed, or its draft is unavailable. Reopen the line to comment.",
    );
    return;
  }
  const note = byId<HTMLTextAreaElement>("comment-text").value.trim();
  if (!note) return;
  const text = [draft.value, commentTarget.reference + "\n" + note]
    .filter(Boolean)
    .join("\n\n");
  const long = overLimit(text, MESSAGE_CHARACTERS.local);
  if (long) {
    setText("comment-error", `With your draft, this message is ${long}`);
    return;
  }
  draft.value = text;
  keepDraft(state.selectedWorkspace, text);
  commentDialog().close();
  closeChanges(false);
  draft.focus();
}

function selectFile(file: WorkspaceChange): void {
  selected = file.path;
  for (const button of byId(
    "changes-files",
  ).querySelectorAll<HTMLButtonElement>("button"))
    button.setAttribute(
      "aria-pressed",
      String(button.dataset.path === selected),
    );
  setText(
    "changes-file-title",
    `${file.status}: ${file.previousPath ? `${fileName(file.previousPath)} → ` : ""}${fileName(file.path)}`,
  );
  setText(
    "changes-meta",
    `Mode ${file.oldMode ?? "absent"} → ${file.newMode ?? "absent"}`,
  );
  const pre = byId("changes-diff");
  pre.replaceChildren();
  pre.textContent = "";
  if (file.binary)
    pre.textContent = "Binary or non-UTF-8 content. Text preview unavailable.";
  else if (!file.diff)
    pre.textContent = "No text difference; file metadata changed.";
  else {
    const reading = result!;
    renderDiff(pre, file.diff, displayText, true, (line) => {
      const base = line.new === null;
      const path = base ? (file.previousPath ?? file.path) : file.path;
      const source = base
        ? "base " + reading.baseSha
        : "worktree at HEAD " + reading.headSha;
      startComment(
        reading,
        `${fileName(path)}, line ${line.new ?? line.old} (${source})`,
      );
    });
  }
  pre.scrollTop = 0;
  byId("changes-diff").scrollLeft = 0;
}

/** Draws a reading in the docked panel, keeping the selected file. */
function showReading(changes: WorkspaceChanges, scroll?: number): void {
  const previous = selected;
  byId("changes-files").replaceChildren();
  const total = { added: 0, removed: 0 };
  for (const file of changes.files) {
    const counted = counts(file);
    total.added += counted.added;
    total.removed += counted.removed;
  }
  status(
    changes.files.length
      ? `${changes.files.length} changed ${changes.files.length === 1 ? "file" : "files"} · ${lineCounts(total)}. Live observation — not tested. Refresh to read again.`
      : "No changes against the workspace base. Live observation — not tested.",
  );
  setText(
    "changes-base",
    `Base ${changes.baseSha.slice(0, 12)} · HEAD ${changes.headSha.slice(0, 12)}`,
  );
  for (const file of changes.files)
    byId("changes-files").append(
      changeFileButton(file, () => {
        if (result === changes) selectFile(file);
      }),
    );
  show("changes-content", changes.files.length > 0);
  const file =
    changes.files.find((item) => item.path === previous) ?? changes.files[0];
  if (file) selectFile(file);
  if (scroll !== undefined && file?.path === previous)
    byId("changes-diff").scrollTop = scroll;
}

/**
 * Reads the workspace's changes. A fresh reading clears the panel while
 * reading; `auto`, after an agent turn ends, keeps it until the new reading
 * arrives, then keeps the selected file and its scroll position.
 */
async function readChanges(auto = false): Promise<void> {
  const workspace = currentWorkspace();
  if (pending || !state.connected || !isLocal(workspace)) return;
  const previous = selected;
  const scroll = byId("changes-diff").scrollTop;
  if (auto) generation++;
  else clear();
  selected = previous;
  const version = generation;
  const id = workspace!.id;
  const requestedAt = Date.now();
  pending = true;
  status(
    auto
      ? "Reading workspace changes after the agent's turn…"
      : "Reading workspace changes…",
  );
  const current = () =>
    version === generation &&
    wanted() &&
    state.selectedWorkspace === id &&
    state.connected;
  try {
    const changes = await api().workspaceChanges(id);
    if (!current()) return;
    if (
      changes.workspaceId !== id ||
      changes.baseSha !== workspace!.local!.baseSha ||
      changes.simulation !== false ||
      changes.tested !== false ||
      changes.kind !== "workspace-changes" ||
      changes.consistency !== "live"
    )
      throw new Error(
        "The service returned changes for a different workspace or base. Refresh to try again.",
      );
    pending = false;
    result = changes;
    latest = { changes, at: requestedAt };
    const total = { added: 0, removed: 0 };
    for (const file of changes.files) {
      const counted = counts(file);
      total.added += counted.added;
      total.removed += counted.removed;
    }
    summaries.set(id, {
      files: changes.files.length,
      ...total,
      headSha: changes.headSha,
      baseSha: changes.baseSha,
      at: requestedAt,
    });
    refusals.delete(id);
    if (open) showReading(changes, auto ? scroll : undefined);
    else status("");
  } catch (error) {
    if (!current()) return;
    pending = false;
    result = null;
    if (latest?.changes.workspaceId === id) latest = null;
    empty();
    refusals.set(id, { reason: readableError(error), at: requestedAt });
    status(readableError(error));
  } finally {
    if (version === generation) {
      pending = false;
      actions.render();
    }
  }
}

/** Agent turns of the open workspace: unknown, working, or how many have run. */
function turns(): string {
  if (state.runsLoaded !== state.selectedWorkspace) return "";
  return state.runs.some((run) => isWorking(run.status))
    ? "working"
    : String(state.runs.length);
}
function wanted(): boolean {
  const workspace = currentWorkspace();
  return (open || cardOpen) && isLocal(workspace) && !workspace!.archiveStatus;
}
/** Owes a reading; it happens as soon as no agent turn is running. */
function request(kind: "fresh" | "auto"): void {
  need = need === "fresh" ? "fresh" : kind;
  flush();
}
function flush(): void {
  if (!need || pending) return;
  if (!wanted() || !state.connected) {
    need = "";
    return;
  }
  const now = turns();
  if (now === "") return;
  if (now === "working") {
    if (open)
      status(
        "Changes are not read while the agent works. They are read once when its turn ends.",
      );
    return;
  }
  const kind = need;
  need = "";
  void readChanges(kind === "auto");
}

function setOpen(value: boolean): void {
  open = value;
  setClass(byId("changes-panel"), "is-open", value);
  setClass(byId("changes-scrim"), "is-open", value);
  setClass(byId("workspace-content"), "with-changes", value);
  setClass(byId("workspace-changes"), "is-active", value);
  byId("workspace-changes").setAttribute("aria-expanded", String(value));
}

/**
 * Called during ordinary renders. The open views read when they open, when
 * another workspace is selected, after reconnecting and when an agent turn
 * ends; polling never reads on its own.
 */
export function renderChanges(): void {
  const workspace = currentWorkspace();
  if (
    !state.connected ||
    workspace?.archiveStatus ||
    latest?.changes.workspaceId !== state.selectedWorkspace
  )
    latest = null;
  show("workspace-changes", !!workspace);
  enable("workspace-changes", !!workspace && !workspace.archiveStatus);
  if (open && (!workspace || workspace.archiveStatus)) {
    closeChanges(false);
    return;
  }
  if (open && !isLocal(workspace)) {
    if (wantKey || result) {
      clear();
      wantKey = "";
      need = "";
    }
    status(
      "Scripted demo — no repository is checked out and no real diff is available.",
    );
    return;
  }
  const key = wanted() ? `${state.selectedWorkspace}|${state.connected}` : "";
  const now = turns();
  if (key !== wantKey) {
    const before = wantKey;
    wantKey = key;
    seenTurns = now;
    if (!key) {
      clear();
      need = "";
      return;
    }
    if (before.split("|")[0] !== state.selectedWorkspace) {
      clear();
      setText("changes-base", "");
    }
    if (!state.connected) {
      clear();
      status(
        "The local service is disconnected. Reconnect, then refresh changes.",
      );
      return;
    }
    request(before ? "auto" : "fresh");
    return;
  }
  if (!key) return;
  if (now !== seenTurns) {
    const before = seenTurns;
    seenTurns = now;
    // A turn that ended (or a new finished one) may have changed files.
    if (before !== "" && now !== "" && now !== "working") request("auto");
  }
  flush();
}

/** Docks the panel. A file chosen in the card opens at that file. */
function openPanel(path = ""): void {
  const workspace = currentWorkspace();
  if (!workspace || workspace.archiveStatus) return;
  const reuse = !!path && result?.workspaceId === workspace.id && !pending;
  setOpen(true);
  if (!isLocal(workspace)) {
    clear();
    status(
      "Scripted demo — no repository is checked out and no real diff is available.",
    );
  } else if (reuse) {
    // The card's reading is already the latest; docking does not read again.
    selected = path;
    wantKey = `${state.selectedWorkspace}|${state.connected}`;
    seenTurns = turns();
    showReading(result!);
  } else {
    selected = path;
    wantKey = `${state.selectedWorkspace}|${state.connected}`;
    seenTurns = turns();
    if (!state.connected) {
      clear();
      status(
        "The local service is disconnected. Reconnect, then refresh changes.",
      );
    } else request("fresh");
  }
  actions.render();
}
export function openChangesAt(path: string): void {
  openPanel(path);
  byId("changes-diff").focus();
}
export function retryChanges(): void {
  if (wanted() && !pending) {
    request("fresh");
    actions.render();
  }
}
function closeChanges(focus = true): void {
  setOpen(false);
  empty();
  // The expanded card keeps its reading; otherwise nothing is owed.
  if (!wanted()) {
    generation++;
    pending = false;
    need = "";
    wantKey = "";
  }
  if (focus) byId("workspace-changes").focus();
  actions.render();
}
export function wireChanges(): void {
  byId("comment-form").addEventListener("submit", addComment);
  byId("comment-cancel").addEventListener("click", () =>
    commentDialog().close(),
  );
  byId("workspace-changes").addEventListener("click", () => {
    if (open) {
      closeChanges();
      return;
    }
    if (!currentWorkspace() || currentWorkspace()?.archiveStatus) return;
    openPanel();
    byId("changes-close").focus();
  });
  // A click while reading does not queue another reading.
  byId("changes-refresh").addEventListener("click", () => {
    if (!pending) request("fresh");
  });
  // Up and down move through the file list and show each file's diff.
  byId("changes-files").addEventListener("keydown", (event) => {
    const key = (event as KeyboardEvent).key;
    if (key !== "ArrowDown" && key !== "ArrowUp") return;
    const buttons = Array.from(
      byId("changes-files").querySelectorAll<HTMLButtonElement>("button"),
    );
    const index = buttons.findIndex(
      (button) => button === document.activeElement,
    );
    const next = buttons[index + (key === "ArrowDown" ? 1 : -1)];
    if (index < 0 || !next) return;
    event.preventDefault();
    next.focus();
    next.click();
  });
  byId("changes-close").addEventListener("click", () => closeChanges());
  // Escape inside the panel closes it; on narrow windows so does the scrim.
  byId("changes-panel").addEventListener("keydown", (event) => {
    if ((event as KeyboardEvent).key !== "Escape" || !open) return;
    event.preventDefault();
    event.stopPropagation();
    closeChanges();
  });
  byId("changes-scrim").addEventListener("click", () => closeChanges());
}
