// Which agent an additional workspace gets. The first workspace takes the
// welcome composer's choice instead. Closing the dialog creates nothing.
import type { LocalAgent } from "../src/domain.js";
import { byId, setText, show } from "./dom.js";
import { readableError } from "./model.js";
import { brand } from "./run-choices.js";
import { state } from "./state.js";

const AGENTS: LocalAgent[] = ["claude-code", "codex"];
const dialog = () => byId<HTMLDialogElement>("agent-dialog");
const radio = (agent: LocalAgent) =>
  byId<HTMLInputElement>("new-agent-" + agent);
let create: ((agent: LocalAgent) => void) | null = null;

/** Without a repository, the folder is chosen in the next step. */
export function askAgent(
  repository: string | null,
  chosen: (agent: LocalAgent) => void,
): void {
  if (dialog().open) return;
  create = chosen;
  setText("agent-dialog-repository", repository ?? "");
  show("agent-dialog-repository", repository !== null);
  setText(
    "agent-dialog-submit",
    repository === null ? "Choose repository…" : "Create workspace",
  );
  show("agent-dialog-error", false);
  for (const agent of AGENTS) {
    brand(byId("new-agent-" + agent + "-brand"), agent);
    radio(agent).checked = agent === "claude-code";
  }
  dialog().showModal();
  radio("claude-code").focus();
}

export function wireNewWorkspace(): void {
  byId("agent-form").addEventListener("submit", (event) => {
    event.preventDefault();
    // A closing dialog still fades: a second Enter must not create again.
    if (!dialog().open || !create) return;
    if (!state.connected) {
      setText(
        "agent-dialog-error",
        readableError(
          new Error(
            "The local execution service is disconnected. Reconnect to continue.",
          ),
        ),
      );
      show("agent-dialog-error", true);
      return;
    }
    const chosen = create;
    create = null;
    dialog().close();
    chosen(radio("codex").checked ? "codex" : "claude-code");
  });
}
