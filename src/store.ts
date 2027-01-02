import {
  requireAbsentAgentGroup,
  type RecoveryOwner,
} from "./local-agent-recovery.js";
import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import {
  isPublicationUrl,
  type PublicationStatus,
  type PublicationReview,
} from "./publication-record.js";
import { LifecycleStore } from "./lifecycle-store.js";
import { RepositoryStore } from "./repository-store.js";
import { LocalCheckStore } from "./local-checks.js";
import { LocalCommandConsentStore } from "./local-command-consent.js";
import { sameCommandApproval } from "./local-command-config.js";
import { LocalCommandApprovalStore } from "./local-command-approvals.js";
import { RoadmapChoiceStore } from "./roadmap-file.js";
import {
  elementName,
  managedBranch,
  nameKey,
  validateDisplayName,
} from "./workspace-names.js";
import {
  commandRequest,
  commandFingerprint,
  readCommandPlan,
  type CommandJob,
  type CommandJobRequest,
} from "./local-command-jobs.js";
import {
  DomainError,
  requireInteger,
  LOG_CHARACTERS,
  TASK_CHARACTERS,
  requireString,
  type Evidence,
  type LocalWorktree,
  localAgent,
  type LocalAgent,
  isCodexThread,
  type ObservedAgentContext,
  runOptions,
  isReportedModel,
  type PermissionMode,
  type Run,
  type RunEvent,
  type RunStatus,
  type Workspace,
  type Page,
  GIT_OBJECT_ID,
  isBaseRef,
} from "./domain.js";
import type { SummaryAgentRun } from "./workspace-summary.js";
import { TOOL_REQUESTS, type ToolRequest } from "./adapters.js";

type Row = Record<string, unknown>;
const ACTIVE = "('queued', 'running', 'cancelling')";
const MAX_LOG_EVENTS = 100;
// A real agent narrates far more than the scripted fixture; still bounded.
const MAX_REAL_LOG_EVENTS = 2000;
const SIMULATION_RUNTIME = { min: 100, max: 300000, fallback: 30000 };
const LOCAL_RUNTIME = { min: 1000, max: 7200000, fallback: 1800000 };
const LOG_KINDS = new Set(["text", "tool", "tool_error", "status"]);

export type LogKind = "text" | "tool" | "tool_error" | "status";

function permissionMode(value: unknown): PermissionMode {
  if (value === undefined) return "edits";
  if (value !== "edits" && value !== "full")
    throw new DomainError(400, "permissionMode must be edits or full");
  return value;
}

function validEvidence(run: Run, evidence: Evidence | undefined): boolean {
  if (!evidence || evidence.passed !== true) return false;
  if (run.simulation)
    return (
      evidence.kind === "simulation-artifact-check" &&
      evidence.simulation === true &&
      /^[a-f0-9]{64}$/.test(evidence.sha256)
    );
  return (
    evidence.kind === "worktree-record" &&
    evidence.simulation === false &&
    evidence.tested === false &&
    /^[a-f0-9]{40,64}$/.test(evidence.headSha) &&
    /^[a-f0-9]{40,64}$/.test(evidence.baseSha) &&
    /^[a-f0-9]{64}$/.test(evidence.diffSha256) &&
    Number.isSafeInteger(evidence.changedFiles) &&
    evidence.changedFiles >= 0
  );
}

function readRun(row: Row): Run {
  return {
    id: row.id as string,
    workspaceId: row.workspace_id as string,
    task: row.task as string,
    status: row.status as Run["status"],
    simulation: row.simulation === 1,
    ...(row.simulation === 0 ? { agent: localAgent(row.local_agent) } : {}),
    permissionMode: row.permission_mode as PermissionMode,
    ...runOptions({
      model: row.requested_model ?? undefined,
      effort: row.requested_effort ?? undefined,
    }),
    maxRuntimeMs: row.max_runtime_ms as number,
    createdAt: row.created_at as number,
    deadlineAt: row.deadline_at as number | null,
    leaseToken: row.lease_token as string | null,
    leaseExpiresAt: row.lease_expires_at as number | null,
  };
}

function readWorkspace(row: Row): Workspace {
  const workspace: Workspace = {
    id: row.id as string,
    repository: row.repository as string,
    provider: row.provider as Workspace["provider"],
    state: row.state as Workspace["state"],
    ...(row.commit_pending ? { commitNeedsAttention: true as const } : {}),
    ...(row.restore_pending ? { restoreNeedsAttention: true as const } : {}),
    ...(row.archive_status
      ? {
          archiveStatus: row.archive_status as NonNullable<
            Workspace["archiveStatus"]
          >,
        }
      : {}),
    createdAt: row.created_at as number,
  };
  if (workspace.provider === "local-worktree") {
    workspace.agent = localAgent(row.local_agent);
    workspace.local = {
      repositoryPath: row.repository_path as string,
      branch: row.branch as string,
      baseSha: row.base_sha as string,
      worktreePath: row.worktree_path as string,
    };
    const element =
      typeof row.element === "string" ? elementName(row.element) : undefined;
    if (row.element !== null && row.element !== undefined && !element)
      throw new DomainError(409, "Invalid workspace name record");
    if (element) {
      workspace.local.element = element.slug;
      workspace.symbol = element.symbol;
    }
    if (typeof row.display_name === "string") workspace.name = row.display_name;
    if (row.base_ref !== null && row.base_ref !== undefined) {
      if (!isBaseRef(row.base_ref))
        throw new DomainError(409, "Invalid workspace base record");
      workspace.local.baseRef = row.base_ref;
    }
    if (row.archived_tip !== null && row.archived_tip !== undefined) {
      if (
        typeof row.archived_tip !== "string" ||
        !GIT_OBJECT_ID.test(row.archived_tip)
      )
        throw new DomainError(409, "Invalid archive record");
      workspace.local.archivedTip = row.archived_tip;
    }
  }
  return workspace;
}

const WORKSPACE_SELECT = `SELECT w.*, l.repository_path, l.branch, l.base_sha, l.worktree_path, l.element, l.display_name, l.base_ref,
  (SELECT branch_tip FROM local_archive_events WHERE workspace_id = w.id AND status = 'archived') AS archived_tip,
  (SELECT status FROM local_archive_events WHERE workspace_id = w.id ORDER BY sequence DESC LIMIT 1) AS archive_status,
  EXISTS(SELECT 1 FROM pending_local_commits WHERE workspace_id = w.id) AS commit_pending,
  EXISTS(SELECT 1 FROM pending_local_restores WHERE workspace_id = w.id) AS restore_pending
  FROM workspaces w LEFT JOIN local_worktrees l ON l.workspace_id = w.id`;

// Additive migrations for databases created before local execution existed.
function addColumn(db: DatabaseSync, table: string, definition: string): void {
  const name = definition.split(" ")[0]!;
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!columns.some((column) => column.name === name))
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${definition}`);
}

export class Store {
  private readonly db: DatabaseSync;
  readonly lifecycle: LifecycleStore;
  readonly repositories: RepositoryStore;
  readonly localCommandApprovals: LocalCommandApprovalStore;
  readonly localCommandConsents: LocalCommandConsentStore;
  readonly localChecks: LocalCheckStore;
  readonly roadmapChoices: RoadmapChoiceStore;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    try {
      this.db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS workspaces (
        id TEXT PRIMARY KEY, repository TEXT NOT NULL,
        state TEXT NOT NULL CHECK(state IN ('running', 'stopped')), created_at INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
        task TEXT NOT NULL, request_key TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL CHECK(status IN
          ('queued','running','cancelling','completed','failed','cancelled','needs_attention')),
        max_runtime_ms INTEGER NOT NULL, created_at INTEGER NOT NULL,
        deadline_at INTEGER, lease_token TEXT, lease_expires_at INTEGER
      ) STRICT;
      CREATE TABLE IF NOT EXISTS local_agent_groups (
        run_id TEXT PRIMARY KEY REFERENCES runs(id), service_instance TEXT NOT NULL,
        boot_scope TEXT NOT NULL, pgid INTEGER NOT NULL CHECK(pgid BETWEEN 2 AND 2147483647)
      ) STRICT;
      CREATE UNIQUE INDEX IF NOT EXISTS one_active_run ON runs(workspace_id)
        WHERE status IN ${ACTIVE};
      CREATE INDEX IF NOT EXISTS queued_runs ON runs(status, created_at);
      -- A workspace's runs, newest first: the summary poll reads this for
      -- every listed workspace each second.
      CREATE INDEX IF NOT EXISTS workspace_runs ON runs(workspace_id, created_at, id);
      CREATE TABLE IF NOT EXISTS events (
        cursor INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id TEXT NOT NULL REFERENCES runs(id), type TEXT NOT NULL,
        data TEXT NOT NULL, created_at INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS run_events ON events(run_id, cursor);
    `);
      addColumn(
        this.db,
        "workspaces",
        "provider TEXT NOT NULL DEFAULT 'local-simulation' CHECK(provider IN ('local-simulation','local-worktree'))",
      );
      addColumn(
        this.db,
        "runs",
        "simulation INTEGER NOT NULL DEFAULT 1 CHECK(simulation IN (0, 1))",
      );
      addColumn(
        this.db,
        "runs",
        "permission_mode TEXT NOT NULL DEFAULT 'edits' CHECK(permission_mode IN ('edits','full'))",
      );
      addColumn(this.db, "runs", "requested_model TEXT");
      addColumn(this.db, "runs", "requested_effort TEXT");
      this.db.exec(`
      CREATE TABLE IF NOT EXISTS local_worktrees (
        workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id),
        repository_path TEXT NOT NULL, branch TEXT NOT NULL UNIQUE,
        base_sha TEXT NOT NULL, worktree_path TEXT NOT NULL UNIQUE,
        agent_session_id TEXT NOT NULL UNIQUE,
        agent_session_started INTEGER NOT NULL DEFAULT 0 CHECK(agent_session_started IN (0, 1))
      ) STRICT;
    `);
      for (const table of ["workspaces", "runs"])
        addColumn(
          this.db,
          table,
          "local_agent TEXT NOT NULL DEFAULT 'claude-code' CHECK(local_agent IN ('claude-code','codex'))",
        );
      addColumn(this.db, "local_worktrees", "creation_identity TEXT");
      // Readable names (spec 0021). Both stay NULL on older workspaces.
      addColumn(this.db, "local_worktrees", "element TEXT");
      addColumn(this.db, "local_worktrees", "display_name TEXT");
      // Restore and Delete evidence (spec 0021). NULL on older workspaces.
      addColumn(this.db, "local_worktrees", "base_ref TEXT");
      this.db.exec(`CREATE TABLE IF NOT EXISTS local_archive_events (
        sequence INTEGER PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES local_worktrees(workspace_id),
        status TEXT NOT NULL CHECK(status IN ('needs_attention','archived')),
        discard_changes INTEGER NOT NULL CHECK(discard_changes IN (0,1)),
        created_at INTEGER NOT NULL, UNIQUE(workspace_id,status)
      ) STRICT;
      CREATE TRIGGER IF NOT EXISTS local_archive_stays_stopped BEFORE UPDATE OF state ON workspaces
        WHEN NEW.state = 'running' AND EXISTS (SELECT 1 FROM local_archive_events WHERE workspace_id = NEW.id)
        BEGIN SELECT RAISE(ABORT,'Workspace is archived or awaiting archive inspection'); END;
      `);
      // The branch tip verified at archive; NULL for archives recorded before it.
      addColumn(this.db, "local_archive_events", "branch_tip TEXT");
      // Restore (spec 0021). A restore of archive round N is recorded as an
      // intent, then as restored; on completion that round's archive events
      // move to the history table, so the entry can be archived again.
      this.db.exec(`CREATE TABLE IF NOT EXISTS local_restore_events (
        sequence INTEGER PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES local_worktrees(workspace_id),
        round INTEGER NOT NULL CHECK(round >= 0),
        status TEXT NOT NULL CHECK(status IN ('needs_attention','restored')),
        branch_tip TEXT NOT NULL, created_at INTEGER NOT NULL,
        UNIQUE(workspace_id,round,status)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS local_archive_history (
        workspace_id TEXT NOT NULL REFERENCES local_worktrees(workspace_id),
        round INTEGER NOT NULL, status TEXT NOT NULL, discard_changes INTEGER NOT NULL,
        created_at INTEGER NOT NULL, branch_tip TEXT,
        PRIMARY KEY(workspace_id,round,status)
      ) STRICT;
      CREATE VIEW IF NOT EXISTS pending_local_restores AS
        SELECT i.workspace_id FROM local_restore_events i WHERE i.status='needs_attention'
        AND NOT EXISTS (SELECT 1 FROM local_restore_events r WHERE r.workspace_id=i.workspace_id AND r.round=i.round AND r.status='restored');
      CREATE TRIGGER IF NOT EXISTS local_restore_stays_stopped BEFORE UPDATE OF state ON workspaces
        WHEN NEW.state='running' AND EXISTS(SELECT 1 FROM pending_local_restores WHERE workspace_id=NEW.id)
        BEGIN SELECT RAISE(ABORT,'Restore needs inspection'); END;`);
      this.db.exec(`CREATE TABLE IF NOT EXISTS local_commit_events (
        sequence INTEGER PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES local_worktrees(workspace_id),
        review_id TEXT NOT NULL, commit_sha TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('needs_attention','committed')),
        created_at INTEGER NOT NULL, UNIQUE(workspace_id,review_id,status)
      ) STRICT;
      CREATE VIEW IF NOT EXISTS pending_local_commits AS
        SELECT i.workspace_id,i.review_id FROM local_commit_events i WHERE i.status='needs_attention'
        AND NOT EXISTS (SELECT 1 FROM local_commit_events c WHERE c.workspace_id=i.workspace_id AND c.review_id=i.review_id AND c.status='committed');
      CREATE TRIGGER IF NOT EXISTS local_commit_stays_stopped BEFORE UPDATE OF state ON workspaces
        WHEN NEW.state='running' AND EXISTS(SELECT 1 FROM pending_local_commits WHERE workspace_id=NEW.id)
        BEGIN SELECT RAISE(ABORT,'Local commit still needs attention'); END;
      `);
      this.db.exec(`CREATE TABLE IF NOT EXISTS local_publications (
        workspace_id TEXT PRIMARY KEY REFERENCES local_worktrees(workspace_id),
        identity TEXT NOT NULL, request_hash TEXT NOT NULL, repository TEXT NOT NULL,
        base_branch TEXT NOT NULL, base_sha TEXT NOT NULL, branch TEXT NOT NULL, head_sha TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS local_publication_events (
        sequence INTEGER PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES local_publications(workspace_id),
        phase TEXT NOT NULL CHECK(phase IN ('push','draft','complete')), url TEXT,
        created_at INTEGER NOT NULL, UNIQUE(workspace_id,phase),
        CHECK ((phase='complete') = (url IS NOT NULL))
      ) STRICT;
      CREATE VIEW IF NOT EXISTS pending_local_publications AS
        SELECT p.workspace_id FROM local_publications p WHERE NOT EXISTS
        (SELECT 1 FROM local_publication_events e WHERE e.workspace_id=p.workspace_id AND e.phase='complete');
      CREATE TRIGGER IF NOT EXISTS local_publication_stays_stopped BEFORE UPDATE OF state ON workspaces
        WHEN NEW.state='running' AND EXISTS(SELECT 1 FROM pending_local_publications WHERE workspace_id=NEW.id)
        BEGIN SELECT RAISE(ABORT,'Publication needs inspection'); END;`);
      this.lifecycle = new LifecycleStore(this.db);
      this.repositories = new RepositoryStore(this.db);
      this.localCommandApprovals = new LocalCommandApprovalStore(this.db, this);
      this.localCommandConsents = new LocalCommandConsentStore(this.db, this);
      this.roadmapChoices = new RoadmapChoiceStore(this.db);
      this.transaction(() => {
        const version = this.db
          .prepare(
            "SELECT version FROM schema_versions WHERE component = 'command-jobs'",
          )
          .get();
        if (version && version.version !== 1)
          throw new Error("Unsupported command job schema");
        addColumn(
          this.db,
          "runs",
          "kind TEXT NOT NULL DEFAULT 'agent' CHECK(kind IN ('agent','command'))",
        );
        // Enforced even for an older worker's already-prepared claim statement.
        // An ownership protocol marker is not permission to execute a command.
        addColumn(
          this.db,
          "runs",
          `command_claim_version INTEGER NOT NULL DEFAULT 0
          CHECK(command_claim_version IN (0,1)
          AND (kind = 'command' OR command_claim_version = 0)
          AND (kind <> 'command' OR (simulation = 0 AND permission_mode = 'edits'
            AND status <> 'completed'
            AND (status <> 'queued' OR command_claim_version = 0)
            AND (status NOT IN ('running','cancelling','needs_attention') OR command_claim_version = 1))))`,
        );
        this.db.exec(`CREATE TABLE IF NOT EXISTS command_jobs (
          run_id TEXT PRIMARY KEY REFERENCES runs(id),
          approval_id TEXT NOT NULL REFERENCES local_command_approvals(id),
          fingerprint TEXT NOT NULL, payload TEXT NOT NULL, payload_sha256 TEXT NOT NULL
        ) STRICT;`);
        this.db
          .prepare(
            "INSERT INTO schema_versions (component,version) VALUES ('command-jobs',1) ON CONFLICT(component) DO NOTHING",
          )
          .run();
      });
      this.localChecks = new LocalCheckStore(this.db, this);
    } catch (error) {
      // An open handle would keep the WAL database locked after a failed start.
      this.db.close();
      throw error;
    }
  }

  close(): void {
    this.db.close();
  }

  private transaction<T>(work: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  private event(
    runId: string,
    type: string,
    data: Record<string, unknown>,
    now: number,
  ): void {
    this.db
      .prepare(
        "INSERT INTO events (run_id, type, data, created_at) VALUES (?, ?, ?, ?)",
      )
      .run(runId, type, JSON.stringify(data), now);
  }

  createWorkspace(repository: unknown, now = Date.now()): Workspace {
    const url = requireString(repository, "repository", 250);
    if (
      !/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(url) ||
      url
        .split("/")
        .slice(-2)
        .some((part) => part === "." || part === "..")
    ) {
      throw new DomainError(
        400,
        "repository must be https://github.com/owner/repository without credentials or query",
      );
    }
    const id = randomUUID();
    this.db
      .prepare(
        "INSERT INTO workspaces (id, repository, state, created_at) VALUES (?, ?, ?, ?)",
      )
      .run(id, url, "running", now);
    return this.getWorkspace(id);
  }

  /** Records a worktree that the caller has already created on disk. */
  createLocalWorkspace(
    id: string,
    local: LocalWorktree,
    agentSessionId: string,
    now = Date.now(),
    creationIdentity: string | null = null,
    agent: LocalAgent = "claude-code",
  ): Workspace {
    const element =
      local.element === undefined ? undefined : elementName(local.element);
    if (local.baseRef !== undefined && !isBaseRef(local.baseRef))
      throw new DomainError(409, "Invalid workspace base record");
    if (
      local.element !== undefined &&
      (!element || local.branch !== managedBranch(id, local.element))
    )
      throw new DomainError(409, "Workspace branch does not match its name");
    return this.transaction(() => {
      if (element && this.nameTaken(local.repositoryPath, element.name))
        throw new DomainError(
          409,
          `Another workspace in this repository is already named ${element.name}`,
        );
      this.db
        .prepare(
          `INSERT INTO workspaces (id, repository, state, created_at, provider, local_agent)
          VALUES (?, ?, 'running', ?, 'local-worktree', ?)`,
        )
        .run(id, local.repositoryPath, now, localAgent(agent));
      this.db
        .prepare(
          `INSERT INTO local_worktrees (workspace_id, repository_path, branch,
          base_sha, worktree_path, agent_session_id, creation_identity, element, display_name, base_ref)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          local.repositoryPath,
          local.branch,
          local.baseSha,
          local.worktreePath,
          agentSessionId,
          creationIdentity,
          element?.slug ?? null,
          element?.name ?? null,
          local.baseRef ?? null,
        );
      return this.getWorkspace(id);
    });
  }

  /**
   * Names and branch slugs already used. Display names count within the
   * repository, archived entries included; slugs count everywhere because
   * Argent's branch column is unique across repositories.
   */
  takenNames(repositoryPath: string): {
    names: Set<string>;
    slugs: Set<string>;
  } {
    const names = new Set<string>();
    const slugs = new Set<string>();
    for (const row of this.db
      .prepare(
        "SELECT repository_path, branch, display_name FROM local_worktrees",
      )
      .all()) {
      const branch = row.branch as string;
      if (branch.startsWith("argent/")) slugs.add(branch.slice(7));
      if (
        row.repository_path === repositoryPath &&
        typeof row.display_name === "string"
      )
        names.add(nameKey(row.display_name));
    }
    return { names, slugs };
  }

  private nameTaken(
    repositoryPath: string,
    name: string,
    except?: string,
  ): boolean {
    const key = nameKey(name);
    return this.db
      .prepare(
        "SELECT workspace_id, display_name FROM local_worktrees WHERE repository_path = ? AND display_name IS NOT NULL",
      )
      .all(repositoryPath)
      .some(
        (row) =>
          row.workspace_id !== except &&
          nameKey(row.display_name as string) === key,
      );
  }

  /** Changes only the display name; the symbol, branch and ID stay. */
  renameWorkspace(id: string, requested: unknown): Workspace {
    const name = validateDisplayName(requested);
    return this.transaction(() => {
      const workspace = this.getWorkspace(id);
      if (workspace.provider !== "local-worktree" || !workspace.local)
        throw new DomainError(409, "Only a local workspace can be renamed");
      if (this.nameTaken(workspace.local.repositoryPath, name, id))
        throw new DomainError(
          409,
          `Another workspace in this repository is already named ${name}`,
        );
      this.db
        .prepare(
          "UPDATE local_worktrees SET display_name = ? WHERE workspace_id = ?",
        )
        .run(name, id);
      return this.getWorkspace(id);
    });
  }

  creationIdentity(id: string): string | null {
    const identity = this.db
      .prepare(
        "SELECT creation_identity FROM local_worktrees WHERE workspace_id = ?",
      )
      .get(id)?.creation_identity;
    if (identity === null) return null;
    if (typeof identity !== "string" || !/^[0-9a-f]{64}$/.test(identity))
      throw new DomainError(409, "Invalid worktree creation record");
    return identity;
  }

  archiveIdentity(id: string): string {
    const identity = this.creationIdentity(id);
    if (identity === null)
      throw new DomainError(
        409,
        "This workspace is from an Argent version that did not record its folder, so Argent cannot confirm what it would remove. Nothing was changed, and you can keep using it. No creation identity is recorded.",
      );
    return identity;
  }

  // A job can both start and finish during a filesystem read. Runs are retained.
  archiveWriterGeneration(id: string): number {
    return this.db
      .prepare(
        `SELECT COALESCE(MAX(rowid),0) + (SELECT COUNT(*) FROM local_commit_events WHERE workspace_id = ?) + (SELECT COUNT(*) FROM local_publication_events WHERE workspace_id=?) AS generation FROM runs WHERE workspace_id = ?`,
      )
      .get(id, id, id)!.generation as number;
  }

  publicationStatus(
    id: string,
    requestHash?: string,
  ): PublicationStatus | null {
    const row = this.db
      .prepare(
        `SELECT p.*, e.phase,e.url,
      (SELECT MIN(created_at) FROM local_publication_events s WHERE s.workspace_id=p.workspace_id) AS recorded_at
      FROM local_publications p
      JOIN local_publication_events e USING(workspace_id) WHERE p.workspace_id=?
      ORDER BY e.sequence DESC LIMIT 1`,
      )
      .get(id);
    if (!row) return null;
    if (requestHash !== undefined && row.request_hash !== requestHash)
      throw new DomainError(
        409,
        "A different publication was already requested. Open publication status.",
      );
    const phase = row.phase as PublicationStatus["phase"];
    const repository = row.repository as string;
    if (phase === "complete" && !isPublicationUrl(row.url, repository))
      throw new DomainError(
        409,
        "Invalid stored draft URL. Inspect the publication.",
      );
    return {
      workspaceId: id,
      identity: row.identity as string,
      repository,
      baseBranch: row.base_branch as string,
      baseSha: row.base_sha as string,
      branch: row.branch as string,
      headSha: row.head_sha as string,
      status: phase === "complete" ? "published" : "needs_attention",
      phase,
      url: row.url as string | null,
      recordedAt: row.recorded_at as number,
    };
  }

  beginPublication(
    review: PublicationReview,
    requestHash: string,
    generation: number,
  ): PublicationStatus | null {
    const id = review.workspaceId;
    return this.transaction(() => {
      const previous = this.publicationStatus(id, requestHash);
      if (previous) return previous;
      this.requireIdleWorkspace(id);
      if (
        this.getWorkspace(id).state !== "running" ||
        this.archiveWriterGeneration(id) !== generation
      )
        throw new DomainError(
          409,
          "Workspace changed. Review the publication again.",
        );
      this.db
        .prepare("UPDATE workspaces SET state='stopped' WHERE id=?")
        .run(id);
      this.db
        .prepare(
          `INSERT INTO local_publications
        (workspace_id,identity,request_hash,repository,base_branch,base_sha,branch,head_sha) VALUES (?,?,?,?,?,?,?,?)`,
        )
        .run(
          id,
          review.identity,
          requestHash,
          review.repository,
          review.baseBranch,
          review.baseSha,
          review.branch,
          review.headSha,
        );
      this.db
        .prepare(
          "INSERT INTO local_publication_events(workspace_id,phase,created_at) VALUES (?,'push',?)",
        )
        .run(id, Date.now());
      return null;
    });
  }

  advancePublication(
    id: string,
    identity: string,
    phase: "draft" | "complete",
    url: string | null = null,
  ): PublicationStatus {
    return this.transaction(() => {
      const prior = this.publicationStatus(id);
      if (
        !prior ||
        prior.identity !== identity ||
        prior.phase !== (phase === "draft" ? "push" : "draft") ||
        (phase === "complete" && !isPublicationUrl(url, prior.repository))
      )
        throw new DomainError(409, "Unexpected publication transition");
      this.db
        .prepare(
          "INSERT INTO local_publication_events(workspace_id,phase,url,created_at) VALUES (?,?,?,?)",
        )
        .run(id, phase, url, Date.now());
      if (phase === "complete")
        this.db
          .prepare("UPDATE workspaces SET state='running' WHERE id=?")
          .run(id);
      return this.publicationStatus(id)!;
    });
  }

  localCommitReceipt(id: string, reviewId: string): string | null {
    const row = this.db
      .prepare(
        "SELECT status, commit_sha FROM local_commit_events WHERE workspace_id=? AND review_id=? ORDER BY sequence DESC LIMIT 1",
      )
      .get(id, reviewId);
    if (!row) return null;
    if (row.status !== "committed")
      throw new DomainError(
        409,
        "Local commit outcome needs attention. Inspect the branch before continuing.",
      );
    return row.commit_sha as string;
  }

  /** Return a previous receipt, or reserve this worktree before moving the ref. */
  beginLocalCommit(
    id: string,
    reviewId: string,
    commitSha: string,
    generation: number,
  ): string | null {
    return this.transaction(() => {
      const previous = this.localCommitReceipt(id, reviewId);
      if (previous) return previous;
      this.requireIdleWorkspace(id);
      const workspace = this.getWorkspace(id);
      if (
        workspace.provider !== "local-worktree" ||
        workspace.state !== "running" ||
        this.archiveWriterGeneration(id) !== generation
      )
        throw new DomainError(409, "Workspace changed during commit review");
      this.db
        .prepare("UPDATE workspaces SET state='stopped' WHERE id=?")
        .run(id);
      this.db
        .prepare(
          "INSERT INTO local_commit_events(workspace_id,review_id,commit_sha,status,created_at) VALUES (?,?,?,'needs_attention',?)",
        )
        .run(id, reviewId, commitSha, Date.now());
      return null;
    });
  }

  finishLocalCommit(id: string, reviewId: string): void {
    this.transaction(() => {
      const inserted = this.db
        .prepare(
          `INSERT INTO local_commit_events(workspace_id,review_id,commit_sha,status,created_at)
        SELECT workspace_id,review_id,commit_sha,'committed',? FROM local_commit_events WHERE workspace_id=? AND review_id=? AND status='needs_attention'`,
        )
        .run(Date.now(), id, reviewId);
      if (!inserted.changes)
        throw new DomainError(409, "Missing local commit intent");
      this.db
        .prepare("UPDATE workspaces SET state='running' WHERE id=?")
        .run(id);
    });
  }

  /** Fence all writers before Git removal. A restart sees the outstanding intent. */
  beginArchive(
    id: string,
    identity: string,
    generation: number,
    discardChanges: boolean,
    branchTip: string,
  ): void {
    if (!GIT_OBJECT_ID.test(branchTip))
      throw new DomainError(409, "Invalid archive record");
    this.transaction(() => {
      if (
        this.archiveIdentity(id) !== identity ||
        this.archiveWriterGeneration(id) !== generation
      )
        throw new DomainError(409, "Worktree identity changed");
      this.requireIdleWorkspace(id);
      this.db
        .prepare("UPDATE workspaces SET state = 'stopped' WHERE id = ?")
        .run(id);
      this.db
        .prepare(
          "INSERT INTO local_archive_events(workspace_id,status,discard_changes,created_at,branch_tip) VALUES (?,'needs_attention',?,?,?)",
        )
        .run(id, Number(discardChanges), Date.now(), branchTip);
    });
  }

  finishArchive(id: string): Workspace {
    return this.transaction(() => {
      const inserted = this.db
        .prepare(
          `INSERT INTO local_archive_events(workspace_id,status,discard_changes,created_at,branch_tip)
        SELECT workspace_id,'archived',discard_changes,?,branch_tip FROM local_archive_events WHERE workspace_id = ? AND status = 'needs_attention'`,
        )
        .run(Date.now(), id);
      if (!inserted.changes)
        throw new DomainError(409, "Missing archive intent");
      return this.getWorkspace(id);
    });
  }

  /** How many times this entry has been restored: the current archive round. */
  private restoreRound(id: string): number {
    return this.db
      .prepare(
        "SELECT COUNT(*) AS n FROM local_restore_events WHERE workspace_id = ? AND status = 'restored'",
      )
      .get(id)!.n as number;
  }

  /**
   * Fence a restore before any Git change. A restart sees the outstanding
   * intent and never repeats it; the entry stays archived and stopped.
   */
  beginRestore(id: string, branchTip: string): void {
    if (!GIT_OBJECT_ID.test(branchTip))
      throw new DomainError(409, "Invalid archive record");
    this.transaction(() => {
      const workspace = this.getWorkspace(id);
      if (
        workspace.provider !== "local-worktree" ||
        workspace.archiveStatus !== "archived" ||
        workspace.local?.archivedTip !== branchTip
      )
        throw new DomainError(409, "Workspace changed. Refresh and try again.");
      if (workspace.restoreNeedsAttention)
        throw new DomainError(
          409,
          "Restore already requested. Inspect the branch and worktree before taking further action.",
        );
      if (workspace.commitNeedsAttention)
        throw new DomainError(
          409,
          "Local commit outcome needs attention. Inspect the branch before continuing.",
        );
      if (this.publicationStatus(id)?.status === "needs_attention")
        throw new DomainError(
          409,
          "Publication outcome needs attention. Open publication status.",
        );
      if (
        this.db
          .prepare(
            `SELECT id FROM runs WHERE workspace_id = ? AND (status IN ${ACTIVE} OR status = 'needs_attention')`,
          )
          .get(id)
      )
        throw new DomainError(409, "Workspace has active or uncertain work");
      this.db
        .prepare(
          "INSERT INTO local_restore_events(workspace_id,round,status,branch_tip,created_at) VALUES (?,?,'needs_attention',?,?)",
        )
        .run(id, this.restoreRound(id), branchTip, Date.now());
    });
  }

  /**
   * Record a verified restore: the new worktree's identity replaces the old
   * one before any turn is accepted, this round's archive events move to the
   * history, and the entry returns to the active list.
   */
  finishRestore(id: string, creationIdentity: string): Workspace {
    if (!/^[0-9a-f]{64}$/.test(creationIdentity))
      throw new DomainError(409, "Invalid worktree creation record");
    return this.transaction(() => {
      const round = this.restoreRound(id);
      const intent = this.db
        .prepare(
          "SELECT 1 FROM local_restore_events WHERE workspace_id = ? AND round = ? AND status = 'needs_attention'",
        )
        .get(id, round);
      if (!intent) throw new DomainError(409, "Missing restore intent");
      this.db
        .prepare(
          `INSERT INTO local_archive_history(workspace_id,round,status,discard_changes,created_at,branch_tip)
          SELECT workspace_id,?,status,discard_changes,created_at,branch_tip FROM local_archive_events WHERE workspace_id = ?`,
        )
        .run(round, id);
      this.db
        .prepare("DELETE FROM local_archive_events WHERE workspace_id = ?")
        .run(id);
      this.db
        .prepare(
          `INSERT INTO local_restore_events(workspace_id,round,status,branch_tip,created_at)
          SELECT workspace_id,round,'restored',branch_tip,? FROM local_restore_events WHERE workspace_id = ? AND round = ? AND status = 'needs_attention'`,
        )
        .run(Date.now(), id, round);
      this.db
        .prepare(
          "UPDATE local_worktrees SET creation_identity = ? WHERE workspace_id = ?",
        )
        .run(creationIdentity, id);
      this.db
        .prepare("UPDATE workspaces SET state = 'running' WHERE id = ?")
        .run(id);
      return this.getWorkspace(id);
    });
  }

  /** The agent conversation for a local workspace; not durable process state. */
  agentSession(workspaceId: string): { id: string; started: boolean } {
    const row = this.db
      .prepare(
        "SELECT agent_session_id, agent_session_started FROM local_worktrees WHERE workspace_id = ?",
      )
      .get(workspaceId);
    if (!row) throw new DomainError(409, "Workspace has no local worktree");
    return {
      id: row.agent_session_id as string,
      started: row.agent_session_started === 1,
    };
  }

  /** Bind the CLI-issued thread to the currently leased run, once. */
  bindCodexThread(runId: string, token: string, thread: string): void {
    this.transaction(() => {
      const run = this.owned(runId, token, Date.now());
      if (
        run.agent !== "codex" ||
        run.status !== "running" ||
        !isCodexThread(thread)
      )
        throw new DomainError(409, "Invalid Codex thread");
      const session = this.agentSession(run.workspaceId);
      if (session.started && session.id !== thread)
        throw new DomainError(409, "Codex returned a different thread");
      if (!session.started) {
        const result = this.db
          .prepare(
            "UPDATE OR IGNORE local_worktrees SET agent_session_id = ?, agent_session_started = 1 WHERE workspace_id = ? AND agent_session_started = 0",
          )
          .run(thread, run.workspaceId);
        if (!result.changes)
          throw new DomainError(409, "Codex thread already in use");
        this.event(run.id, "run.thread_bound", { agent: "codex" }, Date.now());
      }
    });
  }

  markAgentSessionStarted(workspaceId: string): void {
    this.db
      .prepare(
        "UPDATE local_worktrees SET agent_session_started = 1 WHERE workspace_id = ?",
      )
      .run(workspaceId);
  }

  getWorkspace(id: string): Workspace {
    const row = this.db.prepare(`${WORKSPACE_SELECT} WHERE w.id = ?`).get(id);
    if (!row) throw new DomainError(404, "Workspace not found");
    return readWorkspace(row);
  }

  listWorkspaces(limit = 50, before?: string): Page<Workspace> {
    requireInteger(limit, "limit", 1, 100);
    const cursor = before ? this.getWorkspace(before) : null;
    const rows = cursor
      ? this.db
          .prepare(
            `${WORKSPACE_SELECT} WHERE w.created_at < ? OR
          (w.created_at = ? AND w.id < ?) ORDER BY w.created_at DESC, w.id DESC LIMIT ?`,
          )
          .all(cursor.createdAt, cursor.createdAt, cursor.id, limit + 1)
      : this.db
          .prepare(
            `${WORKSPACE_SELECT} ORDER BY w.created_at DESC, w.id DESC LIMIT ?`,
          )
          .all(limit + 1);
    const items = rows.slice(0, limit).map(readWorkspace);
    return { items, nextCursor: rows.length > limit ? items.at(-1)!.id : null };
  }

  setWorkspaceState(id: string, state: Workspace["state"]): Workspace {
    if (state !== "running" && state !== "stopped")
      throw new DomainError(400, "Invalid workspace state");
    return this.transaction(() => {
      this.requireIdleWorkspace(id);
      this.db
        .prepare("UPDATE workspaces SET state = ? WHERE id = ?")
        .run(state, id);
      return this.getWorkspace(id);
    });
  }

  requireIdleWorkspace(id: string): void {
    const workspace = this.getWorkspace(id);
    if (this.publicationStatus(id)?.status === "needs_attention")
      throw new DomainError(
        409,
        "Publication outcome needs attention. Open publication status.",
      );
    if (workspace.commitNeedsAttention)
      throw new DomainError(
        409,
        "Local commit outcome needs attention. Inspect the branch before continuing.",
      );
    if (workspace.archiveStatus)
      throw new DomainError(
        409,
        "Archive already requested. Refresh to see the recorded outcome.",
      );
    this.requireLocalWorkspace(id);
    if (
      this.db
        .prepare(
          `SELECT id FROM runs WHERE workspace_id = ? AND (status IN ${ACTIVE} OR status = 'needs_attention')`,
        )
        .get(id)
    )
      throw new DomainError(409, "Workspace has active or uncertain work");
  }

  inspectRunSubmission(
    workspaceId: string,
    task: unknown,
    key: unknown,
    maxRuntimeMs?: unknown,
    mode?: unknown,
    options?: unknown,
  ) {
    const requestKey = requireString(key, "Idempotency-Key", 128);
    const permission = permissionMode(mode);
    const workspace = this.getWorkspace(workspaceId);
    const real = workspace.provider === "local-worktree";
    const text = requireString(
      task,
      "task",
      TASK_CHARACTERS[real ? "local" : "simulated"],
    );
    const choice = runOptions(options);
    if (!real && (choice.model || choice.effort))
      throw new DomainError(400, "Simulated runs have no model or effort");
    const bounds = real ? LOCAL_RUNTIME : SIMULATION_RUNTIME;
    const runtime = requireInteger(
      maxRuntimeMs ?? bounds.fallback,
      "maxRuntimeMs",
      bounds.min,
      bounds.max,
    );
    if (!real && permission !== "edits")
      throw new DomainError(400, "Simulated runs have no permission modes");
    const previous = this.db
      .prepare("SELECT * FROM runs WHERE request_key = ?")
      .get(requestKey);
    if (previous) {
      const run = readRun(previous);
      // A mid-turn grant changes the effective mode, never the submitted payload.
      const granted =
        run.permissionMode === "full" &&
        this.db
          .prepare(
            "SELECT 1 FROM events WHERE run_id = ? AND type = 'run.permission_full' LIMIT 1",
          )
          .get(run.id);
      if (
        previous.kind !== "agent" ||
        run.workspaceId !== workspaceId ||
        run.task !== text ||
        run.maxRuntimeMs !== runtime ||
        (granted ? "edits" : run.permissionMode) !== permission ||
        run.model !== choice.model ||
        run.effort !== choice.effort
      ) {
        throw new DomainError(
          409,
          "Idempotency key already used with a different payload",
        );
      }
      return {
        previous: run,
        agent: workspace.agent,
        real,
        text,
        requestKey,
        permission,
        runtime,
        choice,
      };
    }
    if (workspace.state !== "running")
      throw new DomainError(409, "Workspace is stopped");
    this.requireLocalWorkspace(workspaceId);
    if (
      this.db
        .prepare(
          `SELECT id FROM runs WHERE workspace_id = ? AND
        (status IN ${ACTIVE} OR status = 'needs_attention')`,
        )
        .get(workspaceId)
    ) {
      throw new DomainError(409, "Workspace has active or uncertain work");
    }
    return {
      previous: null,
      agent: workspace.agent,
      real,
      text,
      requestKey,
      permission,
      runtime,
      choice,
    };
  }

  createRun(
    workspaceId: string,
    task: unknown,
    key: unknown,
    maxRuntimeMs?: unknown,
    at?: number,
    mode?: unknown,
    options?: unknown,
  ): Run {
    return this.transaction(() => {
      const now = at ?? Date.now();
      const {
        previous,
        agent,
        real,
        text,
        requestKey,
        permission,
        runtime,
        choice,
      } = this.inspectRunSubmission(
        workspaceId,
        task,
        key,
        maxRuntimeMs,
        mode,
        options,
      );
      if (previous) return previous;
      const id = randomUUID();
      this.db
        .prepare(
          `INSERT INTO runs
        (id, workspace_id, task, request_key, status, max_runtime_ms, created_at,
        simulation, permission_mode, requested_model, requested_effort, local_agent)
        VALUES (?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          workspaceId,
          text,
          requestKey,
          runtime,
          now,
          real ? 0 : 1,
          permission,
          choice.model ?? null,
          choice.effort ?? null,
          agent ?? "claude-code",
        );
      this.event(
        id,
        "run.queued",
        real
          ? {
              simulation: false,
              permissionMode: permission,
              agent,
              ...choice,
            }
          : { simulation: true },
        now,
      );
      return this.getRun(id);
    });
  }

  getRun(id: string): Run {
    const row = this.db.prepare("SELECT * FROM runs WHERE id = ?").get(id);
    if (!row) throw new DomainError(404, "Run not found");
    return readRun(row);
  }

  runKind(id: string): "agent" | "command" {
    const row = this.db.prepare("SELECT kind FROM runs WHERE id = ?").get(id);
    if (!row) throw new DomainError(404, "Run not found");
    if (row.kind !== "agent" && row.kind !== "command")
      throw new DomainError(409, "Invalid run kind");
    return row.kind;
  }

  /** Existing public/agent operations must never interpret command ownership. */
  requireAgentRun(id: string): Run {
    if (this.runKind(id) !== "agent")
      throw new DomainError(
        409,
        "Command jobs are internal and cannot execute",
      );
    return this.getRun(id);
  }

  getCommandJob(id: string): CommandJob {
    if (this.runKind(id) !== "command")
      throw new DomainError(409, "Run is not a command job");
    const row = this.db
      .prepare("SELECT * FROM command_jobs WHERE run_id = ?")
      .get(id);
    const invalid = () => new DomainError(409, "Invalid dormant command job");
    if (
      !row ||
      typeof row.payload !== "string" ||
      createHash("sha256").update(row.payload).digest("hex") !==
        row.payload_sha256
    )
      throw invalid();
    const plan = readCommandPlan(row.payload);
    const run = this.getRun(id);
    const workspace = this.getWorkspace(run.workspaceId);
    const approved = this.localCommandApprovals.get(plan.approvalId);
    const candidate = plan.candidate;
    if (
      row.approval_id !== approved.id ||
      approved.operatorId !== plan.operatorId ||
      !sameCommandApproval(approved.descriptor, candidate) ||
      workspace.provider !== "local-worktree" ||
      workspace.local?.baseSha !== candidate.source.baseSha ||
      run.simulation ||
      run.permissionMode !== "edits" ||
      run.task !== `Dormant ${plan.action} command` ||
      row.fingerprint !==
        commandFingerprint(
          commandRequest({
            workspaceId: run.workspaceId,
            operatorId: plan.operatorId,
            approvalId: plan.approvalId,
            candidateIdentity: candidate.approvalCandidate.identity,
            action: plan.action,
            requestKey: "stored",
            maxRuntimeMs: run.maxRuntimeMs,
          }),
        )
    )
      throw invalid();
    return Object.freeze({
      kind: "dormant-command-job",
      run: Object.freeze(run),
      plan,
    });
  }

  private commandDuplicate(
    key: string,
    fingerprint: string,
  ): CommandJob | null {
    const row = this.db
      .prepare(
        `SELECT r.id,r.kind,c.fingerprint FROM runs r
      LEFT JOIN command_jobs c ON c.run_id = r.id WHERE r.request_key = ?`,
      )
      .get(key);
    if (!row) return null;
    if (row.kind !== "command" || row.fingerprint !== fingerprint)
      throw new DomainError(
        409,
        "Idempotency key already used with a different payload",
      );
    return this.getCommandJob(row.id as string);
  }

  /** Internal only. Fresh approval binding queues ownership, never execution. */
  async createCommandJob(
    worktreeRoot: string,
    input: CommandJobRequest,
    signal?: AbortSignal,
  ): Promise<CommandJob> {
    const request = commandRequest(input);
    const fingerprint = commandFingerprint(request);
    const previous = this.commandDuplicate(request.requestKey, fingerprint);
    if (previous) return previous;
    signal?.throwIfAborted();
    const workspace = this.getWorkspace(request.workspaceId);
    const match = await this.localCommandApprovals.lookup(
      worktreeRoot,
      request.workspaceId,
      request.operatorId,
      signal,
    );
    if (
      !match ||
      match.approval.id !== request.approvalId ||
      match.candidate.approvalCandidate.identity !== request.candidateIdentity
    )
      throw new DomainError(
        409,
        "Command approval does not match the current configuration",
      );
    const plan = readCommandPlan(
      JSON.stringify({
        kind: "dormant-command-plan",
        version: 1,
        execution: "forbidden",
        action: request.action,
        approvalId: request.approvalId,
        operatorId: request.operatorId,
        candidate: match.candidate,
      }),
    );
    return this.transaction(() => {
      const duplicate = this.commandDuplicate(request.requestKey, fingerprint);
      if (duplicate) return duplicate;
      signal?.throwIfAborted();
      const current = this.getWorkspace(request.workspaceId);
      if (
        JSON.stringify(current.local) !== JSON.stringify(workspace.local) ||
        current.provider !== "local-worktree"
      )
        throw new DomainError(409, "Command workspace changed");
      if (current.state !== "running")
        throw new DomainError(409, "Workspace is stopped");
      this.requireLocalWorkspace(current.id);
      if (
        this.db
          .prepare(
            `SELECT id FROM runs WHERE workspace_id = ? AND (status IN ${ACTIVE} OR status = 'needs_attention')`,
          )
          .get(current.id)
      )
        throw new DomainError(409, "Workspace has active or uncertain work");
      if (
        JSON.stringify(this.localCommandApprovals.get(request.approvalId)) !==
        JSON.stringify(match.approval)
      )
        throw new DomainError(409, "Command approval changed");
      const id = randomUUID(),
        now = Date.now();
      this.db
        .prepare(
          `INSERT INTO runs (id,workspace_id,task,request_key,status,max_runtime_ms,created_at,simulation,permission_mode,kind)
        VALUES (?,?,?,?,'queued',?,?,0,'edits','command')`,
        )
        .run(
          id,
          current.id,
          `Dormant ${request.action} command`,
          request.requestKey,
          request.maxRuntimeMs,
          now,
        );
      const payload = JSON.stringify(plan);
      this.db
        .prepare(
          "INSERT INTO command_jobs (run_id,approval_id,fingerprint,payload,payload_sha256) VALUES (?,?,?,?,?)",
        )
        .run(
          id,
          request.approvalId,
          fingerprint,
          payload,
          createHash("sha256").update(payload).digest("hex"),
        );
      this.event(
        id,
        "command.queued",
        {
          simulation: false,
          execution: "forbidden",
          action: request.action,
          approvalId: request.approvalId,
        },
        now,
      );
      return this.getCommandJob(id);
    });
  }

  private requireLocalWorkspace(id: string): void {
    if (
      this.db
        .prepare(
          "SELECT workspace_id FROM lifecycle_workspaces WHERE workspace_id = ?",
        )
        .get(id)
    )
      throw new DomainError(
        409,
        "Workspace belongs to lifecycle simulation; local execution is disabled",
      );
  }

  listRuns(workspaceId: string, limit = 50, before?: string): Page<Run> {
    requireInteger(limit, "limit", 1, 100);
    this.getWorkspace(workspaceId);
    const cursor = before ? this.requireAgentRun(before) : null;
    if (cursor && cursor.workspaceId !== workspaceId)
      throw new DomainError(400, "Run cursor belongs to another workspace");
    const rows = cursor
      ? this.db
          .prepare(
            `SELECT * FROM runs WHERE kind = 'agent' AND workspace_id = ? AND
          (created_at < ? OR (created_at = ? AND id < ?)) ORDER BY created_at DESC, id DESC LIMIT ?`,
          )
          .all(
            workspaceId,
            cursor.createdAt,
            cursor.createdAt,
            cursor.id,
            limit + 1,
          )
      : this.db
          .prepare(
            "SELECT * FROM runs WHERE kind = 'agent' AND workspace_id = ? ORDER BY created_at DESC, id DESC LIMIT ?",
          )
          .all(workspaceId, limit + 1);
    const items = rows.slice(0, limit).map(readRun);
    return { items, nextCursor: rows.length > limit ? items.at(-1)!.id : null };
  }

  evidence(id: string): Evidence {
    this.requireAgentRun(id);
    if (this.getRun(id).status !== "completed")
      throw new DomainError(409, "Run has no completed verification");
    const row = this.db
      .prepare(
        "SELECT data FROM events WHERE run_id = ? AND type = 'verification.recorded' ORDER BY cursor DESC LIMIT 1",
      )
      .get(id);
    if (!row) throw new DomainError(409, "Verification evidence is missing");
    return JSON.parse(row.data as string) as Evidence;
  }

  /**
   * The newest agent run of a workspace for its summary: status, times and
   * the head its worktree record names. Store reads only.
   */
  latestAgentRun(workspaceId: string): SummaryAgentRun | null {
    const row = this.db
      .prepare(
        "SELECT id,status,created_at FROM runs WHERE workspace_id = ? AND kind = 'agent' ORDER BY created_at DESC,id DESC LIMIT 1",
      )
      .get(workspaceId);
    if (!row) return null;
    const id = row.id as string;
    const status = row.status as RunStatus;
    let headSha: string | null = null;
    if (status === "completed") {
      const evidence = this.evidence(id);
      if (evidence.kind === "worktree-record") headSha = evidence.headSha;
    }
    return {
      id,
      status,
      createdAt: row.created_at as number,
      endedAt: this.runEndedAt(id, status),
      headSha,
    };
  }

  /** The time of a terminal run's last event; null while it may still change. */
  runEndedAt(id: string, status: RunStatus): number | null {
    if (["queued", "running", "cancelling"].includes(status)) return null;
    const row = this.db
      .prepare("SELECT MAX(created_at) AS at FROM events WHERE run_id = ?")
      .get(id);
    return (row?.at as number | null) ?? null;
  }

  latestAgentContext(
    workspaceId: string,
    branch: string,
    baseSha: string,
    headSha: string,
  ): ObservedAgentContext | null {
    // Read only completion metadata. Transcript text never establishes a model.
    const row = this.db
      .prepare(
        `SELECT id,permission_mode FROM runs WHERE workspace_id = ? AND kind = 'agent' AND simulation = 0 AND status = 'completed' ORDER BY created_at DESC,id DESC LIMIT 1`,
      )
      .get(workspaceId);
    if (!row) return null;
    const id = row.id as string;
    const evidence = this.evidence(id);
    if (
      evidence.kind !== "worktree-record" ||
      evidence.simulation !== false ||
      evidence.branch !== branch ||
      evidence.baseSha !== baseSha ||
      evidence.headSha !== headSha
    )
      return null;
    const completed = this.db
      .prepare(
        "SELECT data FROM events WHERE run_id = ? AND type = 'run.completed' ORDER BY cursor DESC LIMIT 1",
      )
      .get(id);
    const metadata =
      completed &&
      (JSON.parse(completed.data as string) as
        { reportedModel?: unknown } | undefined);
    return {
      permissionMode: permissionMode(row.permission_mode),
      reportedModel: isReportedModel(metadata?.reportedModel)
        ? metadata.reportedModel
        : null,
    };
  }

  recordAgentGroup(
    id: string,
    token: string,
    owner: RecoveryOwner,
    pgid: number,
  ): void {
    this.transaction(() => {
      const run = this.owned(id, token, Date.now());
      if (
        run.simulation ||
        run.status !== "running" ||
        this.runKind(id) !== "agent"
      )
        throw new DomainError(409, "Expected a running local agent");
      this.db
        .prepare(
          "INSERT INTO local_agent_groups (run_id,service_instance,boot_scope,pgid) VALUES (?,?,?,?)",
        )
        .run(id, owner.instanceId, owner.bootScope, pgid);
    });
  }

  reconcileAgentGroup(id: string, owner: RecoveryOwner): Run {
    return this.transaction(() => {
      const run = this.requireAgentRun(id);
      if (run.simulation || run.status !== "needs_attention")
        throw new DomainError(
          409,
          "Only an interrupted local agent can be checked",
        );
      const group = this.db
        .prepare("SELECT * FROM local_agent_groups WHERE run_id = ?")
        .get(id);
      if (!group || group.boot_scope !== owner.bootScope)
        throw new DomainError(
          409,
          "No matching process identity for this boot. The workspace stays blocked.",
        );
      if (group.service_instance === owner.instanceId)
        throw new DomainError(
          409,
          "The original service still owns this run. Check again after restarting the service.",
        );
      requireAbsentAgentGroup(group.pgid as number);
      const now = Date.now();
      this.db.prepare("UPDATE runs SET status = 'failed' WHERE id = ?").run(id);
      this.event(
        id,
        "run.resolved",
        {
          action: "confirmed_agent_group_absent",
          replayed: false,
          simulation: false,
        },
        now,
      );
      this.event(
        id,
        "run.failed",
        {
          reason:
            "Interrupted. Argent confirmed the original agent process group has stopped.",
          simulation: false,
        },
        now,
      );
      return this.getRun(id);
    });
  }

  resolveSimulation(id: string, note: unknown): Run {
    this.requireAgentRun(id);
    const explanation = requireString(note, "Resolution note", 1000);
    return this.transaction(() => {
      const run = this.getRun(id);
      if (run.status !== "needs_attention")
        throw new DomainError(409, "Only uncertain runs can be resolved");
      if (!run.simulation)
        throw new DomainError(
          409,
          "Interrupted local execution requires process reconciliation; this workspace remains blocked",
        );
      const now = Date.now();
      this.db.prepare("UPDATE runs SET status = 'failed' WHERE id = ?").run(id);
      this.event(
        id,
        "run.resolved",
        {
          note: explanation,
          action: run.simulation ? "abandon_simulation" : "abandon_run",
          replayed: false,
          simulation: run.simulation,
        },
        now,
      );
      this.event(
        id,
        "run.failed",
        {
          reason: run.simulation
            ? "operator_abandoned_simulation"
            : "operator_abandoned_run",
          simulation: run.simulation,
        },
        now,
      );
      return this.getRun(id);
    });
  }

  events(id: string, after = 0, limit = 100): RunEvent[] {
    this.getRun(id);
    requireInteger(after, "after", 0, Number.MAX_SAFE_INTEGER);
    requireInteger(limit, "limit", 1, 100);
    return this.db
      .prepare(
        "SELECT * FROM events WHERE run_id = ? AND cursor > ? ORDER BY cursor LIMIT ?",
      )
      .all(id, after, limit)
      .map((row) => ({
        cursor: row.cursor as number,
        runId: row.run_id as string,
        type: row.type as string,
        data: JSON.parse(row.data as string) as Record<string, unknown>,
        createdAt: row.created_at as number,
      }));
  }

  claim(leaseMs: number, at?: number): Run | null {
    return this.claimKind("agent", leaseMs, at);
  }

  /** Acquires dormant ownership only; there is no command dispatcher. */
  claimCommandJob(leaseMs: number, at?: number): CommandJob | null {
    const run = this.claimKind("command", leaseMs, at);
    return run ? this.getCommandJob(run.id) : null;
  }

  private claimKind(
    kind: "agent" | "command",
    leaseMs: number,
    at?: number,
  ): Run | null {
    requireInteger(leaseMs, "leaseMs", 100, 60000);
    return this.transaction(() => {
      const now = at ?? Date.now();
      const row = this.db
        .prepare(
          `SELECT r.* FROM runs r JOIN workspaces w ON w.id = r.workspace_id
        WHERE r.status = 'queued' AND r.kind = ? AND w.state = 'running'
        AND NOT EXISTS (SELECT 1 FROM local_checks c WHERE c.run_id = r.id)
        AND NOT EXISTS (SELECT 1 FROM runs uncertain WHERE uncertain.workspace_id = r.workspace_id AND uncertain.status = 'needs_attention')
        AND NOT EXISTS (SELECT 1 FROM lifecycle_workspaces l WHERE l.workspace_id = r.workspace_id)
        ORDER BY r.created_at, r.id LIMIT 1`,
        )
        .get(kind);
      if (!row) return null;
      const run = readRun(row);
      if (kind === "command") this.getCommandJob(run.id);
      this.db
        .prepare(
          `UPDATE runs SET status = 'running', lease_token = ?, lease_expires_at = ?,
        deadline_at = ?, command_claim_version = ? WHERE id = ?`,
        )
        .run(
          randomUUID(),
          now + leaseMs,
          now + run.maxRuntimeMs,
          kind === "command" ? 1 : 0,
          run.id,
        );
      this.event(
        run.id,
        kind === "command" ? "command.claimed" : "run.started",
        { simulation: run.simulation },
        now,
      );
      return this.getRun(run.id);
    });
  }

  private owned(id: string, token: string, now: number): Run {
    const run = this.getRun(id);
    if (
      !["running", "cancelling"].includes(run.status) ||
      run.leaseToken !== token ||
      run.leaseExpiresAt === null ||
      run.leaseExpiresAt <= now
    ) {
      throw new DomainError(409, "Worker lease lost; reconciliation required");
    }
    return run;
  }

  heartbeat(id: string, token: string, leaseMs: number, at?: number): Run {
    requireInteger(leaseMs, "leaseMs", 100, 60000);
    return this.transaction(() => {
      // Read the clock after acquiring the lock: contention may outlast the lease.
      const now = at ?? Date.now();
      this.owned(id, token, now);
      this.db
        .prepare("UPDATE runs SET lease_expires_at = ? WHERE id = ?")
        .run(now + leaseMs, id);
      return this.getRun(id);
    });
  }

  recordClaudePermission(
    id: string,
    token: string,
    requestId: string,
    decision: "requested" | "withdrawn" | "deny" | "full",
  ): void {
    this.transaction(() => {
      const now = Date.now();
      const run = this.owned(id, token, now);
      if (
        run.status !== "running" ||
        (run.deadlineAt ?? 0) <= now ||
        run.agent !== "claude-code" ||
        run.permissionMode !== "edits" ||
        this.runKind(id) !== "agent"
      )
        throw new DomainError(
          409,
          "This run cannot accept a permission decision.",
        );
      if (decision === "full")
        this.db
          .prepare("UPDATE runs SET permission_mode = 'full' WHERE id = ?")
          .run(id);
      this.event(id, "run.permission_" + decision, { requestId }, now);
    });
  }

  appendLog(
    id: string,
    token: string,
    message: string,
    at?: number,
    kind: LogKind = "text",
    request?: ToolRequest,
    /** Argent recorded only the start of this reply. */
    cut = false,
  ): void {
    this.requireAgentRun(id);
    if (!LOG_KINDS.has(kind)) throw new DomainError(400, "Invalid log kind");
    const reply = kind === "text" && !this.getRun(id).simulation;
    requireString(
      message,
      "message",
      reply ? LOG_CHARACTERS.reply : LOG_CHARACTERS.line,
    );
    if (cut && !reply)
      throw new DomainError(400, "Only an agent's reply can be marked as cut");
    // Only a tool request or a tool's error result carries its kind.
    if (
      request !== undefined &&
      (!TOOL_REQUESTS.includes(request) ||
        (kind !== "tool" && kind !== "tool_error"))
    )
      throw new DomainError(400, "Invalid tool request kind");
    this.transaction(() => {
      const now = at ?? Date.now();
      const run = this.owned(id, token, now);
      if (run.status !== "running" || (run.deadlineAt ?? 0) <= now) {
        throw new DomainError(409, "Run is stopping");
      }
      const row = this.db
        .prepare(
          "SELECT COUNT(*) AS total FROM events WHERE run_id = ? AND type = 'agent.log'",
        )
        .get(id)!;
      if (
        (row.total as number) >=
        (run.simulation ? MAX_LOG_EVENTS : MAX_REAL_LOG_EVENTS)
      )
        throw new DomainError(409, "Run log limit exceeded");
      this.event(
        id,
        "agent.log",
        run.simulation
          ? { message, simulation: true }
          : {
              message,
              kind,
              ...(request ? { request } : {}),
              ...(cut ? { cut } : {}),
              simulation: false,
            },
        now,
      );
    });
  }

  cancel(id: string, at?: number): Run {
    return this.transaction(() => {
      const now = at ?? Date.now();
      const run = this.getRun(id);
      if (run.status === "queued" || run.status === "running") {
        const state = run.status === "queued" ? "cancelled" : "cancelling";
        this.db
          .prepare("UPDATE runs SET status = ? WHERE id = ?")
          .run(state, id);
        this.event(
          id,
          `${this.runKind(id) === "command" ? "command" : "run"}.${state}`,
          {},
          now,
        );
      }
      return this.getRun(id);
    });
  }

  finish(
    id: string,
    token: string,
    status: "completed" | "failed" | "cancelled" | "needs_attention",
    detail: Record<string, unknown>,
    evidence?: Evidence,
    at?: number,
  ): Run {
    return this.transaction(() => {
      const now = at ?? Date.now();
      const run = this.owned(id, token, now);
      if (
        this.runKind(id) === "command" &&
        (status === "completed" || evidence !== undefined)
      )
        throw new DomainError(
          409,
          "Dormant command jobs cannot complete or record evidence",
        );
      if (status === "completed") {
        if (
          run.status !== "running" ||
          (run.deadlineAt ?? 0) <= now ||
          !validEvidence(run, evidence)
        ) {
          throw new DomainError(
            409,
            run.simulation
              ? "Completion requires a live run and independent simulation evidence"
              : "Completion requires a live run and an independent worktree record",
          );
        }
        this.event(id, "verification.recorded", { ...evidence }, now);
      }
      this.db
        .prepare(
          `UPDATE runs SET status = ?, lease_token = NULL, lease_expires_at = NULL WHERE id = ?`,
        )
        .run(status, id);
      this.event(
        id,
        `${this.runKind(id) === "command" ? "command" : "run"}.${status}`,
        { ...detail, simulation: run.simulation },
        now,
      );
      return this.getRun(id);
    });
  }

  reconcile(at?: number): number {
    return this.transaction(() => {
      const now = at ?? Date.now();
      const rows = this.db
        .prepare(
          `SELECT id FROM runs WHERE status IN ('running','cancelling')
        AND lease_expires_at <= ?`,
        )
        .all(now);
      for (const row of rows) {
        this.db
          .prepare(
            `UPDATE runs SET status = 'needs_attention', lease_token = NULL,
          lease_expires_at = NULL WHERE id = ?`,
          )
          .run(row.id as string);
        this.event(
          row.id as string,
          `${this.runKind(row.id as string) === "command" ? "command" : "run"}.needs_attention`,
          { reason: "worker_lease_expired", replayed: false },
          now,
        );
      }
      return rows.length;
    });
  }
}
