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
} from "./model.js";
import type { Workspace } from "../src/domain.js";
import { attention, type Attention } from "./attention.js";
import { lineText } from "./cards.js";
import { openRowMenu } from "./row-menu.js";
import { state } from "./state.js";

let signature = "";
/** Rows of the current build, updated in place between rebuilds. */
interface Row {
  row: HTMLElement;
  glyph: HTMLElement;
  kind: GlyphKind;
  reason: HTMLElement;
}
const rows = new Map<string, Row>();

type GlyphKind = "attention" | "working" | "stopped" | "ready";
const GLYPH_LABELS: Record<GlyphKind, string> = {
  attention: "Needs you",
  working: "Working",
  stopped: "Stopped",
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
  const reason = found ? lineText(found.reason) : "";
  if (entry.reason.textContent !== reason) entry.reason.textContent = reason;
  assign(entry.reason, "hidden", !reason);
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
        !!workspace.local &&
          workspace.state !== "stopped" &&
          h("span", { class: "row-agent", text: agentName(workspace.agent) }),
      ),
      reason,
    ),
  );
  if (workspace.state === "stopped")
    row.append(
      h("span", {
        class: "row-meta",
        text: archiveLabel(workspace) || "Stopped",
      }),
    );
  rows.set(workspace.id, { row, glyph: mark, kind: "ready", reason });
  return h("li", {}, row);
}

function archivedRow(workspace: Workspace): HTMLElement {
  const close = () => byId<HTMLDialogElement>("settings-dialog").close();
  const open = () => {
    close();
    actions.selectWorkspace(workspace.id);
    byId("workspace-menu-button").focus();
  };
  const branch = workspace.local!.branch;
  return h(
    "div",
    { class: "archive-row" },
    h(
      "button",
      {
        class: "archive-history",
        data: { workspaceId: workspace.id },
        attrs: {
          type: "button",
          "aria-label": `Open history for ${rowLabel(workspace)} on ${branch}`,
        },
        on: {
          click: open,
          contextmenu: (event) => {
            close();
            void openRowMenu(workspace.id, event as MouseEvent);
          },
        },
      },
      icon("message-square"),
      h(
        "span",
        {},
        workspace.name && h("strong", { text: workspace.name }),
        h("code", { text: branch }),
      ),
    ),
    h("button", {
      class: "button small archive-restore",
      text: "Restore",
      attrs: {
        type: "button",
        "aria-label": `Restore ${rowLabel(workspace)} on ${branch}`,
      },
      on: {
        click: () => {
          if (!state.connected || state.mutationBusy) return;
          open();
          byId("workspace-restore").click();
        },
      },
    }),
  );
}

export function renderSidebar(): void {
  const list = byId("workspace-list");
  // Selection, glyphs and reasons are kept out of the structure: they change
  // on the existing rows, so the highlight can transition and a poll that
  // finds nothing new writes nothing.
  const next = JSON.stringify([state.workspaces, state.rail]);
  if (next !== signature) {
    signature = next;
    rows.clear();
    const focused = (
      document as Document | undefined
    )?.activeElement?.getAttribute?.("data-workspace-id");
    list.replaceChildren();
    const archived = byId("archived-list");
    archived.replaceChildren();
    let count = 0;
    for (const group of groupWorkspaces(state.workspaces)) {
      if (group.archived.length) {
        count += group.archived.length;
        archived.append(
          h(
            "section",
            { class: "archive-group" },
            h("h3", {
              text: group.label,
              title: group.archived[0]!.local!.repositoryPath,
            }),
            ...group.archived.map(archivedRow),
          ),
        );
      }
      if (!group.items.length) continue;
      const items = h("ul", {
        class: "repo-rows",
      });
      for (const workspace of group.items)
        items.append(workspaceRow(workspace));
      const first = group.items[0]!;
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
          items,
        ),
      );
    }
    setText(
      "sidebar-empty-title",
      count ? "No active workspaces" : "No repositories yet",
    );
    setText(
      "sidebar-empty-note",
      count
        ? "Find previous work in Settings → Archived."
        : "Add a local Git repository to create your first workspace.",
    );
    setText("archived-count", String(count));
    setText(
      "archived-guide",
      count
        ? "Open a conversation to review it, or restore its worktree on the kept branch."
        : "No archived workspaces in the loaded list.",
    );
    if (focused)
      for (const group of [
        ...Array.from(list.children),
        ...Array.from(archived.children),
      ])
        for (const row of (
          group as HTMLElement
        ).querySelectorAll?.<HTMLElement>("[data-workspace-id]") ?? [])
          if (row.dataset.workspaceId === focused) row.focus();
  }
  const now = Date.now();
  for (const workspace of state.workspaces) {
    const entry = rows.get(workspace.id);
    if (entry) updateRow(workspace, entry, now);
  }
  // The mutation lock can change while the repository rows stay identical.
  for (const add of list.querySelectorAll<HTMLButtonElement>(".repo-add"))
    assign(add, "disabled", !state.connected || state.mutationBusy);
  for (const restore of byId(
    "archived-list",
  ).querySelectorAll<HTMLButtonElement>(".archive-restore"))
    assign(restore, "disabled", !state.connected || state.mutationBusy);
  show("archived-more", !!state.workspaceCursor);
  enable("archived-more", state.connected && !state.mutationBusy);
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
