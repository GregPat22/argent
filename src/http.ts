import type { ClaudePermissions } from "./claude-permissions.js";
import type { RecoveryOwner } from "./local-agent-recovery.js";
import { parseCommandDescriptor } from "./local-command-config.js";
import { timingSafeEqual, createHash } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import {
  DomainError,
  requireString,
  TASK_CHARACTERS,
  type Run,
  type RunView,
} from "./domain.js";
import { Store } from "./store.js";
import {
  type LocalPublications,
  reviewPublication,
} from "./local-publication.js";
import { readDraftEvidence } from "./draft-evidence.js";
import { inspectArtifact } from "./artifacts.js";
import { createLocalWorkspace } from "./local-worktree.js";
import { readGitDefaults } from "./git-defaults.js";
import { commitStagedChanges, reviewStagedCommit } from "./local-commit.js";
import {
  archiveChoice,
  archiveLocalWorkspace,
  reviewLocalArchive,
} from "./local-archive.js";
import { restoreLocalWorkspace } from "./local-restore.js";
import { checkId } from "./local-checks.js";
import { SUMMARY_LIMIT, summarizeWorkspace } from "./workspace-summary.js";
import { inspectWorkspaceChanges } from "./workspace-changes.js";
import {
  chooseRoadmap,
  listRoadmapCandidates,
  readRoadmap,
} from "./roadmap-file.js";
import type {
  CandidateReviewView,
  CandidateConsentReceiptView,
} from "./local-command-views.js";

function publicRun(run: Run): Omit<Run, "leaseToken"> {
  const { leaseToken: _token, ...result } = run;
  return result;
}

const BODY_BYTES = 16384;
/** A message at its limit, when every character needs six bytes in JSON. */
const RUN_BODY_BYTES = 6 * TASK_CHARACTERS.local + BODY_BYTES;

async function readBody(
  request: IncomingMessage,
  limit = BODY_BYTES,
): Promise<Record<string, unknown>> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const part of request) {
    const chunk = Buffer.from(part as Uint8Array);
    size += chunk.length;
    if (size > limit)
      throw new DomainError(
        413,
        `Request body exceeds ${Math.floor(limit / 1024)} KiB`,
      );
    chunks.push(chunk);
  }
  let body: unknown;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString());
  } catch {
    throw new DomainError(400, "Invalid JSON body");
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new DomainError(400, "Expected a JSON object");
  }
  return body as Record<string, unknown>;
}

function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(JSON.stringify(body));
}

export interface ServerOptions {
  permissions?: ClaudePermissions;
  artifactRoot?: string;
  /** Enables real local worktree workspaces (spec 0013) under this folder. */
  worktreeRoot?: string;
  /** Stable single-host operator supplied by the service, never by a request. */
  localCommandOperatorId?: string;
  localChecks?: boolean;
  /** Only the local desktop explicitly enables GitHub publication. */
  publisher?: LocalPublications;
  instanceId?: string;
  recoveryOwner?: RecoveryOwner | undefined;
  checkClaudeReadiness?: () => Promise<void>;
  checkCodexReadiness?: () => Promise<void>;
  /** Identity of the code this service runs; the desktop refuses another build. */
  build?: string;
  onStop?: () => void;
}

export function makeServer(
  store: Store,
  token: string,
  options: ServerOptions = {},
): Server {
  if (token.length < 32)
    throw new Error("API token must contain at least 32 characters");
  if (options.localCommandOperatorId !== undefined) {
    requireString(
      options.localCommandOperatorId,
      "local command operator",
      128,
    );
    if (!options.worktreeRoot)
      throw new Error(
        "Command approvals require local execution configuration",
      );
  }
  const expected = createHash("sha256").update(`Bearer ${token}`).digest();
  const liveRun = (run: Run): RunView => {
    const view: RunView = publicRun(run);
    const prompt =
      run.status === "running" && options.permissions?.pending(run.id);
    if (prompt) view.permissionRequest = prompt;
    return view;
  };
  const readiness = new Map<string, Promise<void>>();
  const server = createServer((request, response) => {
    void (async () => {
      // Deny browser-origin requests: M0 is an operator API with no CORS surface.
      if (request.headers.origin)
        throw new DomainError(
          403,
          "Browser origins are not supported by this prototype",
        );
      const supplied = createHash("sha256")
        .update(request.headers.authorization ?? "")
        .digest();
      if (!timingSafeEqual(expected, supplied))
        throw new DomainError(401, "Unauthorized");
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      const parts = url.pathname.split("/").filter(Boolean);
      const method = request.method;
      // Agent routes cannot expose checks or dormant command ownership.
      if (parts[0] === "runs" && parts.length >= 2)
        store.requireAgentRun(parts[1]!);
      if (method === "GET" && url.pathname === "/health") {
        send(response, 200, {
          status: "ok",
          milestone: options.instanceId ? "P1" : "M0",
          simulation: true,
          instanceId: options.instanceId ?? null,
          build: options.build ?? null,
        });
      } else if (
        parts[0] === "workspaces" &&
        parts[2] === "publication" &&
        ((parts.length === 3 && (method === "GET" || method === "POST")) ||
          (parts.length === 4 && parts[3] === "review" && method === "POST"))
      ) {
        const { publisher, worktreeRoot, localCommandOperatorId } = options;
        if (
          !publisher ||
          !worktreeRoot ||
          !localCommandOperatorId ||
          !options.localChecks
        )
          throw new DomainError(
            409,
            "GitHub publication is unavailable in this service",
          );
        if (url.searchParams.size)
          throw new DomainError(400, "Publication accepts no query parameters");
        const id = checkId(parts[1]);
        if (!store.getWorkspace(id).local)
          throw new DomainError(409, "Publication requires a local workspace");
        if (method === "GET") {
          send(response, 200, store.publicationStatus(id));
        } else {
          const input = await readBody(request);
          const controller = new AbortController();
          const abort = () => controller.abort();
          response.once("close", abort);
          try {
            if (response.destroyed) abort();
            const result =
              parts[3] === "review"
                ? await reviewPublication(
                    store,
                    worktreeRoot,
                    id,
                    localCommandOperatorId,
                    input,
                    controller.signal,
                  )
                : await publisher.publish(
                    store,
                    worktreeRoot,
                    id,
                    localCommandOperatorId,
                    input,
                    controller.signal,
                  );
            send(response, 200, result);
          } finally {
            response.off("close", abort);
          }
        }
      } else if (
        parts[0] === "workspaces" &&
        ((parts.length === 3 &&
          (parts[2] === "checks" || parts[2] === "run-actions") &&
          (method === "GET" || method === "POST")) ||
          (parts.length === 5 &&
            (parts[2] === "checks" || parts[2] === "run-actions") &&
            parts[4] === "cancel" &&
            method === "POST"))
      ) {
        if (
          !options.localChecks ||
          !options.worktreeRoot ||
          !options.localCommandOperatorId
        )
          throw new DomainError(409, "Local checks are not enabled");
        if (url.searchParams.size)
          throw new DomainError(400, "Checks accept no query parameters");
        const action = parts[2] === "run-actions" ? "setup-run" : "setup-test";
        const workspaceId = checkId(parts[1]),
          operator = options.localCommandOperatorId;
        const controller = new AbortController();
        const abort = () =>
          controller.abort(new DomainError(408, "Check request disconnected"));
        response.once("close", abort);
        try {
          if (method === "GET") {
            send(
              response,
              200,
              await store.localChecks.latest(
                options.worktreeRoot,
                workspaceId,
                operator,
                controller.signal,
                action,
              ),
            );
          } else {
            const body = await readBody(request);
            if (parts.length === 5) {
              if (Object.keys(body).length)
                throw new DomainError(400, "Expected an empty body");
              const id = checkId(parts[3]);
              store.localChecks.view(id, workspaceId, operator, action);
              store.cancel(id);
              send(
                response,
                200,
                store.localChecks.view(id, workspaceId, operator, action),
              );
            } else {
              if (
                Object.keys(body).length !== 1 ||
                !Object.hasOwn(body, "consentId")
              )
                throw new DomainError(400, "Expected only consentId");
              const job = await store.localChecks.enqueue(
                options.worktreeRoot,
                workspaceId,
                operator,
                checkId(body.consentId),
                requireString(
                  request.headers["idempotency-key"],
                  "Idempotency-Key",
                  128,
                ),
                controller.signal,
                action,
              );
              send(
                response,
                202,
                store.localChecks.view(
                  job.run.id,
                  workspaceId,
                  operator,
                  action,
                ),
              );
            }
          }
        } finally {
          response.off("close", abort);
        }
      } else if (
        parts[0] === "workspaces" &&
        ((parts.length === 4 &&
          parts[2] === "draft-evidence" &&
          method === "GET") ||
          (parts.length === 3 &&
            (((parts[2] === "candidate-review" ||
              parts[2] === "run-candidate-review") &&
              method === "GET") ||
              ((parts[2] === "candidate-consents" ||
                parts[2] === "run-candidate-consents") &&
                method === "POST"))))
      ) {
        const action = parts[2]!.startsWith("run-")
          ? "setup-run"
          : "setup-test";
        if (!options.worktreeRoot || !options.localCommandOperatorId)
          throw new DomainError(409, "Local candidate review is not enabled");
        if (url.searchParams.size)
          throw new DomainError(
            400,
            "Candidate review accepts no query parameters",
          );
        const controller = new AbortController();
        const abort = () =>
          controller.abort(
            new DomainError(408, "Candidate review request disconnected"),
          );
        response.once("close", abort);
        try {
          if (parts[2] === "draft-evidence") {
            if (!options.localChecks)
              throw new DomainError(409, "Local checks are not enabled");
            send(
              response,
              200,
              await readDraftEvidence(
                store,
                options.worktreeRoot,
                parts[1]!,
                options.localCommandOperatorId,
                parts[3]!,
                controller.signal,
              ),
            );
          } else if (method === "GET") {
            const { review, approved, receipt } =
              await store.localCommandConsents.inspect(
                options.worktreeRoot,
                parts[1]!,
                options.localCommandOperatorId,
                controller.signal,
                action,
              );
            send(response, 200, {
              kind: "local-candidate-review",
              ...(action === "setup-run" ? { action } : {}),
              workspaceId: parts[1]!,
              identity: review.identity,
              policyVersion: review.policyVersion,
              baseSha: review.observation.baseSha,
              headSha: review.observation.headSha,
              treeId: review.observation.treeId,
              configurationState: review.configuration,
              // Review freshly matched this source at the workspace base.
              // The reusable approval may originally have been recorded at an older base.
              configuration: parseCommandDescriptor({
                ...approved.descriptor,
                source: {
                  ...approved.descriptor.source,
                  baseSha: review.observation.baseSha,
                },
              }),
              approvalId: approved.id,
              files: review.files,
              judgingChanges: review.judgingChanges,
              summary: review.summary,
              consent: receipt
                ? { id: receipt.id, createdAt: receipt.createdAt }
                : null,
              executionAllowed: false,
              tested: false,
            } satisfies CandidateReviewView);
          } else {
            const body = await readBody(request);
            if (
              Object.keys(body).length !== 1 ||
              !Object.hasOwn(body, "expectedReviewIdentity")
            )
              throw new DomainError(
                400,
                "Expected only expectedReviewIdentity",
              );
            const receipt = await store.localCommandConsents.consent(
              options.worktreeRoot,
              parts[1]!,
              options.localCommandOperatorId,
              requireString(body.expectedReviewIdentity, "expected review", 64),
              requireString(
                request.headers["idempotency-key"],
                "Idempotency-Key",
                128,
              ),
              controller.signal,
              action,
            );
            send(response, 200, {
              kind: "local-candidate-consent-receipt",
              ...(action === "setup-run" ? { action } : {}),
              workspaceId: receipt.binding.workspaceId,
              id: receipt.id,
              reviewIdentity: receipt.binding.reviewIdentity,
              headSha: receipt.binding.headSha,
              createdAt: receipt.createdAt,
              historical: true,
              executionAllowed: false,
              tested: false,
            } satisfies CandidateConsentReceiptView);
          }
        } finally {
          response.off("close", abort);
        }
      } else if (
        method === "POST" &&
        url.pathname === "/service/stop" &&
        options.onStop
      ) {
        // Do not leave the stop request's keep-alive socket serving polls while
        // the desktop service drains an interrupted worker and closes the server.
        response.setHeader("Connection", "close");
        send(response, 202, { stopping: true });
        queueMicrotask(options.onStop);
      } else if (method === "GET" && url.pathname === "/workspace-summaries") {
        // Store reads only: no repository, no network, no check freshness.
        const ids = url.searchParams.getAll("id");
        if (
          url.searchParams.size !== ids.length ||
          ids.length > SUMMARY_LIMIT ||
          new Set(ids).size !== ids.length
        )
          throw new DomainError(400, "Expected up to 100 distinct id values");
        send(response, 200, {
          items: ids.map((id) => {
            const summary = summarizeWorkspace(
              store,
              checkId(id),
              options.localChecks ? options.localCommandOperatorId : undefined,
            );
            if (
              summary.agent?.status === "running" &&
              options.permissions?.pending(summary.agent.id)
            )
              summary.agent.awaitingPermission = true;
            return summary;
          }),
        });
      } else if (method === "GET" && url.pathname === "/workspaces") {
        send(
          response,
          200,
          store.listWorkspaces(
            Number(url.searchParams.get("limit") ?? 50),
            url.searchParams.get("before") ?? undefined,
          ),
        );
      } else if (method === "POST" && url.pathname === "/workspaces") {
        const body = await readBody(request);
        if (body.source === "local") {
          if (!options.worktreeRoot)
            throw new DomainError(
              409,
              "Local execution is not enabled in this service",
            );
          send(
            response,
            201,
            await createLocalWorkspace(
              store,
              options.worktreeRoot,
              body.path,
              body.agent,
            ),
          );
        } else {
          if (body.agent !== undefined)
            throw new DomainError(
              400,
              "Simulated workspaces have no agent choice",
            );
          send(response, 201, store.createWorkspace(body.repository));
        }
      } else if (
        parts[0] === "workspaces" &&
        parts.length === 3 &&
        ((parts[2] === "command-configuration" && method === "GET") ||
          (parts[2] === "command-approvals" && method === "POST"))
      ) {
        if (!options.worktreeRoot || !options.localCommandOperatorId)
          throw new DomainError(409, "Local command approvals are not enabled");
        if (url.searchParams.size)
          throw new DomainError(
            400,
            "Command approvals accept no query parameters",
          );
        const controller = new AbortController();
        const abort = () =>
          controller.abort(
            new DomainError(408, "Command approval request disconnected"),
          );
        response.once("close", abort);
        try {
          if (method === "GET") {
            const { candidate, approval } =
              await store.localCommandApprovals.inspect(
                options.worktreeRoot,
                parts[1]!,
                options.localCommandOperatorId,
                controller.signal,
              );
            send(response, 200, {
              kind: "local-command-configuration",
              workspaceId: parts[1]!,
              configuration: candidate,
              approval: approval
                ? { id: approval.id, approvedAt: approval.approvedAt }
                : null,
              executionAllowed: false,
            });
          } else {
            const body = await readBody(request);
            if (
              Object.keys(body).length !== 1 ||
              !Object.hasOwn(body, "expectedCandidateIdentity")
            )
              throw new DomainError(
                400,
                "Expected only expectedCandidateIdentity",
              );
            const receipt = await store.localCommandApprovals.approve(
              options.worktreeRoot,
              parts[1]!,
              options.localCommandOperatorId,
              requireString(
                body.expectedCandidateIdentity,
                "expected candidate",
                64,
              ),
              requireString(
                request.headers["idempotency-key"],
                "Idempotency-Key",
                128,
              ),
              controller.signal,
            );
            send(response, 200, {
              kind: receipt.kind,
              workspaceId: receipt.workspaceId,
              approval: {
                id: receipt.approval.id,
                workspaceId: receipt.approval.workspaceId,
                descriptor: receipt.approval.descriptor,
                approvedAt: receipt.approval.approvedAt,
              },
              event: receipt.event,
              historical: true,
              executionAllowed: false,
            });
          }
        } finally {
          response.off("close", abort);
        }
      } else if (
        parts[0] === "workspaces" &&
        parts.length === 3 &&
        (parts[2] === "commit-review" || parts[2] === "commits") &&
        method === "POST"
      ) {
        if (!options.worktreeRoot)
          throw new DomainError(
            409,
            "Local execution is not enabled in this service",
          );
        const reading = parts[2] === "commit-review";
        const body = await readBody(request);
        if (
          url.searchParams.size ||
          !Object.hasOwn(body, "details") ||
          Object.keys(body).length !== (reading ? 1 : 2) ||
          (!reading && !Object.hasOwn(body, "expectedIdentity"))
        )
          throw new DomainError(
            400,
            "Expected commit details and, for confirmation, the reviewed identity",
          );
        const controller = new AbortController();
        const abort = () => controller.abort();
        response.once("close", abort);
        try {
          if (response.destroyed) controller.abort();
          const result = reading
            ? await reviewStagedCommit(
                store,
                options.worktreeRoot,
                parts[1]!,
                body.details,
                controller.signal,
              )
            : await commitStagedChanges(
                store,
                options.worktreeRoot,
                parts[1]!,
                body.details,
                body.expectedIdentity,
                controller.signal,
              );
          send(response, 200, result);
        } finally {
          response.off("close", abort);
        }
      } else if (
        parts[0] === "workspaces" &&
        parts.length === 3 &&
        (parts[2] === "archive-review" || parts[2] === "git-defaults") &&
        method === "GET"
      ) {
        if (!options.worktreeRoot)
          throw new DomainError(
            409,
            "Local execution is not enabled in this service",
          );
        if (url.searchParams.size)
          throw new DomainError(
            400,
            "This reading accepts no query parameters",
          );
        const reading =
          parts[2] === "git-defaults" ? readGitDefaults : reviewLocalArchive;
        const controller = new AbortController();
        const abort = () => controller.abort();
        response.once("close", abort);
        try {
          if (response.destroyed) controller.abort();
          send(
            response,
            200,
            await reading(
              store,
              options.worktreeRoot,
              parts[1]!,
              controller.signal,
            ),
          );
        } finally {
          response.off("close", abort);
        }
      } else if (
        parts[0] === "workspaces" &&
        parts.length === 3 &&
        parts[2] === "archive" &&
        method === "POST"
      ) {
        if (!options.worktreeRoot)
          throw new DomainError(
            409,
            "Local execution is not enabled in this service",
          );
        const choice = archiveChoice(await readBody(request));
        if (url.searchParams.size)
          throw new DomainError(400, "Archive accepts no query parameters");
        const controller = new AbortController();
        const abort = () => controller.abort();
        response.once("close", abort);
        try {
          if (response.destroyed) controller.abort();
          send(
            response,
            200,
            await archiveLocalWorkspace(
              store,
              options.worktreeRoot,
              parts[1]!,
              choice,
              controller.signal,
            ),
          );
        } finally {
          response.off("close", abort);
        }
      } else if (
        parts[0] === "workspaces" &&
        parts.length === 3 &&
        parts[2] === "restore" &&
        method === "POST"
      ) {
        if (!options.worktreeRoot)
          throw new DomainError(
            409,
            "Local execution is not enabled in this service",
          );
        const body = await readBody(request);
        if (url.searchParams.size || Object.keys(body).length)
          throw new DomainError(400, "Expected an empty restore request");
        const controller = new AbortController();
        const abort = () => controller.abort();
        response.once("close", abort);
        try {
          if (response.destroyed) controller.abort();
          send(
            response,
            200,
            await restoreLocalWorkspace(
              store,
              options.worktreeRoot,
              parts[1]!,
              controller.signal,
            ),
          );
        } finally {
          response.off("close", abort);
        }
      } else if (
        parts[0] === "workspaces" &&
        parts.length === 3 &&
        (((parts[2] === "roadmap" || parts[2] === "roadmap-candidates") &&
          method === "GET") ||
          (parts[2] === "roadmap-choice" && method === "POST"))
      ) {
        // The roadmap card's reads: Git objects at the recorded base only,
        // and a choice the service accepts only from its own listing.
        if (!options.worktreeRoot)
          throw new DomainError(
            409,
            "Local execution is not enabled in this service",
          );
        if (url.searchParams.size)
          throw new DomainError(
            400,
            "Roadmap reads accept no query parameters",
          );
        const controller = new AbortController();
        const abort = () =>
          controller.abort(
            new DomainError(408, "Roadmap request disconnected"),
          );
        response.once("close", abort);
        try {
          if (parts[2] === "roadmap-choice") {
            const body = await readBody(request);
            if (Object.keys(body).length !== 1 || !Object.hasOwn(body, "path"))
              throw new DomainError(400, "Expected only path");
            send(
              response,
              200,
              await chooseRoadmap(
                store,
                options.worktreeRoot,
                parts[1]!,
                body.path,
                Date.now,
                controller.signal,
              ),
            );
          } else
            send(
              response,
              200,
              await (
                parts[2] === "roadmap" ? readRoadmap : listRoadmapCandidates
              )(store, options.worktreeRoot, parts[1]!, controller.signal),
            );
        } finally {
          response.off("close", abort);
        }
      } else if (
        parts[0] === "workspaces" &&
        parts.length === 3 &&
        parts[2] === "changes" &&
        method === "GET"
      ) {
        if (!options.worktreeRoot)
          throw new DomainError(
            409,
            "Local execution is not enabled in this service",
          );
        if (url.searchParams.size)
          throw new DomainError(
            400,
            "Workspace changes accept no query parameters",
          );
        const controller = new AbortController();
        const abort = () =>
          controller.abort(
            new DomainError(408, "Changes request disconnected"),
          );
        response.once("close", abort);
        try {
          const changes = await inspectWorkspaceChanges(
            store,
            options.worktreeRoot,
            parts[1]!,
            controller.signal,
          );
          send(response, 200, changes);
        } finally {
          response.off("close", abort);
        }
      } else if (
        parts[0] === "workspaces" &&
        parts.length === 3 &&
        parts[2] === "runs" &&
        method === "GET"
      ) {
        const page = store.listRuns(
          parts[1]!,
          Number(url.searchParams.get("limit") ?? 50),
          url.searchParams.get("before") ?? undefined,
        );
        send(response, 200, { ...page, items: page.items.map(liveRun) });
      } else if (
        parts[0] === "workspaces" &&
        parts.length === 2 &&
        method === "GET"
      ) {
        send(response, 200, store.getWorkspace(parts[1]!));
      } else if (
        parts[0] === "runs" &&
        parts.length === 3 &&
        parts[2] === "reconcile-agent" &&
        method === "POST"
      ) {
        const body = await readBody(request);
        if (Object.keys(body).length || url.searchParams.size)
          throw new DomainError(
            400,
            "Agent reconciliation accepts only the run ID",
          );
        if (!options.recoveryOwner)
          throw new DomainError(
            409,
            "Process identity is unavailable in this service. The workspace stays blocked.",
          );
        send(
          response,
          200,
          publicRun(
            store.reconcileAgentGroup(parts[1]!, options.recoveryOwner),
          ),
        );
      } else if (
        parts[0] === "runs" &&
        parts.length === 3 &&
        parts[2] === "resolve" &&
        method === "POST"
      ) {
        const body = await readBody(request);
        send(
          response,
          200,
          publicRun(store.resolveSimulation(parts[1]!, body.note)),
        );
      } else if (
        parts[0] === "runs" &&
        parts.length === 3 &&
        parts[2] === "artifact" &&
        method === "GET" &&
        options.artifactRoot
      ) {
        send(
          response,
          200,
          inspectArtifact(store, options.artifactRoot, parts[1]!),
        );
      } else if (
        parts[0] === "workspaces" &&
        parts.length === 3 &&
        method === "POST" &&
        parts[2] === "name"
      ) {
        const body = await readBody(request);
        if (url.searchParams.size || Object.keys(body).length !== 1)
          throw new DomainError(400, "Expected only a name");
        send(response, 200, store.renameWorkspace(parts[1]!, body.name));
      } else if (
        parts[0] === "workspaces" &&
        parts.length === 3 &&
        method === "POST" &&
        ["start", "stop"].includes(parts[2]!)
      ) {
        send(
          response,
          200,
          store.setWorkspaceState(
            parts[1]!,
            parts[2] === "start" ? "running" : "stopped",
          ),
        );
      } else if (
        parts[0] === "runs" &&
        parts.length === 1 &&
        method === "POST"
      ) {
        const body = await readBody(request, RUN_BODY_BYTES);
        if (typeof body.workspaceId !== "string")
          throw new DomainError(400, "workspaceId is required");
        const workspaceId = body.workspaceId;
        const key = request.headers["idempotency-key"];
        if (body.agent !== undefined)
          throw new DomainError(400, "The agent belongs to the workspace");
        if (body.options !== undefined && body.claudeOptions !== undefined)
          throw new DomainError(400, "Conflicting run options");
        const choices =
          body.options === undefined ? body.claudeOptions : body.options;
        if (options.checkClaudeReadiness || options.checkCodexReadiness) {
          const inspect = () =>
            store.inspectRunSubmission(
              workspaceId,
              body.task,
              key,
              body.maxRuntimeMs,
              body.permissionMode,
              choices,
            );
          const { agent, previous } = inspect();
          if (previous) return send(response, 202, publicRun(previous));
          if (agent) {
            const probe =
              agent === "codex"
                ? options.checkCodexReadiness
                : options.checkClaudeReadiness;
            if (!probe)
              throw new DomainError(409, "Agent unavailable in this service");
            // Only share concurrent probes for the same CLI.
            const pending =
              readiness.get(agent) ??
              probe().finally(() => readiness.delete(agent));
            readiness.set(agent, pending);
            try {
              await pending;
            } catch (error) {
              const accepted = inspect().previous;
              if (accepted) return send(response, 202, publicRun(accepted));
              throw error;
            }
          }
        }
        send(
          response,
          202,
          publicRun(
            store.createRun(
              workspaceId,
              body.task,
              key,
              body.maxRuntimeMs,
              undefined,
              body.permissionMode,
              choices,
            ),
          ),
        );
      } else if (
        parts[0] === "runs" &&
        parts.length === 2 &&
        method === "GET"
      ) {
        send(response, 200, liveRun(store.getRun(parts[1]!)));
      } else if (
        parts[0] === "runs" &&
        parts.length === 3 &&
        parts[2] === "permission" &&
        method === "POST" &&
        options.permissions
      ) {
        const { permissions } = options;
        const body = await readBody(request);
        if (
          url.searchParams.size ||
          Object.keys(body).length !== 2 ||
          (body.decision !== "full" && body.decision !== "deny")
        )
          throw new DomainError(
            400,
            "Expected a permission request and decision.",
          );
        const id = checkId(parts[1]);
        permissions.answer(id, checkId(body.requestId), body.decision);
        send(response, 200, liveRun(store.getRun(id)));
      } else if (
        parts[0] === "runs" &&
        parts.length === 3 &&
        parts[2] === "cancel" &&
        method === "POST"
      ) {
        send(response, 200, publicRun(store.cancel(parts[1]!)));
      } else if (
        parts[0] === "runs" &&
        parts.length === 3 &&
        parts[2] === "events" &&
        method === "GET"
      ) {
        const after = Number(url.searchParams.get("after") ?? 0);
        const limit = Number(url.searchParams.get("limit") ?? 100);
        const events = store.events(parts[1]!, after, limit);
        send(response, 200, {
          events,
          nextCursor: events.at(-1)?.cursor ?? after,
        });
      } else {
        throw new DomainError(404, "Route not found");
      }
    })().catch((error: unknown) => {
      if (response.destroyed) return;
      send(response, error instanceof DomainError ? error.status : 500, {
        error: error instanceof DomainError ? error.message : "Internal error",
      });
    });
  });
  server.requestTimeout = 10000;
  server.headersTimeout = 10000;
  return server;
}
