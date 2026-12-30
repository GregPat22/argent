import type { RunOptions, Effort, LocalAgent } from "../src/domain.js";
import type { ModelChoice } from "../src/desktop/model-catalog.js";
import {
  assign,
  byId,
  enable,
  setText,
  show,
  h,
  setAttr,
  icon,
} from "./dom.js";
import { agentName } from "./agent.js";
import { latestRequest } from "./history.js";
import { state, currentWorkspace } from "./state.js";
import type { ChoiceStatus } from "./model.js";

// A missing cache must not force a model override or block offline use.
const levels: Effort[] = ["low", "medium", "high", "xhigh", "max"];
const suggestions: Record<LocalAgent, ModelChoice[]> = {
  "claude-code": ["Opus", "Sonnet", "Fable", "Haiku"].map((label) => ({
    id: label.toLowerCase(),
    label,
    efforts: levels,
  })),
  codex: ["GPT-6.3 Astra", "GPT-6.2 Sol", "GPT-6.1 Terra", "GPT-6 Luna"].map(
    (label) => ({
      id: label.toLowerCase().replace(" ", "-"),
      label,
      efforts: levels,
    }),
  ),
};
const names = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
};
const descriptions = {
  low: "Faster replies",
  medium: "Balanced",
  high: "Deeper reasoning",
  xhigh: "More time to reason",
  max: "Most time and usage",
};
let lastRead = 0;
let reading = false;
function refresh(render: () => void) {
  if (!window.argent?.modelCatalog || reading || Date.now() - lastRead < 60_000)
    return;
  reading = true;
  lastRead = Date.now();
  void window.argent
    .modelCatalog()
    .then(
      (result) => {
        // A catalog update can replace the focused radio while the menu is open.
        const group = document.activeElement?.getAttribute("name");
        state.catalog = result;
        for (const agent of ["claude-code", "codex"] as const)
          brand(byId("settings-" + agent + "-brand"), agent);
        render();
        if (
          group &&
          ["model-options", "effort-options", "agent-options"].includes(
            group,
          ) &&
          panel().matches(":popover-open")
        )
          focusSelection(group);
      },
      () => {},
    )
    .finally(() => {
      reading = false;
    });
}

export function brand(target: HTMLElement, agent: LocalAgent) {
  const src = state.catalog?.[agent].icon;
  const key = agent + String(!!src);
  if (target.dataset.brand === key) return;
  target.dataset.brand = key;
  target.replaceChildren(
    src
      ? h("img", { attrs: { src, alt: "", width: 20, height: 20 } })
      : icon("terminal"),
  );
}

type Item = {
  value: string;
  label: string;
  agent?: LocalAgent;
  title?: string;
};
// Reuse the native radio inputs across polls and selection changes. Arrow
// keys, Space and Tab retain their platform behavior and focus stays put.
function group(id: string) {
  let signature = "";
  let radios: HTMLInputElement[] = [];
  return (items: Item[], selected: string, choose: (value: string) => void) => {
    const key =
      JSON.stringify(items) +
      (id === "agent-options" ? String(!!state.catalog) : "");
    if (signature !== key) {
      signature = key;
      radios = [];
      byId(id).replaceChildren(
        ...items.map((item) => {
          const input = h("input", {
            attrs: {
              type: "radio",
              name: id,
              value: item.value,
              "aria-label": item.title ?? item.label,
            },
          });
          input.addEventListener("change", () => {
            if (input.checked) choose(item.value);
          });
          radios.push(input);
          const mark = item.agent
            ? h("span", {
                class: "agent-brand",
                attrs: { "aria-hidden": "true" },
              })
            : null;
          if (mark && item.agent) brand(mark, item.agent);
          return h(
            "label",
            { title: item.title ?? item.label },
            input,
            mark,
            h("span", { text: item.label }),
          );
        }),
      );
    }
    radios.forEach((radio, index) =>
      assign(radio, "checked", items[index]!.value === selected),
    );
  };
}
const agents = group("agent-options"),
  models = group("model-options"),
  efforts = group("effort-options");
const panel = () => byId("model-picker");
let renderChanges: () => void;
let activeKey: string | undefined;
let locked = false;
function save(choice: RunOptions) {
  if (locked || activeKey !== state.selectedWorkspace) return;
  if (choice.model || choice.effort) state.choices.set(activeKey, choice);
  else state.choices.delete(activeKey);
  if (activeKey) known.add(activeKey);
  renderChanges();
}
function available(agent: LocalAgent) {
  const cached = state.catalog?.[agent].models;
  return cached?.length ? cached : suggestions[agent];
}
function chooseModel(value: string) {
  const agent = state.selectedWorkspace
    ? (currentWorkspace()?.agent ?? "claude-code")
    : state.welcomeAgent;
  const model = available(agent).find((row) => row.id === value);
  if (value && !model) return;
  const effort = state.choices.get(state.selectedWorkspace)?.effort;
  save({
    ...(value ? { model: value } : {}),
    ...(effort && (!model || model.efforts.includes(effort)) ? { effort } : {}),
  });
}
function chooseEffort(value: string) {
  const model = state.choices.get(state.selectedWorkspace)?.model;
  save({
    ...(model ? { model } : {}),
    ...(value ? { effort: value as Effort } : {}),
  });
}
function chooseAgent(value: string) {
  if (locked || state.selectedWorkspace) return;
  state.welcomeAgent = value === "codex" ? "codex" : "claude-code";
  state.choices.delete("");
  renderChanges();
}

// Choices live in memory. When a workspace has none yet, for example after a
// restart, start from its latest request once its messages have loaded, so the
// next message does not silently fall back to the CLI default. Until then the
// choice is unknown and the composer cannot send. A choice made by the person,
// "Default" included, stays. An unconfirmed submission may be missing from the
// history, so the latest request is read only after it is settled. The choice
// is filled in only while the composer is drawn, so the picker always shows
// what Send would use.
const known = new Set<string>();
export function settleWorkspaceChoice(key: string, pending: boolean) {
  if (known.has(key) || pending || state.runsLoaded !== key) return;
  known.add(key);
  const request = latestRequest(state.runs, key);
  if (!state.choices.has(key) && (request?.model || request?.effort))
    state.choices.set(key, request);
}
/**
 * Whether Send knows the model and effort. After a failed history read the
 * person can send with the choice shown; a later read can still fill it in.
 */
export function workspaceChoiceStatus(key: string): ChoiceStatus {
  return known.has(key)
    ? "ready"
    : state.runsFailed === key
      ? "unloaded"
      : "loading";
}
/**
 * The person's own choice is final: a new workspace's welcome choice, or the
 * options of a message the service rejected, which the history does not hold.
 */
export function keepWorkspaceChoice(key: string, choice?: RunOptions) {
  if (choice) {
    if (choice.model || choice.effort) state.choices.set(key, choice);
    else state.choices.delete(key);
  }
  known.add(key);
}

function focusSelection(id: string) {
  const selected = (group: string) =>
    byId(group).querySelector<HTMLInputElement>("input:checked");
  const target = selected(id);
  (target?.getClientRects().length ? target : selected("model-options"))?.focus(
    { preventScroll: true },
  );
}

export function wireChoices(render: () => void) {
  renderChanges = render;
  refresh(render);
  panel().addEventListener("toggle", (event) => {
    if ((event as ToggleEvent).newState !== "open") return;
    refresh(render);
    focusSelection("model-options");
  });
  panel().addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      panel().hidePopover();
      byId(
        state.selectedWorkspace ? "composer-input" : "welcome-input",
      ).focus();
    }
  });
}

export function renderComposerChoices(
  local: boolean,
  disabled: boolean,
  pending: RunOptions | undefined,
) {
  const key = state.selectedWorkspace;
  const welcome = !key;
  locked = welcome ? state.mutationBusy || !!state.pending : !local || disabled;
  if ((activeKey !== key || locked) && panel().matches?.(":popover-open"))
    panel().hidePopover();
  activeKey = key;
  show("agent-chip", !local);
  show("chat-choices", local);
  // Part of the welcome field's description, so it is read with the field.
  show("welcome-codex-note", welcome && state.welcomeAgent === "codex");
  if (!welcome && !local) return;
  const prefix = welcome ? "welcome" : "chat";
  const agent = welcome
    ? state.welcomeAgent
    : (currentWorkspace()?.agent ?? "claude-code");
  let choice = pending ?? state.choices.get(key) ?? {};
  const options = available(agent);
  const model = options.find((row) => row.id === choice.model);
  // A refresh can remove a level without changing the model. Never edit
  // an already submitted request, whose retry must carry exactly the same options.
  if (
    !pending &&
    model &&
    choice.effort &&
    !model.efforts.includes(choice.effort)
  ) {
    choice = { model: model.id };
    state.choices.set(key, choice);
  }
  const label = model?.label ?? choice.model ?? agentName(agent);
  const detail = choice.effort
    ? names[choice.effort]
    : choice.model
      ? ""
      : "Default";
  const button = byId<HTMLButtonElement>(prefix + "-model");
  enable(prefix + "-model", !locked);
  assign(button, "value", choice.model ?? "");
  brand(byId(prefix + "-brand"), agent);
  setText(prefix + "-model-label", label);
  setText(prefix + "-detail", detail);
  const summary =
    agentName(agent) +
    " · " +
    (choice.model ? label : "Default model") +
    " · " +
    (choice.effort ? names[choice.effort] : "Default") +
    " effort";
  assign(button, "title", summary + " (⌘/)");
  setAttr(
    button,
    "aria-label",
    (welcome ? "Workspace agent, model and effort" : "Model and effort") +
      ", " +
      summary,
  );
  show("agent-options", welcome);
  show("fixed-agent", !welcome);
  if (welcome)
    agents(
      (["claude-code", "codex"] as const).map((value) => ({
        value,
        label: agentName(value),
        agent: value,
      })),
      agent,
      chooseAgent,
    );
  else {
    brand(byId("fixed-brand"), agent);
    setText("fixed-name", agentName(agent));
  }
  const source = state.catalog?.[agent].models.length
    ? "Recently listed by the CLI"
    : "Suggestions";
  setText("model-source", source + ". Access depends on your sign-in.");
  show("suggestions-note", !state.catalog?.[agent].models.length);
  models(
    [
      {
        value: "",
        label: "Default",
        title: "Use " + agentName(agent) + " settings",
      },
      // Keep a previous explicit request visible if the CLI list changes.
      ...(choice.model && !model
        ? [
            {
              value: choice.model,
              label,
              title: label + " · Previous selection",
            },
          ]
        : []),
      ...options.map((row) => ({
        value: row.id,
        label: row.label,
        title: row.label + " · " + source,
      })),
    ],
    choice.model ?? "",
    chooseModel,
  );
  const supported = model?.efforts ?? levels;
  show("effort-section", !!supported.length);
  setText(
    "effort-description",
    choice.effort ? descriptions[choice.effort] : "Set by " + agentName(agent),
  );
  efforts(
    [
      { value: "", label: "Auto", title: "Default effort" },
      ...supported.map((value) => ({
        value,
        label: names[value],
        title: names[value] + " effort",
      })),
    ],
    choice.effort ?? "",
    chooseEffort,
  );
}
