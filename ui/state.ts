// Renderer state. The local service stays authoritative; this only mirrors what
// it returned, plus per-window preferences and the one uncertain submission.
import type { ModelCatalog } from "../src/desktop/model-catalog.js";
import type { Head } from "./cards.js";
import { MESSAGE_CHARACTERS } from "./model.js";
import type {
  ArtifactView,
  WorkspaceSummary,
} from "../src/desktop/contracts.js";
import type {
  RunOptions,
  LocalAgent,
  PermissionMode,
  RunEvent,
  RunStatus,
  RunView,
  Workspace,
} from "../src/domain.js";

export interface Pending {
  workspaceId: string;
  task: string;
  maxRuntimeMs: number;
  key: string;
  permissionMode?: PermissionMode;
  options?: RunOptions;
}

export interface TurnRecord {
  events: RunEvent[];
  cursor: number;
  /** Null follows the latest page; a number pins an earlier page during polling. */
  eventPageStart: number | null;
  artifact: ArtifactView | null;
  artifactError: string;
  /** Terminal, all events read and any record fetched: no more polling. */
  settled: boolean;
}

export const state = {
  workspaces: [] as Workspace[],
  runs: [] as RunView[],
  selectedWorkspace: "",
  /** The workspace whose messages have been read since it was selected. */
  runsLoaded: "",
  /** The selected workspace whose messages could not be read since it was selected. */
  runsFailed: "",
  workspaceCursor: null as string | null,
  runCursor: null as string | null,
  workspacePaging: false,
  runPaging: false,
  connected: false,
  /** A service from a different Argent build is running: stop it to continue. */
  otherBuild: false,
  mutationBusy: false,
  /** The archive or restore this window asked for and is waiting on. */
  moving: null as { workspaceId: string; label: string } | null,
  sending: false,
  pending: null as Pending | null,
  turns: new Map<string, TurnRecord>(),
  /** Last status seen for each run, to notice a run finishing while watched. */
  seen: new Map<string, RunStatus>(),
  /** Runs that finished while this window watched them: their marks strike in. */
  struck: new Set<string>(),
  showEarlier: new Set<string>(),
  /** Unsent text by workspace; the welcome screen's is under `WELCOME`. */
  drafts: new Map<string, string>(),
  permission: new Map<string, PermissionMode>(),
  welcomeAgent: "claude-code" as LocalAgent,
  catalog: undefined as ModelCatalog | undefined,
  choices: new Map<string, RunOptions>(),
  limits: new Map<string, number>(),
  syncedAt: 0,
  /**
   * Each local workspace's summary from the store, read with the poll. A
   * workspace without one shows no reason line until it is read.
   */
  summaries: new Map<string, WorkspaceSummary>(),
  /** Commit receipts observed by this window, retained across workspace switches. */
  commits: new Map<string, Head>(),
  /** The sidebar is collapsed to its rail: a display preference. */
  rail: false,
  /** Repositories whose Archived group the person folded: a display preference. */
  foldedArchives: new Set<string>(),
};

export function currentWorkspace(): Workspace | undefined {
  return state.workspaces.find(
    (workspace) => workspace.id === state.selectedWorkspace,
  );
}

export function turnRecord(runId: string): TurnRecord {
  let record = state.turns.get(runId);
  if (!record) {
    record = {
      events: [],
      cursor: 0,
      eventPageStart: null,
      artifact: null,
      artifactError: "",
      settled: false,
    };
    state.turns.set(runId, record);
  }
  return record;
}

export const WELCOME = "welcome";
const DRAFTS = "argent.drafts";

/** Keeps unsent text for this workspace, here and across restarts. */
export function keepDraft(key: string, text: string): void {
  if ((state.drafts.get(key) ?? "") === text) return;
  if (text) state.drafts.set(key, text);
  else state.drafts.delete(key);
  try {
    if (state.drafts.size)
      localStorage.setItem(
        DRAFTS,
        JSON.stringify(Array.from(state.drafts.entries())),
      );
    else localStorage.removeItem(DRAFTS);
  } catch {
    /* A draft that cannot be saved stays in this window. */
  }
}

function restoreDrafts(): void {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(DRAFTS) ?? "[]");
    if (Array.isArray(saved))
      for (const entry of saved)
        if (
          Array.isArray(entry) &&
          typeof entry[0] === "string" &&
          typeof entry[1] === "string"
        )
          state.drafts.set(entry[0], entry[1]);
  } catch {
    /* Damaged drafts must not prevent launch. */
  }
}

function restoreFolds(): void {
  try {
    const keys: unknown = JSON.parse(
      localStorage.getItem("argent.folded-archives") ?? "[]",
    );
    if (Array.isArray(keys))
      state.foldedArchives = new Set(
        keys.filter((key): key is string => typeof key === "string"),
      );
  } catch {
    /* Every group opens when the saved folds cannot be read. */
  }
}

export function persistFolds(): void {
  try {
    if (state.foldedArchives.size)
      localStorage.setItem(
        "argent.folded-archives",
        JSON.stringify(Array.from(state.foldedArchives)),
      );
    else localStorage.removeItem("argent.folded-archives");
  } catch {
    /* A display preference that cannot be saved lasts for this window. */
  }
}

export function restore(): void {
  try {
    // Launch opens on the welcome screen; drop the selection earlier builds kept.
    localStorage.removeItem("argent.selection");
    state.rail = localStorage.getItem("argent.sidebar") === "rail";
    restoreFolds();
    restoreDrafts();
    const value: unknown = JSON.parse(
      localStorage.getItem("argent.pending") ?? "null",
    );
    if (value && typeof value === "object") {
      const row = value as Record<string, unknown>;
      if (
        typeof row.workspaceId === "string" &&
        typeof row.task === "string" &&
        row.task.length <= MESSAGE_CHARACTERS.local &&
        typeof row.maxRuntimeMs === "number" &&
        typeof row.key === "string"
      ) {
        state.pending = {
          workspaceId: row.workspaceId,
          task: row.task,
          maxRuntimeMs: row.maxRuntimeMs,
          key: row.key,
          ...(row.options && typeof row.options === "object"
            ? { options: row.options as RunOptions }
            : {}),
          ...(row.permissionMode === "edits" || row.permissionMode === "full"
            ? { permissionMode: row.permissionMode }
            : {}),
        };
      }
    }
  } catch {
    /* A corrupt optional preference must not prevent launch. */
  }
}

export function persist(): void {
  try {
    if (state.pending)
      localStorage.setItem("argent.pending", JSON.stringify(state.pending));
    else localStorage.removeItem("argent.pending");
  } catch {
    /* The service remains authoritative when browser preferences are unavailable. */
  }
}

/** The rail is kept across launches; the expanded sidebar is the default. */
export function persistRail(): void {
  try {
    if (state.rail) localStorage.setItem("argent.sidebar", "rail");
    else localStorage.removeItem("argent.sidebar");
  } catch {
    /* A display preference that cannot be saved lasts for this window. */
  }
}
