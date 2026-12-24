// Late-bound application actions, so view modules can trigger work without
// importing the orchestrator (which imports them).
import type {
  DesktopBridge,
  PublicationStatus,
} from "../src/desktop/contracts.js";

const bridge = window.argent;

export function hasBridge(): boolean {
  return !!bridge;
}

export function api(): DesktopBridge {
  if (!bridge)
    throw new Error(
      "Open Argent from the installed desktop application to connect to its local service.",
    );
  return bridge;
}

export const actions = {
  render: (): void => {},
  refresh: async (): Promise<void> => {},
  selectWorkspace: (_id: string): void => {},
  mutate: async (_action: () => Promise<void>): Promise<void> => {},
  showError: (_error: unknown, _workspaceId?: string): void => {},
  clearError: (): void => {},
  addRepository: (): void => {},
  newWorkspaceFrom: (_id: string): void => {},
  restoreWorkspace: (_id: string): void => {},
  openDemo: (): void => {},
  openSettings: (): void => {},
  openPalette: (): void => {},
  reconcileAgent: (_id: string): void => {},
  resolveRun: (_id: string): void => {},
  focusComposer: (): void => {},
  /** A commit made through Argent's Commit dialog in this window. */
  noteCommit: (_workspaceId: string, _sha: string): void => {},
  /**
   * Read a workspace again after a mutation whose response is not the
   * workspace, and drop any poll still holding what it read before.
   */
  rereadWorkspace: async (_id: string): Promise<void> => {},
  /**
   * A publication action ended. A successful one hands over the receipt the
   * service returned; an uncertain one asks for the receipt to be read.
   */
  notePublication: (
    _workspaceId: string,
    _receipt?: PublicationStatus,
  ): void => {},
};
