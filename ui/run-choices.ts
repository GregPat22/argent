import type { RunOptions, Effort } from "../src/domain.js";
import { assign, byId, enable, setText, show, h, setAttr } from "./dom.js";
import { agentName } from "./agent.js";
import { state, currentWorkspace } from "./state.js";

// Suggestions only. The CLI decides what the signed-in account may use.
const suggestions = {
  "claude-code": ["haiku", "sonnet", "opus", "fable"],
  codex: ["gpt-6.2-sol", "gpt-6.2-astra", "gpt-6.1-terra"],
};
const selectedAgent = (prefix: string) =>
  prefix === "welcome"
    ? state.welcomeAgent
    : (currentWorkspace()?.agent ?? "claude-code");
const dialog = () => byId<HTMLDialogElement>("model-dialog");
let editingWorkspace: string | null = null;

export function renderChoices(
  prefix: string,
  choice: RunOptions,
  disabled: boolean,
) {
  const model = choice.model ?? "";
  const agent = selectedAgent(prefix);
  const name = agentName(agent);
  const aliases = suggestions[agent];
  const group = byId<HTMLOptGroupElement>(prefix + "-suggestions");
  if (group.dataset.agent !== agent) {
    group.dataset.agent = agent;
    group.label = name;
    group.replaceChildren(
      ...aliases.map((value) =>
        h("option", {
          attrs: { value },
          text:
            agent === "codex"
              ? value.replace("gpt", "GPT")
              : value[0]!.toUpperCase() + value.slice(1),
        }),
      ),
    );
    setText(
      prefix + "-default",
      agent === "codex" ? "Codex default" : "Claude default",
    );
    setAttr(byId(prefix + "-model"), "aria-label", name + " model");
  }
  show(prefix + "-effort-chip", agent !== "codex");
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
  enable(prefix + "-effort", !disabled && agent !== "codex");
}

export function wireChoices(render: () => void) {
  const picker = byId<HTMLSelectElement>("welcome-agent");
  picker.addEventListener("change", () => {
    if (picker.disabled) return;
    const agent = picker.value === "codex" ? "codex" : "claude-code";
    if (agent !== state.welcomeAgent) {
      state.welcomeAgent = agent;
      state.choices.delete("");
      render();
    }
  });
  function save(key: string, choice: RunOptions) {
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
        const agent = selectedAgent(prefix);
        setText(
          "model-dialog-title",
          "Choose a " + agentName(agent) + " model",
        );
        byId<HTMLInputElement>("model-name").placeholder =
          agent === "codex" ? "e.g. gpt-6.2-sol" : "e.g. claude-sonnet-4-6";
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
  pending: RunOptions | undefined,
) {
  assign(byId<HTMLSelectElement>("welcome-agent"), "value", state.welcomeAgent);
  enable("welcome-agent", !state.mutationBusy && !state.pending);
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
