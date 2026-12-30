import { agentName } from "./agent.js";
import { renderChecks, wireChecks } from "./checks.js";
// Orchestrates refresh and rendering. Execution stays with the local service;
// this window only reads state and sends explicit, idempotent requests.
import { renderCommit, wireCommit } from "./commit.js";
import { renderChanges, setChangesCardOpen, wireChanges } from "./changes.js";
import {
  cockpitWantsChanges,
  noteCommit,
  notePublication,
  renderCockpit,
  wireCockpit,
} from "./cockpit.js";
import { renderPublication, wirePublication } from "./publication.js";
import { renderCandidate, wireCandidate } from "./candidate.js";
import { renderCommands, wireCommands } from "./commands.js";
import { actions, api, hasBridge } from "./actions.js";
import {
  archiveTarget,
  closeArchive,
  openArchive,
  wireArchive,
} from "./archive.js";
import type { ArchiveChoice } from "../src/desktop/contracts.js";
import type { LocalAgent, Workspace } from "../src/domain.js";
import { renderComposer, sendMessage, wireComposer } from "./composer.js";
import {
  assign,
  byId,
  enable,
  setAttr,
  setClass,
  setText,
  show,
} from "./dom.js";
import { mergeHistory as merge } from "./history.js";
import { keepWorkspaceChoice } from "./run-choices.js";
import {
  archiveLabel,
  isActive,
  isLocal,
  isWorking,
  message,
  MESSAGE_CHARACTERS,
  overLimit,
  readableError,
  rowLabel,
  terminalStates,
  workspaceDetail,
  workspaceTitle,
} from "./model.js";
import { askAgent, wireNewWorkspace } from "./new-workspace.js";
import { openPalette, wirePalette } from "./palette.js";
import { renderSidebar, revealWorkspace, unfoldArchived } from "./sidebar.js";
import {
  currentWorkspace,
  keepDraft,
  persist,
  persistRail,
  restore,
  state,
  turnRecord,
  WELCOME,
} from "./state.js";
import { startTexture } from "./texture.js";
import {
  renderTranscript,
  rememberScroll,
  resetTranscript,
  visibleRuns,
} from "./transcript.js";

let loaded = false;
let refreshBusy = false;
let refreshAgain = false;
let stopped = false;
let epoch = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let resolving = "";
let renaming = "";
let notificationWorkspace = "";

restore();
const texture = startTexture();

// Keep worktree advice with its target, even if the request finishes
// after a switch. The empty key is reserved for app-wide errors.
const errors = new Map<string, string>();
function renderError(): void {
  const text = errors.get("") ?? errors.get(state.selectedWorkspace);
  setText("error-text", text ?? "");
  show("error-banner", text !== undefined);
}
function showError(error: unknown, workspaceId = ""): void {
  errors.set(workspaceId, readableError(error));
  renderError();
}
function clearError(): void {
  errors.delete("");
  errors.delete(state.selectedWorkspace);
  renderError();
}
function formError(id: string, error?: unknown): void {
  byId(id).textContent = error ? readableError(error) : "";
  byId(id).hidden = !error;
  const fields: Record<string, string> = {
    "workspace-form-error": "repository-input",
    "resolve-form-error": "resolution-input",
    "rename-error": "rename-input",
  };
  const field = fields[id];
  if (field) byId(field).setAttribute("aria-invalid", String(!!error));
}

function renderHeader(): void {
  const workspace = currentWorkspace();
  const local = isLocal(workspace) ? workspace!.local! : undefined;
  // The name the sidebar shows, after its repository. A workspace without a
  // name has only its repository and branch.
  const project = workspace ? workspaceTitle(workspace) : "";
  const title = workspace?.name ?? project;
  setText("workspace-title", title);
  assign(byId("workspace-title"), "title", title);
  setText("workspace-project", project);
  show("workspace-project", !!workspace?.name);
  show("workspace-project-separator", !!workspace?.name);
  const branch = byId<HTMLButtonElement>("workspace-repository");
  setText("workspace-branch", workspace ? workspaceDetail(workspace) : "");
  // The branch opens workspace details: the records Argent holds for it.
  assign(
    branch,
    "title",
    local && !workspace?.archiveStatus
      ? "Workspace details"
      : (workspace?.repository ?? ""),
  );
  assign(branch, "disabled", !local || !!workspace?.archiveStatus);
  if (branch.disabled) byId("workspace-details").hidePopover?.();
  setClass(branch, "is-demo", !local);
  const review = state.runs.some((run) => run.status === "needs_attention");
  const working = state.runs.some((run) => isWorking(run.status));
  const label = !workspace
    ? ""
    : state.moving?.workspaceId === workspace.id
      ? state.moving.label
      : !state.connected
        ? "Offline"
        : workspace.state === "stopped"
          ? archiveLabel(workspace) || "Stopped"
          : review
            ? "Needs review"
            : state.runs.some((run) => run.permissionRequest)
              ? "Needs permission"
              : working
                ? "Working"
                : "Ready";
  setText("workspace-state", label);
  show("workspace-state", !!workspace && label !== "Ready");
  assign(
    byId("workspace-state"),
    "className",
    `pill pill-${label.toLowerCase().replaceAll(" ", "-").replace("…", "")}`,
  );
  show("workspace-demo-tag", !!workspace && !local);
  show("workspace-parallel", !!local);
  enable("workspace-parallel", state.connected && !state.mutationBusy);
  show("copy-path", !!local && !workspace?.archiveStatus);
  show("workspace-rename", !!local);
  enable("workspace-rename", state.connected && !state.mutationBusy);
  show("workspace-archive", !!local && !workspace?.archiveStatus);
  enable("workspace-archive", canArchive(workspace));
  show(
    "workspace-restore",
    !!local &&
      workspace?.archiveStatus === "archived" &&
      !workspace.restoreNeedsAttention,
  );
  enable("workspace-restore", state.connected && !state.mutationBusy);
  const archiving = archiveTarget();
  if (archiving && (archiving !== workspace?.id || !canArchive(workspace)))
    closeArchive();
  // A rename applies to the workspace it was opened for, while connected.
  if (
    dialog("rename-dialog").open &&
    (renaming !== workspace?.id || !state.connected)
  )
    dialog("rename-dialog").close();
  show(
    "workspace-lifecycle",
    !workspace?.archiveStatus && !workspace?.commitNeedsAttention,
  );
  setText(
    "workspace-lifecycle",
    workspace?.state === "stopped" ? "Start workspace" : "Stop workspace",
  );
  enable(
    "workspace-lifecycle",
    !workspace?.archiveStatus &&
      state.connected &&
      !state.mutationBusy &&
      !state.runs.some((run) => isActive(run.status)),
  );
  show("workspace-menu-button", !!workspace);
}

const welcomeInput = () => byId<HTMLTextAreaElement>("welcome-input");

function renderWelcomeActions(): void {
  const ready = state.connected && !state.mutationBusy;
  enable("welcome-create", ready);
  enable("welcome-demo", ready);
  const long = overLimit(welcomeInput().value ?? "", MESSAGE_CHARACTERS.local);
  setText("welcome-limit", long);
  show("welcome-limit", !!long);
  enable(
    "welcome-send",
    ready && !state.pending && !!welcomeInput().value?.trim() && !long,
  );
  assign(welcomeInput(), "readOnly", state.mutationBusy);
}

function focusComposer(): void {
  byId(currentWorkspace() ? "composer-input" : "welcome-input").focus();
}

/** The sidebar or its rail, and the light that follows the workspace in view. */
function renderShell(): void {
  setClass(byId("app-shell"), "rail", state.rail);
  const toggle = byId("sidebar-toggle");
  const label = state.rail ? "Expand sidebar" : "Collapse sidebar";
  setAttr(toggle, "aria-expanded", String(!state.rail));
  setAttr(toggle, "aria-label", label);
  assign(toggle, "title", `${label} (⌘\\)`);
  texture.setWorking(
    !!currentWorkspace() &&
      state.connected &&
      state.runs.some((run) => isWorking(run.status)),
  );
}

function toggleRail(): void {
  state.rail = !state.rail;
  persistRail();
  render();
}

function render(): void {
  const workspace = currentWorkspace();
  const enteringWelcome = loaded && !workspace && byId("welcome").hidden;
  show("welcome", loaded && !workspace);
  if (enteringWelcome && document.activeElement === document.body)
    welcomeInput().focus();
  show("workspace-content", !!workspace);
  show("workspace-header-copy", !!workspace);
  show("disconnected-banner", !state.connected && loaded);
  setText(
    "disconnected-text",
    state.otherBuild
      ? "A local service from a different Argent build is still running. Stop it, then reconnect."
      : "The local service is offline. Your history is still here.",
  );
  setText("reconnect-inline", state.otherBuild ? "Stop it…" : "Reconnect");
  enable("reconnect-inline", !state.mutationBusy && hasBridge());
  renderError();
  renderWelcomeActions();
  renderShell();
  renderSidebar();
  renderHeader();
  renderCommit();
  setChangesCardOpen(cockpitWantsChanges());
  renderChanges();
  renderChecks();
  renderCommands();
  renderCandidate();
  renderPublication();
  renderCockpit();
  // Until this workspace's messages are read, show nothing rather than an
  // empty state that a workspace with history does not have.
  show(
    "detail-empty",
    !!workspace && state.runsLoaded === workspace.id && state.runs.length === 0,
  );
  if (workspace) {
    const local = isLocal(workspace);
    setText(
      "empty-title",
      workspace.archiveStatus
        ? "No messages in this workspace"
        : local
          ? "Start a conversation"
          : "Try a scripted demo",
    );
    setText(
      "empty-text",
      workspace.archiveStatus
        ? `Branch ${workspace.local!.branch}`
        : local
          ? `${agentName(workspace.agent)} works on ${workspace.local!.branch} in its own worktree. Your checkout stays separate.`
          : "Describe a task to see simulated steps and a sample artifact. This demo uses no model, cloud resources or repository access.",
    );
    renderTranscript();
  }
  renderComposer();
}

function selectWorkspace(id: string): void {
  notificationWorkspace = "";
  if (state.selectedWorkspace === id) return;
  epoch++;
  rememberScroll();
  state.selectedWorkspace = id;
  state.runsLoaded = "";
  state.runsFailed = "";
  state.runs = [];
  state.runCursor = null;
  state.runPaging = false;
  resetTranscript();
  render();
  void refresh();
}

// Do not retarget a confirmation or a request that is still in flight.
function canOpenNotification(): boolean {
  return (
    !state.mutationBusy &&
    !state.sending &&
    !document.querySelector("dialog[open], :popover-open, select:open")
  );
}

async function refresh(): Promise<void> {
  if (stopped) return;
  if (refreshBusy) {
    refreshAgain = true;
    return;
  }
  refreshBusy = true;
  clearTimeout(timer);
  const version = epoch;
  try {
    const status = await api().status();
    if (version !== epoch) return;
    state.connected = status.connected;
    state.otherBuild = status.otherBuild;
    if (!state.connected) {
      loaded = true;
      render();
      return;
    }
    const page = await api().listWorkspaces();
    if (version !== epoch) return;
    state.workspaces = merge(state.workspaces, page.items);
    if (!state.workspacePaging) state.workspaceCursor = page.nextCursor;
    // Read alongside the workspace in view: it does not depend on its runs.
    const summaries = readSummaries(version);
    if (notificationWorkspace && canOpenNotification()) {
      const id = notificationWorkspace;
      if (!state.workspaces.some((workspace) => workspace.id === id)) {
        try {
          const workspace = await api().getWorkspace(id);
          if (version !== epoch || notificationWorkspace !== id) return;
          state.workspaces = merge(state.workspaces, [workspace]);
        } catch (error) {
          if (version !== epoch || notificationWorkspace !== id) return;
          notificationWorkspace = "";
          showError(error);
        }
      }
      if (notificationWorkspace === id && canOpenNotification()) {
        selectWorkspace(id);
        if (version !== epoch) return;
      }
    }
    const workspaceId = state.selectedWorkspace || state.pending?.workspaceId;
    if (workspaceId && !page.items.some((item) => item.id === workspaceId)) {
      try {
        const opened = await api().getWorkspace(workspaceId);
        if (version !== epoch) return;
        state.workspaces = merge(state.workspaces, [opened]);
      } catch (error) {
        if (version !== epoch) return;
        if (
          state.selectedWorkspace ||
          !/^Request rejected \(404\):/.test(message(error))
        )
          throw error;
      }
    }
    // Each launch opens on the welcome screen, like a fresh window. The one
    // exception is an uncertain submission: its workspace opens so the retry
    // stays visible instead of silently blocking a new send.
    if (
      !state.selectedWorkspace &&
      state.pending &&
      state.workspaces.some((item) => item.id === state.pending!.workspaceId)
    )
      state.selectedWorkspace = state.pending.workspaceId;
    if (state.selectedWorkspace) {
      const runPage = await api().listRuns(state.selectedWorkspace);
      if (version !== epoch) return;
      state.runs = merge(state.runs, runPage.items);
      if (!state.runPaging) state.runCursor = runPage.nextCursor;
      for (const run of state.runs) {
        const before = state.seen.get(run.id);
        if (before && isWorking(before) && run.status === "completed")
          state.struck.add(run.id);
        state.seen.set(run.id, run.status);
      }
      // Start requested Git reads as soon as the run states are known.
      // Long event histories and artifact downloads can finish independently.
      if (state.runsLoaded !== state.selectedWorkspace) {
        state.runsLoaded = state.selectedWorkspace;
        setChangesCardOpen(cockpitWantsChanges());
        renderChanges();
        renderChecks();
        // Fill in the model from the history now, with the picker, rather
        // than after long event and artifact reads.
        renderComposer();
      }
      // The newest completed turn's record backs the cards even when its
      // message is beyond the visible turns.
      const newest = state.runs.find(
        (run) => run.status === "completed" && !run.simulation,
      );
      const runs = visibleRuns();
      if (newest && !runs.includes(newest)) {
        const record = turnRecord(newest.id);
        if (!record.artifact && !record.artifactError)
          try {
            const artifact = await api().artifact(newest.id);
            if (version !== epoch) return;
            record.artifact = artifact;
          } catch (error) {
            if (version !== epoch) return;
            record.artifactError = readableError(error);
          }
      }
      for (const run of runs) {
        const record = turnRecord(run.id);
        if (record.settled) continue;
        let exhausted = false;
        for (let pageNumber = 0; pageNumber < 5; pageNumber++) {
          const history = await api().events(run.id, record.cursor);
          if (version !== epoch) return;
          record.events = [
            ...record.events,
            ...history.events.filter((item) => item.cursor > record.cursor),
          ];
          record.cursor = history.nextCursor;
          if (history.events.length < 100) {
            exhausted = true;
            break;
          }
        }
        if (
          run.status === "completed" &&
          !record.artifact &&
          !record.artifactError
        ) {
          try {
            const artifact = await api().artifact(run.id);
            if (version !== epoch) return;
            record.artifact = artifact;
          } catch (error) {
            if (version !== epoch) return;
            record.artifactError = readableError(error);
          }
        }
        record.settled =
          exhausted &&
          terminalStates.includes(run.status) &&
          (run.status !== "completed" ||
            !!record.artifact ||
            !!record.artifactError);
      }
    }
    await summaries;
    if (version !== epoch) return;
    state.runsLoaded = state.selectedWorkspace;
    loaded = true;
    state.syncedAt = Date.now();
    persist();
    render();
  } catch (error) {
    if (version === epoch) {
      // Send waits for the history to choose a model; say it did not load.
      if (
        state.selectedWorkspace &&
        state.runsLoaded !== state.selectedWorkspace
      )
        state.runsFailed = state.selectedWorkspace;
      showError(error);
      render();
    }
  } finally {
    refreshBusy = false;
    timer = setTimeout(
      () => {
        refreshAgain = false;
        void refresh();
      },
      refreshAgain ? 0 : 1000,
    );
  }
}

/**
 * The summary of every listed local workspace, for the sidebar's reasons and
 * Needs you. A failed reading keeps the last summaries and adds no error:
 * the reasons say only what was read, and the poll tries again.
 */
async function readSummaries(version: number): Promise<void> {
  const ids = state.workspaces
    .filter((workspace) => isLocal(workspace))
    .slice(0, 100)
    .map((workspace) => workspace.id);
  try {
    const items = ids.length ? await api().workspaceSummaries(ids) : [];
    if (version !== epoch) return;
    state.summaries = new Map(items.map((item) => [item.workspaceId, item]));
  } catch {
    // Kept as read; the next poll reads again.
  }
}

// A poll in flight may have read the workspace while a mutation was pending;
// its late answer would undo the newer state, as archive also prevents.
async function rereadWorkspace(id: string): Promise<void> {
  try {
    const updated = await api().getWorkspace(id);
    epoch++;
    state.workspaces = merge(state.workspaces, [updated]);
    render();
  } catch {
    // The next poll reads again.
  }
}

async function mutate(
  action: () => Promise<void>,
  workspaceId = "",
): Promise<void> {
  if (state.mutationBusy) return;
  state.mutationBusy = true;
  clearError();
  render();
  try {
    await action();
  } catch (error) {
    showError(error, workspaceId);
  } finally {
    state.mutationBusy = false;
    render();
    void refresh();
  }
}

function dialog(id: string): HTMLDialogElement {
  return byId<HTMLDialogElement>(id);
}
function openDialog(id: string, focusId?: string): void {
  if (!dialog(id).open) dialog(id).showModal();
  if (focusId) byId(focusId).focus();
}

function openCreatedWorkspace(workspace: Workspace, draft: string): void {
  state.workspaces = merge(state.workspaces, [workspace]);
  selectWorkspace(workspace.id);
  if (draft) {
    byId<HTMLTextAreaElement>("composer-input").value = draft;
    keepDraft(workspace.id, draft);
    welcomeInput().value = "";
    keepDraft(WELCOME, "");
    renderComposer();
  }
  focusComposer();
}

async function chooseRepository(
  sendDraft: boolean,
  agent: LocalAgent,
): Promise<void> {
  if (!state.connected || state.mutationBusy) return;
  const fromWelcome = !currentWorkspace();
  const draft = fromWelcome ? (welcomeInput().value ?? "") : "";
  if (
    sendDraft &&
    (!draft.trim() ||
      state.pending ||
      overLimit(draft, MESSAGE_CHARACTERS.local))
  )
    return;

  let createdId: string | undefined;
  await mutate(async () => {
    const workspace = await api().createLocalWorkspace(undefined, agent);
    if (!workspace) return;
    createdId = workspace.id;
    keepWorkspaceChoice(workspace.id);
    const choice = state.choices.get("");
    if (fromWelcome && choice) {
      state.choices.set(workspace.id, choice);
      state.choices.delete("");
    }
    openCreatedWorkspace(workspace, draft);
  });
  if (sendDraft && createdId && state.selectedWorkspace === createdId)
    await sendMessage();
  else if (fromWelcome && !currentWorkspace()) welcomeInput().focus();
}

function addRepository(): void {
  if (!state.connected || state.mutationBusy) return;
  // The welcome composer already shows its agent.
  if (!currentWorkspace()) void chooseRepository(false, state.welcomeAgent);
  else askAgent(null, (agent) => void chooseRepository(false, agent));
}

function newWorkspaceFrom(id: string): void {
  const source = state.workspaces.find((workspace) => workspace.id === id);
  if (!source?.local || !state.connected || state.mutationBusy) return;
  askAgent(source.local.repositoryPath, (agent) => {
    void mutate(async () => {
      const workspace = await api().createLocalWorkspace(source.id, agent);
      if (!workspace) return;
      state.workspaces = merge(state.workspaces, [workspace]);
      selectWorkspace(workspace.id);
      byId("composer-input").focus();
    });
  });
}

function openDemo(): void {
  formError("workspace-form-error");
  openDialog("workspace-dialog", "repository-input");
}

function openSettings(): void {
  openDialog("settings-dialog", "settings-close");
}

function resolveRun(id: string): void {
  const run = state.runs.find((item) => item.id === id);
  if (!run?.simulation || run.status !== "needs_attention") return;
  resolving = id;
  formError("resolve-form-error");
  openDialog("resolve-dialog", "resolution-input");
}

Object.assign(actions, {
  render,
  refresh,
  selectWorkspace,
  mutate: (action: () => Promise<void>) =>
    mutate(action, state.selectedWorkspace),
  showError,
  clearError,
  addRepository,
  newWorkspaceFrom,
  restoreWorkspace,
  openDemo,
  openSettings,
  openPalette,
  reconcileAgent: (id: string) => {
    const run = state.runs.find((item) => item.id === id);
    if (
      !state.connected ||
      !run ||
      run.simulation ||
      run.status !== "needs_attention"
    )
      return;
    void mutate(async () => {
      const updated = await api().reconcileAgent(id);
      if (state.selectedWorkspace === updated.workspaceId)
        state.runs = merge(state.runs, [updated]);
    }, run.workspaceId);
  },
  resolveRun,
  focusComposer,
  noteCommit,
  rereadWorkspace,
  notePublication,
});

wireCommit();
wireChanges();
wireChecks();
wireCommands();
wireCandidate();
wirePublication();
wireComposer();
window.argent?.onAttention?.((id) => {
  notificationWorkspace = id;
  void refresh();
});
wirePalette();
wireNewWorkspace();
wireCockpit();

welcomeInput().value = state.drafts.get(WELCOME) ?? "";
welcomeInput().addEventListener("input", () => {
  keepDraft(WELCOME, welcomeInput().value);
  renderWelcomeActions();
});
byId("welcome-form").addEventListener("submit", (event) => {
  event.preventDefault();
  void chooseRepository(true, state.welcomeAgent);
});
welcomeInput().addEventListener("keydown", (event) => {
  const key = event as KeyboardEvent;
  if (key.key !== "Enter" || key.isComposing || key.shiftKey || key.altKey)
    return;
  key.preventDefault();
  if (!key.repeat) void chooseRepository(true, state.welcomeAgent);
});

for (const id of ["new-workspace", "welcome-create"])
  byId(id).addEventListener("click", addRepository);
byId("welcome-demo").addEventListener("click", openDemo);
byId("settings-open").addEventListener("click", openSettings);
byId("dismiss-error").addEventListener("click", () => {
  errors.delete(errors.has("") ? "" : state.selectedWorkspace);
  renderError();
});
byId("workspace-parallel").addEventListener("click", () => {
  byId("workspace-menu").hidePopover?.();
  newWorkspaceFrom(state.selectedWorkspace);
});
byId("copy-path").addEventListener("click", () => {
  byId("workspace-menu").hidePopover?.();
  copyPath();
});
function copyPath(): void {
  const workspace = currentWorkspace();
  if (!workspace || workspace.archiveStatus) return;
  const path = workspace.local?.worktreePath;
  if (!path) return;
  void navigator.clipboard.writeText(path).then(
    () => {
      const branch = byId("workspace-repository");
      setClass(branch, "copied", true);
      setTimeout(() => setClass(branch, "copied", false), 1400);
    },
    () =>
      showError(
        new Error("The worktree path could not be copied."),
        workspace.id,
      ),
  );
}
for (const button of document.querySelectorAll<HTMLButtonElement>(
  "[data-close-dialog]",
))
  button.addEventListener("click", () => button.closest("dialog")?.close());

/*
 * A click on the backdrop closes a dialog exactly as Escape does: through its
 * cancel handler, which returns focus and drops pending reads. Press and
 * release must both land outside the panel, so a text selection that ends
 * outside never closes it. Dialogs holding typed work are marked
 * data-keep-open and close only from their own controls or Escape.
 */
for (const element of document.querySelectorAll<HTMLDialogElement>(
  "dialog:not([data-keep-open])",
)) {
  let pressedOutside = false;
  const outside = (event: Event) => {
    const { clientX: x, clientY: y } = event as MouseEvent;
    const box = element.getBoundingClientRect();
    return (
      event.target === element &&
      (x < box.left || x > box.right || y < box.top || y > box.bottom)
    );
  };
  element.addEventListener("pointerdown", (event) => {
    pressedOutside = outside(event);
  });
  element.addEventListener("click", (event) => {
    const dismiss = pressedOutside && element.open && outside(event);
    pressedOutside = false;
    if (
      dismiss &&
      element.dispatchEvent(new Event("cancel", { cancelable: true }))
    )
      element.close();
  });
}

byId<HTMLFormElement>("workspace-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const button = byId<HTMLButtonElement>("workspace-submit");
  if (button.disabled) return;
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  formError("workspace-form-error");
  const draft = currentWorkspace() ? "" : (welcomeInput().value ?? "");
  void (async () => {
    try {
      const workspace = await api().createWorkspace(
        byId<HTMLInputElement>("repository-input").value.trim(),
      );
      dialog("workspace-dialog").close();
      byId<HTMLInputElement>("repository-input").value = "";
      openCreatedWorkspace(workspace, draft);
    } catch (error) {
      formError("workspace-form-error", error);
    } finally {
      button.disabled = false;
      button.setAttribute("aria-busy", "false");
    }
  })();
});

/** Names an archive or restore in the header while the service works on it. */
async function moving<T>(
  workspaceId: string,
  label: string,
  action: () => Promise<T>,
): Promise<T> {
  state.moving = { workspaceId, label };
  render();
  try {
    return await action();
  } finally {
    state.moving = null;
  }
}

function canArchive(workspace: Workspace | undefined): boolean {
  return (
    !!workspace?.local &&
    !workspace.archiveStatus &&
    !workspace.commitNeedsAttention &&
    state.connected &&
    !state.mutationBusy &&
    state.pending?.workspaceId !== workspace.id &&
    !state.runs.some((run) => isActive(run.status))
  );
}
byId("workspace-archive").addEventListener("click", () => {
  const workspace = currentWorkspace();
  if (!workspace || !canArchive(workspace)) return;
  byId("workspace-menu").hidePopover?.();
  openArchive(workspace, workspaceTitle(workspace));
});
byId("workspace-rename").addEventListener("click", () => {
  const workspace = currentWorkspace();
  if (!workspace?.local || !state.connected || state.mutationBusy) return;
  byId("workspace-menu").hidePopover?.();
  renaming = workspace.id;
  const input = byId<HTMLInputElement>("rename-input");
  input.value = rowLabel(workspace);
  setText(
    "rename-keeps",
    `Only the name changes. ${
      workspace.symbol ? `The symbol ${workspace.symbol} and the` : "The"
    } branch ${workspace.local.branch} stay as they are.`,
  );
  formError("rename-error");
  openDialog("rename-dialog", "rename-input");
  input.select?.();
});
function closeRename(): void {
  dialog("rename-dialog").close();
  renaming = "";
  byId("workspace-menu-button").focus();
}
byId("rename-cancel").addEventListener("click", closeRename);
dialog("rename-dialog").addEventListener("cancel", (event) => {
  event.preventDefault();
  closeRename();
});
byId<HTMLFormElement>("rename-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const id = renaming;
  const button = byId<HTMLButtonElement>("rename-confirm");
  if (
    !dialog("rename-dialog").open ||
    !id ||
    id !== currentWorkspace()?.id ||
    button.disabled
  )
    return;
  const name = byId<HTMLInputElement>("rename-input").value.trim();
  if (!name) {
    formError("rename-error", new Error("Enter a name for this workspace."));
    return;
  }
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  void (async () => {
    try {
      const updated = await api().renameWorkspace(id, name);
      epoch++; // Ignore a workspace list read before the rename completed.
      state.workspaces = merge(state.workspaces, [updated]);
      if (renaming === id) closeRename();
      render();
    } catch (error) {
      // Keep the dialog open so a duplicate name can be corrected.
      formError("rename-error", error);
    } finally {
      button.disabled = false;
      button.setAttribute("aria-busy", "false");
    }
  })();
});
/** Archives with the person's choice; a changed folder is listed again. */
function archiveWorkspace(id: string, choice: ArchiveChoice): void {
  const workspace = state.workspaces.find((item) => item.id === id);
  if (!workspace || !canArchive(workspace)) return;
  void mutate(async () => {
    const updated = await moving(id, "Archiving…", () =>
      api().archiveWorkspace(id, choice),
    );
    epoch++; // An older in-flight poll may still hold the pre-archive state.
    state.workspaces = merge(state.workspaces, [updated]);
    // Show where it went, even if this repository's group was folded.
    unfoldArchived(`local:${updated.local!.repositoryPath}`);
    if (id === state.selectedWorkspace) revealWorkspace(id);
  }, id);
}
wireArchive(archiveWorkspace);
// Restore changes nothing the person could lose, so it asks no confirmation.
function restoreWorkspace(id: string): void {
  byId("workspace-menu").hidePopover?.();
  const workspace = state.workspaces.find((item) => item.id === id);
  if (
    !workspace?.local ||
    workspace.archiveStatus !== "archived" ||
    workspace.restoreNeedsAttention ||
    !state.connected ||
    state.mutationBusy
  )
    return;
  // Its conversation, progress and any refusal belong in view.
  selectWorkspace(id);
  void mutate(async () => {
    const updated = await moving(id, "Restoring…", () =>
      api().restoreWorkspace(id),
    );
    epoch++; // An older in-flight poll may still hold the archived state.
    state.workspaces = merge(state.workspaces, [updated]);
    if (state.selectedWorkspace === id) {
      render();
      focusComposer();
    }
  }, id);
}
for (const id of ["workspace-restore", "archived-restore"])
  byId(id).addEventListener("click", () =>
    restoreWorkspace(state.selectedWorkspace),
  );
function toggleLifecycle(): void {
  byId("workspace-menu").hidePopover?.();
  const workspace = currentWorkspace();
  if (!workspace || workspace.archiveStatus) return;
  void mutate(async () => {
    const updated = await api().setWorkspaceState(
      workspace.id,
      workspace.state === "running" ? "stopped" : "running",
    );
    state.workspaces = merge(state.workspaces, [updated]);
  }, workspace.id);
}
byId("workspace-lifecycle").addEventListener("click", toggleLifecycle);
byId("composer-start").addEventListener("click", toggleLifecycle);

byId<HTMLFormElement>("resolve-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const id = resolving;
  const button = byId<HTMLButtonElement>("resolution-submit");
  const selected = state.runs.find((run) => run.id === id);
  if (
    button.disabled ||
    !selected?.simulation ||
    selected.status !== "needs_attention"
  )
    return;
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  void (async () => {
    try {
      const run = await api().resolveRun(
        id,
        byId<HTMLTextAreaElement>("resolution-input").value.trim(),
      );
      if (state.selectedWorkspace === run.workspaceId)
        state.runs = merge(state.runs, [run]);
      dialog("resolve-dialog").close();
      byId<HTMLTextAreaElement>("resolution-input").value = "";
      render();
      void refresh();
    } catch (error) {
      formError("resolve-form-error", error);
    } finally {
      button.disabled = false;
      button.setAttribute("aria-busy", "false");
    }
  })();
});

function reconnect(): void {
  void mutate(async () => {
    const status = await api().startService();
    state.connected = status.connected;
    state.otherBuild = status.otherBuild;
  });
}
// A service of another build is never stopped implicitly: stopping interrupts
// its work, so the developer confirms it in the same dialog as any stop.
function reconnectOrStop(): void {
  if (state.connected || state.otherBuild) openDialog("stop-dialog");
  else reconnect();
}
byId("service-toggle").addEventListener("click", () => {
  byId("service-popover").hidePopover?.();
  reconnectOrStop();
});
byId("reconnect-inline").addEventListener("click", reconnectOrStop);
byId("service-stop-confirm").addEventListener("click", () => {
  dialog("stop-dialog").close();
  void mutate(async () => {
    await api().stopService();
    state.connected = false;
    state.otherBuild = false;
  });
});
byId("more-workspaces").addEventListener("click", () => {
  if (!state.workspaceCursor) return;
  const cursor = state.workspaceCursor;
  void mutate(async () => {
    const page = await api().listWorkspaces(cursor);
    state.workspaces = merge(state.workspaces, page.items);
    state.workspaceCursor = page.nextCursor;
    state.workspacePaging = true;
  });
});
byId("sidebar-toggle").addEventListener("click", toggleRail);
byId("show-earlier").addEventListener("click", () => {
  state.showEarlier.add(state.selectedWorkspace);
  render();
  void refresh();
});
byId("more-runs").addEventListener("click", () => {
  if (!state.runCursor || !state.selectedWorkspace) return;
  const cursor = state.runCursor;
  const id = state.selectedWorkspace;
  void mutate(async () => {
    const page = await api().listRuns(id, cursor);
    if (state.selectedWorkspace === id) {
      state.runs = merge(state.runs, page.items);
      state.runCursor = page.nextCursor;
      state.runPaging = true;
    }
  }, id);
});

document.addEventListener("keydown", (event) => {
  const key = event as KeyboardEvent;
  if (!(key.metaKey || key.ctrlKey) || key.altKey) return;
  if (document.querySelector("dialog[open], select:open")) return;
  const name = key.key.toLowerCase();
  const shortcuts: Record<string, () => void> = {
    "/": () => {
      const prefix = currentWorkspace() ? "chat" : "welcome";
      if (!currentWorkspace() || isLocal(currentWorkspace()))
        byId(prefix + "-model").click();
    },
    k: openPalette,
    o: addRepository,
    n: () =>
      isLocal(currentWorkspace())
        ? newWorkspaceFrom(state.selectedWorkspace)
        : addRepository(),
    ",": openSettings,
    l: focusComposer,
    "\\": toggleRail,
  };
  const shortcut = shortcuts[name];
  if (!shortcut || key.shiftKey) return;
  key.preventDefault();
  shortcut();
});
window.addEventListener("beforeunload", () => {
  stopped = true;
  clearTimeout(timer);
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void refresh();
});

render();
if (!hasBridge()) {
  loaded = true;
  showError(
    new Error(
      "Open Argent from the installed desktop application. This interface does not connect from a web browser.",
    ),
  );
  render();
} else void refresh();
