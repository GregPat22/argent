import { contextBridge, ipcRenderer } from "electron";
import type { DesktopBridge, BridgeMethod, BridgeReply } from "./contracts.js";

async function invoke<T>(method: BridgeMethod, args: unknown[]): Promise<T> {
  const result = (await ipcRenderer.invoke(
    "argent:call",
    method,
    args,
  )) as BridgeReply;
  if (!result.ok) throw new Error(result.error);
  return result.value as T;
}

const bridge: DesktopBridge = {
  onAttention: (listener) => {
    ipcRenderer.on("argent:attention", (_event, id: string) => listener(id));
  },
  modelCatalog: () => invoke("modelCatalog", []),
  status: () => invoke("status", []),
  startService: () => invoke("startService", []),
  stopService: () => invoke("stopService", []),
  listWorkspaces: (before) => invoke("listWorkspaces", [before]),
  getWorkspace: (id) => invoke("getWorkspace", [id]),
  workspaceChanges: (id) => invoke("workspaceChanges", [id]),
  roadmap: (id) => invoke("roadmap", [id]),
  roadmapCandidates: (id) => invoke("roadmapCandidates", [id]),
  chooseRoadmap: (id, path) => invoke("chooseRoadmap", [id, path]),
  commandConfiguration: (id) => invoke("commandConfiguration", [id]),
  approveCommandConfiguration: (id, expected, key) =>
    invoke("approveCommandConfiguration", [id, expected, key]),
  latestRunAction: (id) => invoke("latestRunAction", [id]),
  startRunAction: (id, consent, key) =>
    invoke("startRunAction", [id, consent, key]),
  cancelRunAction: (id, run) => invoke("cancelRunAction", [id, run]),
  runCandidateReview: (id) => invoke("runCandidateReview", [id]),
  consentRunCandidate: (id, expected, key) =>
    invoke("consentRunCandidate", [id, expected, key]),
  latestCheck: (id) => invoke("latestCheck", [id]),
  runChecks: (id, consent, key) => invoke("runChecks", [id, consent, key]),
  cancelCheck: (id, check) => invoke("cancelCheck", [id, check]),
  publicationStatus: (id) => invoke("publicationStatus", [id]),
  workspaceSummaries: (ids) => invoke("workspaceSummaries", [ids]),
  reviewPublication: (id, input) => invoke("reviewPublication", [id, input]),
  publishDraft: (id, input, identity) =>
    invoke("publishDraft", [id, input, identity]),
  draftEvidence: (id, expected) => invoke("draftEvidence", [id, expected]),
  candidateReview: (id) => invoke("candidateReview", [id]),
  consentCandidate: (id, expected, key) =>
    invoke("consentCandidate", [id, expected, key]),
  createWorkspace: (repository) => invoke("createWorkspace", [repository]),
  createLocalWorkspace: (from, agent) =>
    invoke("createLocalWorkspace", [from, agent]),
  gitDefaults: (id) => invoke("gitDefaults", [id]),
  reviewStagedCommit: (id, details) =>
    invoke("reviewStagedCommit", [id, details]),
  commitStagedChanges: (id, details, expected) =>
    invoke("commitStagedChanges", [id, details, expected]),
  reviewArchive: (id) => invoke("reviewArchive", [id]),
  archiveWorkspace: (id, choice) => invoke("archiveWorkspace", [id, choice]),
  restoreWorkspace: (id) => invoke("restoreWorkspace", [id]),
  renameWorkspace: (id, name) => invoke("renameWorkspace", [id, name]),
  listRuns: (workspace, before) => invoke("listRuns", [workspace, before]),
  createRun: (workspace, task, maxRuntimeMs, key, permissionMode, options) =>
    invoke("createRun", [
      workspace,
      task,
      maxRuntimeMs,
      key,
      permissionMode,
      options,
    ]),
  getRun: (id) => invoke("getRun", [id]),
  events: (id, after) => invoke("events", [id, after]),
  artifact: (id) => invoke("artifact", [id]),
  setWorkspaceState: (id, state) => invoke("setWorkspaceState", [id, state]),
  answerPermission: (id, request, decision) =>
    invoke("answerPermission", [id, request, decision]),
  cancelRun: (id) => invoke("cancelRun", [id]),
  reconcileAgent: (id) => invoke("reconcileAgent", [id]),
  resolveRun: (id, note) => invoke("resolveRun", [id, note]),
};
contextBridge.exposeInMainWorld("argent", bridge);
