// Repositories and their workspaces, plus the local-service footer.
import { agentName } from "./agent.js";
import { actions } from "./actions.js";
import {
  assign,
  byId,
  enable,
  h,
  icon,
  setAttr,
  setClass,
  setText,
  show,
} from "./dom.js";
import {
  archiveLabel,
  groupWorkspaces,
  isWorking,
  rowLabel,
  workspaceDetail,
  type WorkspaceGroup,
} from "./model.js";
import type { Workspace } from "../src/domain.js";
import { attention, type Attention } from "./attention.js";
import { lineText } from "./cards.js";
import { openRowMenu } from "./row-menu.js";
import { persistFolds, state } from "./state.js";

let signature = "";
/** Rows of the current build, updated in place between rebuilds. */
interface Row {
  row: HTMLElement;
  glyph: HTMLElement;
  kind: GlyphKind;
  reason: HTMLElement;
  draft: HTMLElement;
}
const rows = new Map<string, Row>();
/** Each repository's Archived group in the current build. */
const folds = new Map<string, HTMLDetailsElement>();
/** An archived workspace whose row must be in view after the next build. */
let revealing = "";
export function revealWorkspace(id: string): void {
  revealing = id;
}
/** Opens a repository's Archived group, if the person had folded it. */
export function unfoldArchived(key: string): void {
  if (!state.foldedArchives.delete(key)) return;
  persistFolds();
  const fold = folds.get(key);
  if (fold) fold.open = true;
}

type GlyphKind = "attention" | "working" | "stopped" | "archived" | "ready";
const GLYPH_LABELS: Record<GlyphKind, string> = {
  attention: "Needs you",
  working: "Working",
  stopped: "Stopped",
  archived: "Archived",
  ready: "Ready",
};

/**
 * The workspace in view shows its own runs, read every second; every other
 * workspace shows the state its summary gives under the attention rule.
 */
function glyphKind(workspace: Workspace, found: Attention | null): GlyphKind {
  if (workspace.id === state.selectedWorkspace) {
    if (
      state.runs.some(
        (run) => run.status === "needs_attention" || run.permissionRequest,
      )
    )
      return "attention";
    if (state.connected && state.runs.some((run) => isWorking(run.status)))
      return "working";
  }
  if (found?.state === "needs") return "attention";
  if (workspace.archiveStatus === "archived") return "archived";
  if (state.connected && found?.state === "working") return "working";
  return workspace.state === "stopped" ? "stopped" : "ready";
}

function glyph(kind: GlyphKind): HTMLElement {
  return h(
    "span",
    {
      class: `row-glyph${kind === "ready" ? "" : ` ${kind}`}`,
      attrs: { "aria-label": GLYPH_LABELS[kind], role: "img" },
    },
    kind === "working" && icon("loader-circle"),
  );
}

/** Glyph, reason line and tooltip, written only when they change. */
function updateRow(workspace: Workspace, entry: Row, now: number): void {
  const selected = workspace.id === state.selectedWorkspace;
  setClass(entry.row, "selected", selected);
  setAttr(entry.row, "aria-current", String(selected));
  const found = attention(
    workspace,
    state.summaries.get(workspace.id),
    now,
    state.commits.get(workspace.id),
  );
  const kind = glyphKind(workspace, found);
  if (kind !== entry.kind) {
    const fresh = glyph(kind);
    entry.glyph.replaceWith(fresh);
    entry.glyph = fresh;
    entry.kind = kind;
  }
  // Its group already says Archived, so the row does not repeat it.
  const reason = found && kind !== "archived" ? lineText(found.reason) : "";
  if (entry.reason.textContent !== reason) entry.reason.textContent = reason;
  assign(entry.reason, "hidden", !reason);
  assign(
    entry.draft,
    "hidden",
    selected || !state.drafts.get(workspace.id)?.trim(),
  );
  // Rail tooltips identify the workspace even when no symbol is available.
  assign(
    entry.row,
    "title",
    state.rail
      ? [
          rowLabel(workspace),
          reason ||
            (workspace.state === "stopped"
              ? archiveLabel(workspace) || "Stopped"
              : ""),
        ]
          .filter(Boolean)
          .join(" · ")
      : workspace.archiveStatus
        ? workspace.repository
        : (workspace.local?.worktreePath ?? workspace.repository),
  );
}

/** One workspace's row; its glyph and reason are filled by `updateRow`. */
function workspaceRow(workspace: Workspace): HTMLElement {
  const mark = glyph("ready");
  const reason = h("span", { class: "row-reason" });
  reason.hidden = true;
  const draft = h(
    "span",
    { class: "row-draft", title: "Unsent message" },
    icon("square-pen"),
    h("span", { class: "sr-only", text: "Unsent message" }),
  );
  draft.hidden = true;
  const row = h(
    "button",
    {
      class: `workspace-row${workspace.state === "stopped" ? " is-stopped" : ""}`,
      data: { workspaceId: workspace.id },
      attrs: { type: "button" },
      on: {
        click: () => actions.selectWorkspace(workspace.id),
        contextmenu: (event) =>
          void openRowMenu(workspace.id, event as MouseEvent),
      },
    },
    mark,
    ...(workspace.symbol
      ? [
          h("span", {
            class: "row-symbol",
            text: workspace.symbol,
            attrs: { "aria-hidden": "true" },
          }),
        ]
      : []),
    h(
      "span",
      { class: "row-text" },
      h(
        "span",
        { class: "row-heading" },
        h("span", {
          class: "row-label",
          text: rowLabel(workspace),
          title: rowLabel(workspace),
        }),
        draft,
        !!workspace.local &&
          workspace.state !== "stopped" &&
          h("span", { class: "row-agent", text: agentName(workspace.agent) }),
      ),
      reason,
    ),
  );
  if (workspace.state === "stopped" && workspace.archiveStatus !== "archived")
    row.append(
      h("span", {
        class: "row-meta",
        text: archiveLabel(workspace) || "Stopped",
      }),
    );
  rows.set(workspace.id, { row, glyph: mark, kind: "ready", reason, draft });
  return h("li", {}, row);
}

/** An archived workspace: its history opens as before, Restore is beside it. */
function archivedRow(workspace: Workspace): HTMLElement {
  const item = workspaceRow(workspace);
  item.className = "archived-row";
  item.append(
    h(
      "button",
      {
        class: "icon-button row-restore",
        title: `Restore ${rowLabel(workspace)} on its kept branch`,
        attrs: {
          type: "button",
          "aria-label": `Restore ${rowLabel(workspace)} on ${workspace.local!.branch}`,
        },
        on: { click: () => actions.restoreWorkspace(workspace.id) },
      },
      icon("archive-restore"),
    ),
  );
  return item;
}

/**
 * The repository's archived workspaces, open until the person folds them.
 * The count covers what is loaded, so it says when older pages are not.
 */
function archivedGroup(group: WorkspaceGroup): HTMLElement {
  const count = `${group.archived.length}${state.workspaceCursor ? "+" : ""}`;
  const heading = h(
    "summary",
    {
      title: state.workspaceCursor
        ? "Older workspaces are not loaded yet. Show them below."
        : "",
      attrs: { "aria-label": `Archived in ${group.label}, ${count}` },
    },
    h("span", { text: "Archived" }),
    h("span", { class: "archived-count", text: count }),
  );
  const fold = h(
    "details",
    {
      class: "archived-group",
      on: {
        toggle: () => {
          if (fold.open === !state.foldedArchives.has(group.key)) return;
          if (fold.open) state.foldedArchives.delete(group.key);
          else state.foldedArchives.add(group.key);
          persistFolds();
        },
      },
    },
    heading,
    h("ul", { class: "repo-rows" }, ...group.archived.map(archivedRow)),
  );
  fold.open = !state.foldedArchives.has(group.key);
  folds.set(group.key, fold);
  return fold;
}

export function renderSidebar(): void {
  const list = byId("workspace-list");
  // Selection, glyphs and reasons are kept out of the structure: they change
  // on the existing rows, so the highlight can transition and a poll that
  // finds nothing new writes nothing. Folding is not in it either: the browser
  // already did it, and a rebuild would take the heading away under the keys.
  const next = JSON.stringify([
    state.workspaces,
    state.rail,
    !!state.workspaceCursor,
  ]);
  if (next !== signature) {
    signature = next;
    rows.clear();
    const active = (document as Document | undefined)?.activeElement;
    const focused = active?.getAttribute?.("data-workspace-id");
    const focusedFold = Array.from(folds).find(
      ([, fold]) => !!active && fold.firstElementChild === active,
    )?.[0];
    folds.clear();
    list.replaceChildren();
    for (const group of groupWorkspaces(state.workspaces)) {
      const items = h("ul", {
        class: "repo-rows",
      });
      for (const workspace of group.items)
        items.append(workspaceRow(workspace));
      const first = (group.items[0] ?? group.archived[0])!;
      const head = h(
        "div",
        { class: "repo-head" },
        icon(group.demo ? "flask-conical" : "folder-git-2", "repo-icon"),
        h("span", {
          class: "repo-name",
          text: group.label,
          title: group.demo
            ? workspaceDetail(first)
            : (first.local?.repositoryPath ?? ""),
        }),
      );
      if (group.demo)
        head.append(h("span", { class: "repo-tag", text: "Demo" }));
      else
        head.append(
          h(
            "button",
            {
              class: "icon-button repo-add",
              title: `New workspace from ${group.label}`,
              attrs: {
                type: "button",
                "aria-label": `New workspace from ${group.label}`,
              },
              on: { click: () => actions.newWorkspaceFrom(first.id) },
            },
            icon("plus"),
          ),
        );
      list.append(
        h(
          "section",
          {
            class: "repo-group",
            attrs: { "aria-label": group.label },
          },
          head,
          group.items.length > 0 && items,
          group.archived.length > 0 && archivedGroup(group),
        ),
      );
    }
    if (focused)
      for (const group of Array.from(list.children))
        for (const row of (
          group as HTMLElement
        ).querySelectorAll?.<HTMLElement>("[data-workspace-id]") ?? [])
          if (row.dataset.workspaceId === focused) row.focus();
    if (focusedFold !== undefined)
      (
        folds.get(focusedFold)?.firstElementChild as HTMLElement | null
      )?.focus();
  }
  const now = Date.now();
  for (const workspace of state.workspaces) {
    const entry = rows.get(workspace.id);
    if (entry) updateRow(workspace, entry, now);
  }
  if (revealing) {
    // Moves the list only when the row is outside it.
    rows.get(revealing)?.row.scrollIntoView?.({ block: "nearest" });
    revealing = "";
  }
  // The mutation lock can change while the repository rows stay identical.
  for (const add of list.querySelectorAll<HTMLButtonElement>(".repo-add"))
    assign(add, "disabled", !state.connected || state.mutationBusy);
  for (const restore of list.querySelectorAll<HTMLButtonElement>(
    ".row-restore",
  ))
    assign(restore, "disabled", !state.connected || state.mutationBusy);
  show("sidebar-empty", list.children.length === 0);
  show("more-workspaces", !!state.workspaceCursor);
  enable("more-workspaces", state.connected && !state.mutationBusy);
  enable("new-workspace", state.connected && !state.mutationBusy);
  renderService();
}

function renderService(): void {
  setText(
    "service-status",
    state.connected ? "Service online" : "Service offline",
  );
  assign(
    byId("service-indicator"),
    "className",
    `status-dot ${state.connected ? "online" : "offline"}`,
  );
  setText(
    "service-detail",
    state.connected
      ? `Runs keep going when you close this window.${state.syncedAt ? " Updated just now." : ""}`
      : state.otherBuild
        ? "A service from a different Argent build is still running. Stop it, then reconnect to start this build's service."
        : "Nothing runs until the service is back. Your history is still here.",
  );
  const stoppable = state.connected || state.otherBuild;
  const toggle = byId<HTMLButtonElement>("service-toggle");
  setText("service-toggle", stoppable ? "Stop service…" : "Reconnect");
  assign(toggle, "disabled", state.mutationBusy || !window.argent);
  setClass(toggle, "danger", stoppable);
  setAttr(
    toggle,
    "aria-label",
    stoppable
      ? "Stop local execution service"
      : "Reconnect to local execution service",
  );
}
