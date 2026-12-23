import { agentName } from "./agent.js";
// The composer sends a message straight to the selected workspace. Permission
// and time limit are chips; Full access applies to one message and
// returns to edits only after every send. An unconfirmed submission keeps its
// idempotency key until the service accepts or rejects it.
import type { PermissionMode, RunView } from "../src/domain.js";
import { actions, api } from "./actions.js";
import {
  assign,
  byId,
  enable,
  h,
  setAttr,
  setClass,
  setText,
  show,
} from "./dom.js";
import { mergeHistory } from "./history.js";
import {
  composerGate,
  displayText,
  isLocal,
  isWorking,
  limitChoices,
  limitLabel,
  permissionAfterSend,
  rejected,
  type ComposerGate,
} from "./model.js";
import { currentWorkspace, keepDraft, persist, state } from "./state.js";

import {
  keepWorkspaceChoice,
  renderComposerChoices,
  settleWorkspaceChoice,
  wireChoices,
  workspaceChoiceStatus,
} from "./run-choices.js";

let composerWorkspace = "";
let limitKind = "";
let permissionWorkspace = "";

const input = () => byId<HTMLTextAreaElement>("composer-input");

function permission(): PermissionMode {
  return state.permission.get(state.selectedWorkspace) ?? "edits";
}

function limit(): number {
  const local = isLocal(currentWorkspace());
  return (
    state.limits.get(state.selectedWorkspace) ?? limitChoices(local).fallback
  );
}

// Reads state only: the choice is filled in by renderComposer, so typing can
// never enable Send for a model the picker does not show yet.
function gate() {
  const workspace = currentWorkspace();
  const pendingHere = state.pending?.workspaceId === state.selectedWorkspace;
  return composerGate({
    connected: state.connected,
    busy: state.mutationBusy || state.sending,
    workspace,
    runs: state.runs,
    choice:
      workspace && isLocal(workspace)
        ? workspaceChoiceStatus(workspace.id)
        : "ready",
    pendingHere,
    pendingElsewhere:
      !!state.pending && state.pending.workspaceId !== state.selectedWorkspace,
    text: input().value ?? "",
  });
}

export function renderComposer(): void {
  const composer = input();
  const workspace = currentWorkspace();
  const name = agentName(workspace?.agent);
  const local = isLocal(workspace);
  const pendingHere =
    state.pending && state.pending.workspaceId === state.selectedWorkspace
      ? state.pending
      : null;
  if (composerWorkspace !== state.selectedWorkspace) {
    if (composerWorkspace) keepDraft(composerWorkspace, composer.value ?? "");
    composer.value = state.drafts.get(state.selectedWorkspace) ?? "";
    composerWorkspace = state.selectedWorkspace;
  }
  if (pendingHere && composer.value !== pendingHere.task)
    composer.value = pendingHere.task;
  assign(composer, "readOnly", !!pendingHere);
  if (workspace && local) settleWorkspaceChoice(workspace.id, !!pendingHere);
  const status = gate();
  assign(composer, "disabled", !status.canType);
  // A box that takes no message must not ask for one.
  assign(
    composer,
    "placeholder",
    !workspace
      ? ""
      : !state.connected
        ? "Reconnect to write a message"
        : workspace.archiveStatus || workspace.commitNeedsAttention
          ? "This workspace takes no messages until it is inspected"
          : workspace.state === "stopped"
            ? "Start the workspace to write a message"
            : local
              ? "What should " + name + " do here?"
              : "Describe a scripted demo task",
  );

  const kind = local ? "local" : "demo";
  const select = byId<HTMLSelectElement>("limit-select");
  if (limitKind !== `${kind}:${state.selectedWorkspace}`) {
    limitKind = `${kind}:${state.selectedWorkspace}`;
    select.replaceChildren();
    for (const value of limitChoices(local).values)
      select.append(
        h("option", {
          text: `${limitLabel(value)} limit`,
          attrs: { value: String(value) },
        }),
      );
  }
  assign(select, "value", String(pendingHere?.maxRuntimeMs ?? limit()));
  assign(select, "disabled", !status.canType || !!pendingHere);

  renderComposerChoices(
    local,
    !status.canType || !!pendingHere,
    pendingHere?.options,
  );
  const mode = pendingHere?.permissionMode ?? permission();
  const toggle = byId<HTMLButtonElement>("permission-toggle");
  show("permission-toggle", local);
  show("codex-access-note", workspace?.agent === "codex");
  const full = mode === "full";
  setText("permission-label", status.working ? "Next message" : "Permissions");
  setText("permission-mode", full ? "Full access · once" : "Edits only");
  setClass(toggle, "is-full", full);
  assign(toggle, "disabled", !local || !status.canType || !!pendingHere);
  const description =
    workspace?.agent === "codex"
      ? "Codex can apply patches but cannot read files. Shell tools are disabled."
      : "Edit files. Claude Code may run read-only and basic file commands itself. Review other command requests in chat.";
  setText("edits-description", description);
  setAttr(byId("full-access-keep"), "aria-pressed", String(!full));
  setAttr(byId("full-access-allow"), "aria-pressed", String(full));
  assign(
    toggle,
    "title",
    full
      ? name +
          " can run any command for one message. Change permissions before sending."
      : description + " Change permissions to allow commands for one message.",
  );
  if (
    permissionWorkspace &&
    (permissionWorkspace !== state.selectedWorkspace || toggle.disabled)
  ) {
    permissionWorkspace = "";
    byId("full-access-confirm").hidePopover();
  }

  renderArchived(!pendingHere);

  setText("agent-label", local ? name : "Scripted demo");
  setText(
    "composer-agent-note",
    local
      ? workspace?.agent === "codex"
        ? "Codex · Runs as you · not a sandbox"
        : "Runs as you · not a sandbox"
      : "Scripted demo. No model, cloud resource or pull request.",
  );
  const active = state.runs.find((run) => isWorking(run.status));
  renderPermissionRequest(local && state.connected ? active : undefined);
  renderHint(status);
  show(
    "composer-start",
    !!workspace &&
      workspace.state === "stopped" &&
      !workspace.archiveStatus &&
      !workspace.commitNeedsAttention,
  );
  enable(
    "composer-start",
    !workspace?.archiveStatus &&
      state.connected &&
      !state.mutationBusy &&
      !state.runs.some((run) => isWorking(run.status)),
  );
  show("composer-submit", !status.working);
  enable("composer-submit", status.canSend);
  const cancel = byId<HTMLButtonElement>("cancel-run");
  show("cancel-run", status.working);
  assign(
    cancel,
    "disabled",
    !state.connected || state.mutationBusy || active?.status === "cancelling",
  );
  assign(
    cancel,
    "title",
    active?.status === "cancelling" ? "Stopping…" : "Stop this run",
  );
  show("pending-bar", !!pendingHere);
  const closed = !!workspace?.archiveStatus;
  setText(
    "pending-description",
    closed
      ? "Argent could not confirm delivery before archiving. Check the session history, then dismiss this pending message."
      : "Argent could not confirm this message reached the service. Retrying checks the same message, so it never runs twice.",
  );
  show("pending-retry", !closed);
  enable(
    "pending-retry",
    !!pendingHere && !closed && state.connected && !state.sending,
  );
  show("pending-dismiss", closed);
  enable("pending-dismiss", !!pendingHere && closed && !state.sending);
  setClass(byId("composer-form"), "is-full", local && mode === "full");
}

function renderHint(status: ComposerGate): void {
  const asking =
    state.connected &&
    state.runs.some((run) => isWorking(run.status) && run.permissionRequest);
  setText(
    "composer-status",
    asking && !status.tooLong
      ? "Waiting for your decision. The time limit still applies."
      : status.hint,
  );
  setClass(byId("composer-status"), "is-fault", status.tooLong);
}

/**
 * An archived workspace offers its way back where a message would be typed.
 * An unconfirmed message keeps the composer, which shows its text.
 */
function renderArchived(settled: boolean): void {
  const workspace = currentWorkspace();
  const archived =
    workspace?.archiveStatus === "archived" &&
    !workspace.restoreNeedsAttention &&
    settled;
  show("archived-notice", archived);
  show("composer-form", !archived);
  show("composer-foot", !archived);
  if (!archived) return;
  setText(
    "archived-text",
    `Its worktree folder was removed. The branch ${workspace.local!.branch} and this conversation are kept.${
      input().value?.trim() ? " Your unsent message is kept too." : ""
    }`,
  );
  const restoring = state.moving?.workspaceId === workspace.id;
  setText("archived-restore", restoring ? "Restoring…" : "Restore workspace");
  enable("archived-restore", state.connected && !state.mutationBusy);
}

// Replace the buttons on a new request. An old click can never answer a
// different prompt, even if a poll or workspace switch lands during the click.
let displayed = "";
function renderPermissionRequest(run: RunView | undefined) {
  const request = run?.permissionRequest;
  const visible =
    run &&
    run.workspaceId === state.selectedWorkspace &&
    run.status === "running" &&
    run.agent === "claude-code" &&
    !run.simulation &&
    run.permissionMode === "edits" &&
    request;
  show("command-request", !!visible);
  if (!visible) {
    displayed = "";
    setText("requested-command", "");
    return;
  }
  if (displayed !== request.id) {
    displayed = request.id;
    setText("requested-command", displayText(request.command));
    byId("requested-command").scrollTop = 0;
    const button = (decision: "deny" | "full", text: string) =>
      h("button", {
        class: "button small" + (decision === "full" ? " warning" : ""),
        attrs: { type: "button", "aria-describedby": "request-scope" },
        text,
        on: {
          click: () => {
            if (
              displayed !== request.id ||
              !state.connected ||
              run.workspaceId !== state.selectedWorkspace
            )
              return;
            void actions.mutate(async () => {
              const updated = await api().answerPermission(
                run.id,
                request.id,
                decision,
              );
              if (updated.workspaceId === state.selectedWorkspace)
                state.runs = mergeHistory(state.runs, [updated]);
            });
          },
        },
      });
    byId("request-actions").replaceChildren(
      button("deny", "Deny"),
      button("full", "Allow full access for this message"),
    );
  }
  for (const button of byId("request-actions").querySelectorAll("button"))
    assign(button, "disabled", state.mutationBusy);
}

export async function sendMessage(): Promise<void> {
  const workspace = currentWorkspace();
  if (!workspace || workspace.archiveStatus || state.sending) return;
  const retrying = state.pending?.workspaceId === workspace.id;
  if (state.pending && !retrying) {
    actions.showError(
      new Error(
        "Another workspace has a message that was not confirmed. Open it and retry before sending another.",
      ),
    );
    return;
  }
  const status = gate();
  if (!retrying && !status.canSend) return;
  if (retrying && !state.connected) return;
  const local = isLocal(workspace);
  state.pending ??= {
    workspaceId: workspace.id,
    task: input().value.trim(),
    maxRuntimeMs: limit(),
    key: crypto.randomUUID(),
    ...(local && state.choices.has(workspace.id)
      ? { options: state.choices.get(workspace.id)! }
      : {}),
    ...(local ? { permissionMode: permission() } : {}),
  };
  if (!state.pending.task) {
    state.pending = null;
    return;
  }
  // The pending message owns its mode, including on retry. A rejection
  // returns an editable draft with no grant for a different message.
  state.permission.set(workspace.id, permissionAfterSend());
  persist();
  state.sending = true;
  actions.clearError();
  actions.render();
  const submission = state.pending;
  try {
    const run = await api().createRun(
      submission.workspaceId,
      submission.task,
      submission.maxRuntimeMs,
      submission.key,
      submission.permissionMode,
      ...(submission.options ? ([submission.options] as const) : []),
    );
    state.pending = null;
    persist();
    if (composerWorkspace === submission.workspaceId) input().value = "";
    if (state.drafts.get(submission.workspaceId)?.trim() === submission.task)
      keepDraft(submission.workspaceId, "");
    if (state.selectedWorkspace === run.workspaceId) {
      state.runs = mergeHistory(state.runs, [run]);
      state.seen.set(run.id, run.status);
    }
  } catch (error) {
    if (rejected(error)) {
      state.pending = null;
      persist();
      // The history lacks this message, so keep its own model and effort
      // for the text that returns to the composer.
      keepWorkspaceChoice(submission.workspaceId, submission.options ?? {});
      if (composerWorkspace === submission.workspaceId)
        input().value = submission.task;
      keepDraft(submission.workspaceId, submission.task);
    }
    actions.showError(error, submission.workspaceId);
  } finally {
    state.sending = false;
    actions.render();
    void actions.refresh();
  }
}

function setPermission(mode: PermissionMode): void {
  if (
    !permissionWorkspace ||
    permissionWorkspace !== state.selectedWorkspace ||
    byId<HTMLButtonElement>("permission-toggle").disabled
  )
    return;
  permissionWorkspace = "";
  byId("full-access-confirm").hidePopover();
  state.permission.set(state.selectedWorkspace, mode);
  actions.render();
}

export function wireComposer(): void {
  wireChoices(renderComposer);
  byId("composer-form").addEventListener("submit", (event) => {
    event.preventDefault();
    void sendMessage();
  });
  input().addEventListener("input", () => {
    if (composerWorkspace) keepDraft(composerWorkspace, input().value);
    const status = gate();
    enable("composer-submit", status.canSend);
    renderHint(status);
  });
  input().addEventListener("keydown", (event) => {
    const key = event as KeyboardEvent;
    if (key.key !== "Enter" || key.isComposing || key.shiftKey || key.altKey)
      return;
    key.preventDefault();
    void sendMessage();
  });
  byId("pending-dismiss").addEventListener("click", () => {
    const workspace = currentWorkspace();
    if (
      !workspace?.archiveStatus ||
      state.pending?.workspaceId !== workspace.id ||
      state.sending
    )
      return;
    state.pending = null;
    persist();
    actions.render();
  });
  byId("pending-retry").addEventListener("click", () => void sendMessage());
  byId("limit-select").addEventListener("change", () => {
    state.limits.set(
      state.selectedWorkspace,
      Number(byId<HTMLSelectElement>("limit-select").value),
    );
  });
  const picker = byId("full-access-confirm");
  picker.addEventListener("toggle", (event) => {
    if ((event as ToggleEvent).newState === "closed") permissionWorkspace = "";
  });
  byId("permission-toggle").addEventListener("click", () => {
    permissionWorkspace = state.selectedWorkspace;
    picker.showPopover();
    byId("full-access-keep").focus();
  });
  byId("full-access-allow").addEventListener("click", () => {
    setPermission("full");
    input().focus();
  });
  byId("full-access-keep").addEventListener("click", () => {
    setPermission("edits");
    input().focus();
  });
  byId("cancel-run").addEventListener("click", () => {
    const run = state.runs.find((item) => isWorking(item.status));
    if (!run) return;
    void actions.mutate(async () => {
      const updated = await api().cancelRun(run.id);
      if (state.selectedWorkspace === updated.workspaceId)
        state.runs = mergeHistory(state.runs, [updated]);
    });
  });
}
