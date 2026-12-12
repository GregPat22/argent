import type { LocalAgent } from "../src/domain.js";

export function agentName(agent: LocalAgent | undefined): string {
  return agent === "codex" ? "Codex" : "Claude Code";
}
