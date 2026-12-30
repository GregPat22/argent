import type {
  PublicationStatus,
  PublicationReview,
  PublicationInput,
} from "../publication-record.js";
export type {
  PublicationStatus,
  PublicationReview,
  PublicationInput,
} from "../publication-record.js";
import type { DraftEvidencePreview } from "../draft-evidence.js";

import type {
  CommitDetails,
  StagedReview,
  CommitReceipt,
} from "../local-commit.js";
import type { GitDefaults } from "../git-defaults.js";
import type { ArchiveChoice, ArchiveReview } from "../local-archive.js";
export type {
  ArchiveChoice,
  ArchiveClass,
  ArchiveItem,
  ArchiveList,
  ArchiveReview,
} from "../local-archive.js";
import type { LocalCheckView } from "../local-checks.js";
import type { WorkspaceSummary } from "../workspace-summary.js";
import type { RoadmapCandidates, RoadmapReading } from "../roadmap-file.js";
export type {
  RoadmapCandidates,
  RoadmapFile,
  RoadmapReading,
  RoadmapRefusal,
} from "../roadmap-file.js";
export type {
  SummaryAgentRun,
  SummaryCheck,
  SummaryPublication,
  WorkspaceSummary,
} from "../workspace-summary.js";
export type { LocalCheckView } from "../local-checks.js";
import type {
  RunOptions,
  LocalAgent,
  Evidence,
  Page,
  PermissionMode,
  RunEvent,
  RunView,
  Workspace,
  WorkspaceChanges,
} from "../domain.js";
import type { LocalCommandConfigDescriptor } from "../local-command-config.js";
import type {
  CandidateReviewView,
  CandidateConsentReceiptView,
} from "../local-command-views.js";
export type {
  CandidateReviewView,
  CandidateConsentReceiptView,
} from "../local-command-views.js";

export interface ServiceStatus {
  connected: boolean;
  /** A live service of a different Argent build holds the data folder. */
  otherBuild: boolean;
  engine: "local";
}

export interface ArtifactView {
  evidence: Evidence;
  content: unknown;
  simulation: boolean;
}

/**
 * One fresh reading of the configuration at the workspace's base commit and
 * its approval. It is display data and never permission to run a command.
 */
export interface CommandConfigurationView {
  kind: "local-command-configuration";
  workspaceId: string;
  configuration: LocalCommandConfigDescriptor | null;
  approval: { id: string; approvedAt: number } | null;
  executionAllowed: false;
}

/** A historical audit receipt. The current state is always read again. */
export interface CommandApprovalReceiptView {
  kind: "local-command-approval-receipt";
  workspaceId: string;
  approval: {
    id: string;
    workspaceId: string;
    descriptor: LocalCommandConfigDescriptor;
    approvedAt: number;
  };
  event: {
    cursor: number;
    type: "configuration.approved" | "configuration.reused";
    createdAt: number;
  };
  historical: true;
  executionAllowed: false;
}

export interface DesktopBridge {
  onAttention(listener: (workspaceId: string) => void): void;
  modelCatalog(): Promise<import("./model-catalog.js").ModelCatalog>;
  status(): Promise<ServiceStatus>;
  startService(): Promise<ServiceStatus>;
  stopService(): Promise<void>;
  listWorkspaces(before?: string): Promise<Page<Workspace>>;
  /**
   * A summary of each listed workspace from the store alone, for the list of
   * every workspace: no repository read and no check freshness.
   */
  workspaceSummaries(ids: string[]): Promise<WorkspaceSummary[]>;
  getWorkspace(id: string): Promise<Workspace>;
  workspaceChanges(id: string): Promise<WorkspaceChanges>;
  /** The chosen roadmap file as written at the workspace's base commit. */
  roadmap(id: string): Promise<RoadmapReading>;
  /** The text files at the base commit that Choose… offers. */
  roadmapCandidates(id: string): Promise<RoadmapCandidates>;
  /** Follows one offered file for the workspace's repository. */
  chooseRoadmap(id: string, path: string): Promise<RoadmapReading>;
  commandConfiguration(id: string): Promise<CommandConfigurationView>;
  latestRunAction(id: string): Promise<LocalCheckView | null>;
  startRunAction(
    id: string,
    consentId: string,
    key: string,
  ): Promise<LocalCheckView>;
  cancelRunAction(id: string, runId: string): Promise<LocalCheckView>;
  runCandidateReview(id: string): Promise<CandidateReviewView>;
  consentRunCandidate(
    id: string,
    expectedReviewIdentity: string,
    key: string,
  ): Promise<CandidateConsentReceiptView>;
  latestCheck(id: string): Promise<LocalCheckView | null>;
  runChecks(
    id: string,
    consentId: string,
    key: string,
  ): Promise<LocalCheckView>;
  cancelCheck(id: string, checkId: string): Promise<LocalCheckView>;
  publicationStatus(id: string): Promise<PublicationStatus | null>;
  reviewPublication(
    id: string,
    input: PublicationInput,
  ): Promise<PublicationReview>;
  publishDraft(
    id: string,
    input: PublicationInput,
    identity: string,
  ): Promise<PublicationStatus>;
  draftEvidence(
    id: string,
    expectedReviewIdentity: string,
  ): Promise<DraftEvidencePreview>;
  candidateReview(id: string): Promise<CandidateReviewView>;
  consentCandidate(
    id: string,
    expectedReviewIdentity: string,
    key: string,
  ): Promise<CandidateConsentReceiptView>;
  /**
   * Records approval of the configuration the person was shown. The renderer
   * supplies only that configuration's identity and a request key; the service
   * reads the commands again itself and refuses a different identity.
   */
  approveCommandConfiguration(
    id: string,
    expectedCandidateIdentity: string,
    key: string,
  ): Promise<CommandApprovalReceiptView>;
  createWorkspace(repository: string): Promise<Workspace>;
  /**
   * Creates a worktree workspace. The repository folder is chosen by the person
   * in a native dialog, or reused from `fromWorkspaceId`; the renderer never
   * supplies a path. Resolves to null when the dialog is cancelled. The
   * person chooses the agent in Argent's own window.
   */
  createLocalWorkspace(
    fromWorkspaceId: string | undefined,
    agent: LocalAgent,
  ): Promise<Workspace | null>;
  /** What Git knows that can fill in the commit and draft forms. */
  gitDefaults(id: string): Promise<GitDefaults>;
  reviewStagedCommit(id: string, details: CommitDetails): Promise<StagedReview>;
  commitStagedChanges(
    id: string,
    details: CommitDetails,
    expectedIdentity: string,
  ): Promise<CommitReceipt>;
  /** What archiving would delete from the worktree folder. Changes nothing. */
  reviewArchive(id: string): Promise<ArchiveReview>;
  archiveWorkspace(id: string, choice: ArchiveChoice): Promise<Workspace>;
  restoreWorkspace(id: string): Promise<Workspace>;
  renameWorkspace(id: string, name: string): Promise<Workspace>;
  listRuns(workspaceId: string, before?: string): Promise<Page<RunView>>;
  createRun(
    workspaceId: string,
    task: string,
    maxRuntimeMs: number,
    key: string,
    permissionMode?: PermissionMode,
    options?: RunOptions,
  ): Promise<RunView>;
  getRun(id: string): Promise<RunView>;
  events(
    id: string,
    after: number,
  ): Promise<{ events: RunEvent[]; nextCursor: number }>;
  artifact(id: string): Promise<ArtifactView>;
  setWorkspaceState(id: string, state: Workspace["state"]): Promise<Workspace>;
  answerPermission(
    id: string,
    requestId: string,
    decision: "full" | "deny",
  ): Promise<RunView>;
  cancelRun(id: string): Promise<RunView>;
  reconcileAgent(id: string): Promise<RunView>;
  resolveRun(id: string, note: string): Promise<RunView>;
}

export type BridgeMethod = Exclude<keyof DesktopBridge, "onAttention">;

export type BridgeReply =
  { ok: true; value: unknown } | { ok: false; error: string };

declare global {
  interface Window {
    argent?: DesktopBridge;
  }
}
