// The map is a view of loaded local workspaces and the selected Changes
// reading. A fork means "started at this base", never inferred Git history.
import type { Workspace, WorkspaceChange } from "../src/domain.js";
import { actions } from "./actions.js";
import { agentName } from "./agent.js";
import { shortCommit } from "./cards.js";
import { changesView, openChangesAt, retryChanges } from "./changes.js";
import { byId, h, icon, setText, svg } from "./dom.js";
import { clock, displayText, plural, workspaceTitle } from "./model.js";
import { currentWorkspace, state } from "./state.js";

const dialog = () => byId<HTMLDialogElement>("project-map");
const files = () => byId<HTMLDetailsElement>("map-changes");
let selected = "";
let branchesKey = "";
let filesKey = "";

export function mapWantsChanges() {
  return dialog().open && selected === state.selectedWorkspace && files().open;
}

export function wireProjectMap() {
  files().addEventListener("toggle", () => actions.render());
  dialog().addEventListener("close", () => {
    if (dialog().open) return;
    selected = "";
    actions.render();
  });
}

export function openProjectMap() {
  selected = state.selectedWorkspace;
  files().open = false;
  branchesKey = filesKey = "";
  dialog().showModal();
  actions.render();
  byId("map-close").focus();
}

export function inspectFile(path: string) {
  if (dialog().open) dialog().close();
  openChangesAt(path);
}

function branchRow(workspace: Workspace) {
  const local = workspace.local!;
  const current = workspace.id === selected;
  const row = h(
    "details",
    { class: "map-branch" + (current ? " is-current" : "") },
    h(
      "summary",
      {},
      svg(
        "svg",
        { class: "fork", viewBox: "0 0 42 46", "aria-hidden": "true" },
        svg("path", {
          d: "M1 0 V11 C1 36 14 34 32 34",
          stroke: "currentColor",
          fill: "none",
          "stroke-width": 1.5,
        }),
        svg("circle", { cx: 32, cy: 34, r: 4, fill: "currentColor" }),
      ),
      h(
        "span",
        { class: "branch-identity" },
        h("strong", { text: displayText(workspace.name ?? local.branch) }),
        workspace.name && h("code", { text: displayText(local.branch) }),
      ),
      current && h("span", { class: "map-current", text: "Current" }),
    ),
    h(
      "div",
      { class: "branch-info" },
      h("span", { text: agentName(workspace.agent) }),
      h(
        "details",
        { class: "map-location" },
        h("summary", { text: "Worktree path" }),
        h("code", { text: displayText(local.worktreePath) }),
      ),
      !current &&
        h("button", {
          class: "button small",
          text: "Open workspace",
          attrs: { type: "button" },
          on: {
            click: () => {
              dialog().close();
              actions.selectWorkspace(workspace.id);
              byId("workspace-repository").focus();
            },
          },
        }),
    ),
  );
  row.open = current;
  return row;
}

function branchTree(workspaces: Workspace[]) {
  const groups = new Map<string, Workspace[]>();
  for (const workspace of workspaces) {
    const base = workspace.local!.baseSha;
    if (!groups.has(base)) groups.set(base, []);
    groups.get(base)!.push(workspace);
  }
  return Array.from(groups, ([base, group]) => {
    const root = h(
      "details",
      { class: "map-base" },
      h(
        "summary",
        {},
        icon("git-commit-horizontal"),
        "Base",
        h("code", { text: shortCommit(base), title: base }),
        h("span", { text: plural(group.length, "worktree") }),
      ),
      h("div", { class: "branch-tree" }, ...group.map(branchRow)),
    );
    root.open = true;
    return root;
  });
}

// Keep deep paths bounded in layout without discarding the remainder.
function fileTree(changes: WorkspaceChange[]) {
  const root = h("ul", { class: "map-paths" });
  const folders = new Map<string, HTMLUListElement>();
  for (const change of changes) {
    const parts = change.path.split("/");
    let list = root;
    let key = "";
    for (let depth = 0; depth < 5 && parts.length > 1; depth++) {
      const part = parts.shift()!;
      key += part + "/";
      let folder = folders.get(key);
      if (!folder) {
        folder = h("ul", { class: "map-paths" });
        const group = h(
          "details",
          {},
          h("summary", {}, displayText(JSON.stringify(part))),
          folder,
        );
        group.open = depth === 0;
        list.append(h("li", {}, group));
        folders.set(key, folder);
      }
      list = folder;
    }
    const label = displayText(JSON.stringify(change.path));
    list.append(
      h(
        "li",
        {},
        h(
          "button",
          {
            title: label,
            attrs: {
              type: "button",
              "aria-label": `Open diff for ${label}, ${change.status}`,
            },
            on: { click: () => inspectFile(change.path) },
          },
          displayText(JSON.stringify(parts.join("/"))),
          h("span", { text: change.status }),
        ),
      ),
    );
  }
  return root;
}

function renderFiles() {
  const view = changesView(selected);
  const key = JSON.stringify([
    state.connected,
    view.waiting,
    view.pending,
    view.summary?.at,
    view.refused?.at,
    view.files?.length,
  ]);
  if (filesKey === key) return;
  filesKey = key;
  const target = byId("map-files");
  const note = (text: string) => h("p", { class: "card-note", text });
  if (!state.connected)
    target.replaceChildren(note("Reconnect to read changes."));
  else if (view.waiting)
    target.replaceChildren(note("Changes will load when this turn ends."));
  else if (view.pending)
    target.replaceChildren(note("Reading workspace changes…"));
  else if (view.refused)
    target.replaceChildren(
      note(view.refused.reason),
      h("button", {
        class: "button small",
        text: "Retry",
        on: { click: retryChanges },
      }),
    );
  else if (view.summary && view.files)
    target.replaceChildren(
      note(
        `${plural(view.files.length, "file")} · Read at ${clock(view.summary.at)} · Untested`,
      ),
      fileTree(view.files),
    );
  else target.replaceChildren(note("Waiting for workspace status…"));
}

export function renderProjectMap() {
  if (!dialog().open) return;
  const workspace = currentWorkspace();
  if (
    !workspace?.local ||
    workspace.archiveStatus ||
    selected !== workspace.id
  ) {
    dialog().close();
    return;
  }
  const peers = state.workspaces.filter(
    (w) =>
      w.id !== selected &&
      !w.archiveStatus &&
      w.local?.repositoryPath === workspace.local!.repositoryPath,
  );
  const group = [workspace, ...peers];
  const key = JSON.stringify([group, state.workspaceCursor]);
  if (key !== branchesKey) {
    branchesKey = key;
    setText(
      "map-title",
      displayText(workspaceTitle(workspace)) + " · Project map",
    );
    setText("map-files-branch", displayText(workspace.local.branch));
    const tree = byId("map-branches");
    tree.replaceChildren(...branchTree(group));
    if (state.workspaceCursor)
      tree.append(
        h("button", {
          class: "button small",
          text: "Load more workspaces",
          on: { click: () => byId("more-workspaces").click() },
        }),
      );
  }
  if (files().open) renderFiles();
}
