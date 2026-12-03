import type { ClaudeOptions, Effort } from "../src/domain.js";
import { assign, byId, enable, setText, show } from "./dom.js";
import { state } from "./state.js";

const aliases = ["haiku", "sonnet", "opus", "fable"];
const dialog = () => byId<HTMLDialogElement>("model-dialog");
let editingWorkspace: string | null = null;

export function renderChoices(
  prefix: string,
  choice: ClaudeOptions,
  disabled: boolean,
) {
  const model = choice.model ?? "";
  const named = byId<HTMLOptionElement>(prefix + "-named");
  const custom = !!model && !aliases.includes(model);
  assign(named, "hidden", !custom);
  assign(named, "value", custom ? model : "");
  setText(prefix + "-named", custom ? model : "");
  assign(byId<HTMLSelectElement>(prefix + "-model"), "value", model);
  assign(
    byId<HTMLSelectElement>(prefix + "-effort"),
    "value",
    choice.effort ?? "",
  );
  enable(prefix + "-model", !disabled);
  enable(prefix + "-effort", !disabled);
}

export function wireChoices(render: () => void) {
  function save(key: string, choice: ClaudeOptions) {
    if (choice.model || choice.effort) state.choices.set(key, choice);
    else state.choices.delete(key);
    render();
  }
  for (const prefix of ["chat", "welcome"]) {
    const workspace = () =>
      prefix === "welcome" ? "" : state.selectedWorkspace;
    const model = byId<HTMLSelectElement>(prefix + "-model");
    model.addEventListener("change", () => {
      const key = workspace();
      const choice = { ...state.choices.get(key) };
      if (model.value === "@custom") {
        editingWorkspace = key;
        byId<HTMLInputElement>("model-name").value = choice.model ?? "";
        setText("model-error", "");
        render();
        dialog().showModal();
        byId("model-name").focus();
        return;
      }
      if (model.value) choice.model = model.value;
      else delete choice.model;
      save(key, choice);
    });
    const effort = byId<HTMLSelectElement>(prefix + "-effort");
    effort.addEventListener("change", () => {
      const key = workspace();
      const choice = { ...state.choices.get(key) };
      if (effort.value) choice.effort = effort.value as Effort;
      else delete choice.effort;
      save(key, choice);
    });
  }
  byId("model-cancel").addEventListener("click", () => dialog().close());
  byId("model-form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (
      editingWorkspace === null ||
      editingWorkspace !== state.selectedWorkspace
    )
      return;
    const model = byId<HTMLInputElement>("model-name").value.trim();
    if (!/^[a-zA-Z0-9._:][a-zA-Z0-9._:-]{0,63}$/.test(model)) {
      setText(
        "model-error",
        "Enter a model identifier of up to 64 characters. Use letters, numbers, dots, underscores, colons or hyphens. The first character cannot be a hyphen.",
      );
      return;
    }
    save(editingWorkspace, { ...state.choices.get(editingWorkspace), model });
    dialog().close();
  });
}

export function renderComposerChoices(
  local: boolean,
  disabled: boolean,
  pending: ClaudeOptions | undefined,
) {
  show("agent-chip", !local);
  show("chat-choices", local);
  renderChoices(
    "chat",
    pending ?? state.choices.get(state.selectedWorkspace) ?? {},
    disabled,
  );
  renderChoices(
    "welcome",
    state.choices.get("") ?? {},
    state.mutationBusy || !!state.pending,
  );
}
