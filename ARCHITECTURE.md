# Architecture

Status: the M0 engine, the P1 local desktop prototype and the P2 desktop shell are
implemented. The desktop app runs Claude Code, and Codex in development, in local worktrees
with changes, exact-commit checks and confirmed GitHub draft publication
([local MVP](docs/specs/0013-local-mvp.md)). GitHub-URL workspaces and cloud work remain simulated. The managed architecture below is
the proposed later target.
No upstream fork, cloud deployment or paid resource is configured.

## Shape and boundaries

A modular monolith with separate API and worker processes. An installed desktop
application is the primary client; it reads state and sends commands without
owning execution. The website links to source and documentation. Signed installers are planned.
Browser access may be added as a secondary client. Keep authoritative execution
state outside suspendable workspace compute.

```mermaid
flowchart LR
  Website[Product website and downloads] --> Desktop[Installed Argent desktop app]
  Desktop --> API[Control API]
  Client[Optional browser or CLI] --> API
  API --> DB[(Durable database and events)]
  Worker[Independent worker] --> DB
  Worker --> WP[Workspace adapter]
  Worker --> Agent[Agent adapter]
  WP --> Sandbox[Persistent workspace / isolated compute]
  Agent --> Runner[Agent harness in sandbox]
  Worker --> Verify[Independent checks and policy]
  Verify --> GH[Scoped GitHub PR broker]
```

M0 implements the control API, durable SQLite store and independent worker with
local simulation adapters. P1 adds the installed desktop client and local download
page source. L1.1 and L1.2 add Claude Code in local worktrees. Real cloud
workspaces and the GitHub PR broker remain M1 targets. Agent runs record simulation or local Git evidence. Separately approved local checks
execute in a fresh checkout and persist their results for the exact commit.

## Persistence and execution

M0 stores workspaces, runs and ordered events in SQLite with WAL, full synchronous
commits, foreign keys and indexed run/event lookups. `BEGIN IMMEDIATE` serializes
claims and state transitions across processes. A partial unique index permits
one active run per workspace. An application guard also blocks uncertain runs.
Run insertion and its queue event commit together; completion and verification
evidence commit together. There is no separate in-memory task queue.

A claim persists a random fencing token, lease expiry and absolute execution
deadline before invoking an adapter. Heartbeats extend a live lease only. Every
worker write validates ownership. The API omits fencing tokens from responses.
Idempotency keys deduplicate submission and reject changed payloads.

```mermaid
stateDiagram-v2
  [*] --> queued
  queued --> running: atomic claim
  queued --> cancelled: cancel
  running --> cancelling: cancel requested
  cancelling --> cancelled: worker acknowledges
  running --> completed: independent evidence recorded
  running --> failed: acknowledged failure or deadline
  running --> needs_attention: expired lease or shutdown
  cancelling --> needs_attention: expired lease or shutdown
```

An unknown outcome is never retried automatically. `needs_attention` blocks
new work and lifecycle changes for the workspace. P1 adds audited abandonment
for simulated runs. A replacement desktop service can resolve an interrupted
local agent run as failed after confirming its recorded group is gone on the
same boot. Hosted-provider reconciliation is planned.
Reconnect reads run state and events after an
ordered cursor; it does not dispatch work. No exactly-once external-effects
guarantee is claimed. A database token cannot fence a Git push or cloud process.

The worker must remain running for execution and lease reconciliation. API
availability and worker availability are independent; neither survives shutting
down this local computer. Laptop-independent execution requires an available worker on another host.
The scripted adapter is cooperative and bounded. Arbitrary blocking code must
never run inside the control-plane process; future adapters control isolated
processes with provider-enforced resource/deadline limits.

## Desktop delivery

P1 uses Electron 45.2.3 with a sandboxed, context-isolated renderer and no Node
integration. Packaged assets load through an allowlisted custom protocol and CSP.
The preload exposes named operations only; the main process validates the exact
main-frame sender and translates operations to authenticated loopback requests.
Only the service/main process can read the private operator credential.

The desktop's detached service cohosts the HTTP API and bounded worker loop for
this single-host prototype. The original separate API/worker mode remains tested.
A separate SQLite ownership database holds an exclusive OS-backed lock while the
service runs; process death releases it without relying on PID liveness. API and
worker data use the main WAL database. The desktop reconnects to a service by
private instance identity and health challenge, not just an open port, and
uses it only when its health check reports the desktop's own build: a
SHA-256 of the compiled modules. A live service of another build is shown as
such and only offered a stop
([service build check](docs/specs/0013-local-mvp.md#service-build-check)).

The first usable prototype must launch as a local desktop application, with
workspace/task controls, activity history and verification details. The desktop
shell must keep privileged filesystem/process APIs and credentials outside its
renderer, use a narrow validated bridge, and load only trusted packaged content.
It connects to a persistent local service or a configured remote control plane.
Window close, application exit and explicit execution-service shutdown are
separate lifecycle operations.

Provide a packaged macOS prototype first in this development environment. Track
Windows/Linux packaging separately. Public distribution requires signed/notarized
artifacts where applicable, versioned downloads, checksums and a verified update
path. An unsigned local build must not be represented as a public-ready installer.
The website must describe available builds truthfully and never offer fabricated
download links. No publication or paid signing account is implied by development.

Startup lifecycle correction is implemented at `d2ef4e5`, with validation
recorded on 11 November 2026: a launcher
retains its spawned handle until selection of its own healthy daemon or confirmed
exit. Before returning another owner it reaps only its own contender and checks
that owner's health again. Handle cleanup covers queued and late contenders,
startup failures and timeouts. Unconfirmed cleanup fails explicitly. See the
[startup ownership acceptance contract](docs/specs/0004-desktop-prototype.md#startup-ownership-regression-acceptance).

## Internal lifecycle simulation

`Store.lifecycle` shares M0's SQLite connection through a separate
`LifecycleStore` module. Dedicated lifecycle workspace/operation/event tables
keep cloud lifecycle states distinct from metadata-only local stop/start.
Enrollment and M0 submission/claims serialize through the same database;
enrolled workspaces cannot execute via the local adapter, even when ready.

The internal simulation-only worker claims operations, records dispatch intent,
requires quiescence before pause and bounds calls with an absolute deadline and
fenced heartbeat. Expiry and ambiguous outcomes block dispatch. Read-only
provider inspection may settle the original operation if identity and target
state match; an absent create marker remains inconclusive. Delete requires
confirmed absence and retains its provider ID in an audit tombstone.

This harness is not wired into the public API, desktop bridge or service worker
loop. It has no live GitHub credentials, real checkout, persistence manifest,
real provider, resource policy or full cleanup inventory. Its simulation-only
adapter contract must not be expanded for real execution before those boundaries
are implemented and verified. See [spec 0007](docs/specs/0007-cloud-workspace-lifecycle.md).

## Internal repository access simulation

`Store.repositories` adds a separate repository operation/event queue on the same
SQLite connection. Bootstrap binds a ready lifecycle workspace and provider ID;
its enrollment and lifecycle requests serialize under the same write lock.
Pending or uncertain bootstrap blocks pause/delete. At most one non-failed
bootstrap per workspace is allowed; even a successful checkout is not repeated
under a new request key. Clean pre-mint failures permit a fresh request.

The simulation-only worker asks a trusted server-side authority to validate the
operator/repository/ref and return numeric repository/installation IDs. Client
input cannot select the installation or permissions. Each new operation checks
authority before requesting a single-repository Contents-read token. Returned
scope/expiry is validated before resolving a full commit SHA. Checkout receives
a credential-free fixed plan and a separate ephemeral credential argument; a
separate inspection call must match the plan with hooks/submodules/LFS disabled.

Intent precedes mint/checkout dispatch; leases fence state writes. The worker
attempts bounded token revocation and channel clearing on success or failure.
Success requires checkout verification and both cleanup acknowledgments.
Exceptions are never persisted. Unknown outcomes, expired ownership and cleanup
failure retain `needs_attention` plus token/channel obligations; reconnect only
reads. This is a separate bootstrap status, not a new lifecycle-ready guarantee.

An internal, simulation-only recovery path accepts the original authenticated
operator and performs bounded, read-only independent inspection. Only fresh,
identity-bound confirmation of settled effects, revoked/absent credentials,
cleared/absent channels and no partial checkout can resolve uncertainty. The
original attempt becomes `failed`, retaining its phase and cleanup history;
an attributed receipt and event commit with that transition. A new request key
must reauthorize before bootstrap. Rejections remain blocked and record only a
fixed reason. Completed duplicate keys read their receipt; concurrent inspections
are read-only and their settlements serialize with lifecycle requests. This
does not implement actual cleanup or bypass uncertain external outcomes.

Internal `RepositoryCredentialVault` adds encrypted simulation custody to the
same SQLite database (repository schema version 4). Mint intent reserves an opaque
reference transactionally. The caller explicitly supplies a dedicated 256-bit key
and key ID; no key is persisted or discovered from host credentials. AES-256-GCM
with fresh nonces authenticates the reference and operation/operator/workspace/
provider/repository/installation identities. Fenced capture and its event commit
before token acceptance/use, including overbroad supported-format tokens. The
original trusted operator may recover with the correct key through an internal
read only; this neither performs cleanup nor resolves an uncertain attempt.
Revocation acknowledgment erases active ciphertext transactionally with its event;
confirmed audited resolution also erases it, preserving historical states and the
reference. This is logical erasure, not physical WAL/backup deletion.

The fixtures prove contract handling only. The bootstrap/recovery harness has no
live GitHub adapter, real authorization/sign-in service, production key custody,
isolated Git runner or dependency execution. A crash before mint-response capture still leaves an
unknown token, and losing the injected key prevents recovery. Key rotation and
backup remain unimplemented. Production secret custody and live
isolation/credential-leak tests are mandatory before enabling
real adapters. In particular, an inspector must independently
prove old requests cannot complete after resolution; simulation does not prove it.
The installed client, public API and normal service worker remain on M0/P1.

`cleanupRepository` adds explicitly requested internal simulated recovery cleanup
(schema version 5). One transaction reserves one attributed attempt per uncertain
bootstrap, with a unique request key and absolute deadline. Duplicates only read;
no restart/reclaim or new key can repeat that cleanup. Independent fresh inspection
must confirm original effects have settled and bind operation identities plus the
cleanup ID/event cursor. Its timestamp and event commit before dispatch. Only a
recoverable active token is passed to revocation; channel/partial-checkout cleanup
receives the immutable original operation. Every action records intent and a
bounded acknowledgment; revocation erases custody transactionally. Failure stops
further dispatch. No original bootstrap history is rewritten and acknowledgment
alone leaves the workspace blocked.

Resolution additionally requires independently confirmed settled cleanup effects
for the exact cleanup ID/current event cursor. An active coordinator or stale
inspection cannot unlock the operation; deadlines/state fence late writes.
After process death, a historical `running` cleanup with an expired deadline is
not reclaimable; only independent inspection/manual recovery can settle it.
This contract supplies no production request fencing, cleanup or key management.

## Read-only GitHub preflight

`github-preflight.ts` contains a real fixed-origin GET transport, verified through
synthetic HTTP responses and the recorded live device pilot. A trusted caller supplies the operator,
previously linked GitHub user, selected numeric identities/ref and explicit
in-memory user token/App JWT. It checks user, repository, App installation policy
and branch identity through four read-only routes. It returns a labeled immutable
observation, not authorization to mint or execute; the API/renderer/service loop
has no entry point. No raw response body, credentials or exception text is returned.

The transport pins `api.github.com`/REST `2026-03-10`, separates App/user credentials,
prohibits redirects/retries and bounds total runtime and streamed bytes. Injected
transport always marks its result simulated. It neither implements OAuth consent/
binding establishment nor attests user-token issuer. These point-in-time reads
cannot fence later authorization/ref changes. Before live use, complete
[spec 0010](docs/specs/0010-live-repository-pilot-gates.md).

The simulation token parser and encrypted-envelope guard now share a 4,096-byte
bound for GitHub's opaque stateless installation-token format. Encoded claims are
never used to authorize access. Scope/expiry checks remain separate; compatibility
does not enable live adapters or supply production secret custody.

## Explicit GitHub device pilot

`github-device.ts` implements bounded App device sign-in with fixed GitHub POST
endpoints and protocol-compliant pending/slow-down polling. A lost exchange
response stops; there is no automatic retry/restart. Only the public user code and
verification URL leave the auth component. The opaque session keeps its token in
a private field, discards refresh credentials and exposes only read-only preflight.
Close/expiry blocks further reads. Closing is local forgetting, not remote revocation.

`github-pilot-key.ts` loads only an explicit private owned file/directory, rejecting
symlinks/hardlinks, unsafe modes, oversize data, weak/non-RSA keys and a mismatched
public fingerprint. It signs a short-lived RS256 JWT; no private-key export API is
exposed. `github-pilot.ts` ties this signer to device authentication and the existing
preflight under the local OS operator. An explicit private config supplies the
previously approved non-secret identities; `/user` must match the expected numeric
GitHub user before a successful receipt is returned.

`scripts/github-pilot.ts` is opt-in through `npm run github:pilot`. It saves only a
redacted immutable observation using an atomic rename beside the config, then
forgets the session token. This receipt is not a durable grant/state transition in
the execution store. No API, desktop bridge or worker command is added. This
single-host pilot needs no browser callback/public ingress and never inherits
host GitHub credentials. A live pilot has verified the expected user, private fixture and full SHA through
this path. Persistent refresh/revocation, production key custody, remote operator
authentication and isolated execution remain unimplemented.
See [spec 0011](docs/specs/0011-github-device-pilot.md).

## Managed target

Use PostgreSQL before multiple hosts or tenants. Preserve atomic state/event
writes, idempotency receipts, fenced claims and conservative reconciliation.
Use database-backed work dispatch initially; introduce an outbox when dispatch
crosses another service boundary, not a second uncoordinated queue.

Retain the current core for bounded M1a. T3 runtime evaluation is deferred until
measured complexity justifies it; source review alone does not prove superiority.
Keep lifecycle machinery narrow and do not build a general workflow system. Temporal or DBOS is
an option once actual branching/retry complexity justifies the operational cost.

First cloud candidate: E2B; alternatives are Vercel Sandbox or a maintained
open runtime. `WorkspaceAdapter` owns lifecycle and opaque provider IDs.
`AgentAdapter` translates official sessions/events, cancellation and usage.
The M0 interfaces intentionally implement only the exercised operations;
expand them alongside real provider contract tests rather than inventing a
universal protocol. ACP may help interoperability; MCP supplies tools, not our
durability or workspace lifecycle.

Persist repository ID, installation ID, provider workspace ID, base/head commit,
worktree/branch, runner identity, agent session reference, policy version,
execution attempts, approvals and evidence references. Keep transcript/session
files on retained storage: a saved session ID alone is insufficient recovery.

Idle suspension is allowed only after the runner has acknowledged quiescence.
E2B pause restores memory and processes; never equate unpause with starting a
fresh task. On a crash, reconcile existing provider/run identity before issuing
commands. An unknown outcome requires human action. A stop/snapshot preserves
files but may not preserve processes; adapter capabilities must be explicit.

## Evidence and external actions

Verification is owned by the orchestrator and records command argv, trusted
policy source, exit status, timestamps, stdout/stderr artifact references and
tested commit SHA. Execute it in isolated compute. Do not accept a modified
agent-owned test script as sufficient independent evidence; compare policy and
test changes to the trusted base and surface changes for review.

Capture diffs and test evidence for the exact commit proposed in a PR. A PR
broker, outside the agent sandbox, uses a GitHub App installation token scoped
to the selected repository. It creates a draft PR only after policy passes and
records the returned external ID. After a timeout, inspect provider state by
branch/run marker before any retry. Push/PR/merge are distinct approved effects.
The MVP never automatically merges. Repairs have an explicit finite attempt
budget; failed evidence remains visible.

## Security and operations

M0 uses a unique operator bearer token and loopback binding. It rejects browser
origins, validates inputs, caps bodies/events and never launches repository code.
It has no tenants, TLS termination, OAuth, production secret store or public
ingress. Local workspace directories persist files; they are not a sandbox.
The desktop service additionally enables the local Claude Code adapter, as
described below. Trusted host owners can inspect or alter local state; this
prototype is not tamper-resistant evidence storage.

The managed product needs authenticated users and authorization on every
workspace/run/artifact, isolated microVM execution, no host mounts or Docker
socket, restricted egress, resource quotas, controlled artifact URLs, encrypted
secrets, short-lived scoped credentials and redaction before event storage.
Never copy desktop subscription credentials into hosted workers. Separate an
agent's inference credential from GitHub/cloud control-plane credentials.

Track runtime, provider storage, token usage and budget reservations. Provider
usage may arrive after requests complete; accounting alone is not a hard spend
cap. Combine bounded runs/turns, preflight budgets and provider account controls.
Deletion must revoke credentials and explicitly address retained disks,
snapshots, logs and backups; suspension is not deletion. Provider IDs and cleanup
intent must be recorded before and after external lifecycle operations so crashes
do not silently orphan resources.

See [due diligence](docs/research/technical-due-diligence.md) for dated evidence
and [MVP acceptance criteria](docs/specs/0002-cloud-mvp.md) for release gates.

## Planned continuity and control requirements

The [roadmap](ROADMAP.md) adds portable history/evidence
restore and visible real-execution controls to managed release. The
[continuity contract](docs/specs/0006-portable-continuity.md) defines
manifest integrity/completeness, credential exclusion and restore to an independent
installation with our hosted endpoints unavailable. Imported active/uncertain
work must reconcile or remain `needs_attention`; restore cannot dispatch an old
external effect or promote imported agent statements into trusted evidence.

Expose execution location, durable progress, connection freshness, blocked input
and verification separately. Specify approval/input transitions and timeouts with
the real agent adapter. Supported subscription sign-in is a product preference,
subject to provider/deployment validation; API keys remain the technical-pilot
path. Neither preference permits extracting host credentials or silently switching
to paid API usage. The offline historical slice below is implemented; real-execution
controls and full managed continuity remain open. Process boundaries and the
target diagram above remain unchanged.

## Offline historical continuity

`continuity-export.ts` opens an explicit source database read-only and reads one
consistent M0/P1 simulation-workspace snapshot. It rejects real local workspaces
and command jobs, and rejects cloud lifecycle/bootstrap records instead of
omitting their cleanup obligations. Export of real Claude Code transcripts and
Git changes remains planned. The versioned JSON format in
`continuity.ts` contains projected metadata/events, optional selected text and
canonical fixed simulator artifacts, hashes, bounds and an omission inventory.
No lease, request key, credential envelope, raw event payload or discovered file
is exported. Text is private opt-in data, not automatically sanitized prose.

`ContinuityStore` restores validated bundles into a separate, application-identified
private SQLite database. Each immutable import and its event commit together;
identical digests deduplicate. This database has no workspace/run dispatch tables.
Historical views normalize imported active/uncertain statuses to `needs_attention`
while retaining original status; all imported verification remains untrusted and
simulated. Checksums establish integrity, not authenticity or fresh verification.
The offline CLI does not import workers, call providers or extract scripts/files.
No API/desktop bridge capability or remote ingress is added.
See [spec 0012](docs/specs/0012-portable-history.md) for the scope and test contract.

## P2 desktop presentation

[Spec 0008](docs/specs/0008-desktop-workspace-shell.md) organizes the renderer
into workspace/session navigation, central activity/composer and a right inspection/
terminal shell. `ui/shell.ts` contains presentation-only navigation; its packaged
script is explicitly allowlisted. The existing app/bridge owns validated service
commands. The composer opens the existing task/runtime review and preserves any
read-only uncertain submission. Settings collects no credentials. The historical
terminal, file/diff, migration and mobile previews invoked no external effects; L1.3 now supplies the real local changes panel. The headless
engine, loopback boundary and execution ownership are unchanged.

P2.1 bundles licensed Lucide SVG masks and uses an exact local protocol asset
allowlist populated from packaged SVG filenames. No remote icon/font resources
or renderer privileges are added. Presentation state includes workspace-scoped
memory-only composer drafts and keyboard tab/search navigation. See
[the desktop UX contract](docs/specs/0009-desktop-ux-polish.md).

## P3 desktop restyle

[Spec 0015](docs/specs/0015-desktop-restyle.md) replaces the P2 layout. The
renderer is split into small modules: DOM helpers, a pure presentation model
(tested in Node), state, and views for the sidebar, conversation, record,
composer and search. Each workspace shows one conversation, with every run as a
turn that ends in Argent's record. The composer calls the existing `createRun`
bridge method directly with an idempotency key; an unconfirmed key is kept and
retried, never regenerated. Placeholder inspector, terminal, migration and mobile
surfaces are removed. The protocol allowlist is still built at startup from strict
filenames: the renderer's own `*.js` modules, `icons/*.svg`, `fonts/*.woff2` and
two brand images. No bridge method, renderer privilege or network access is added.

The visual foundation of [spec 0020](docs/specs/0020-cockpit.md) (its step 2)
keeps that boundary. The engraved background is drawn by `texture-worker.js`, a
dedicated module Worker that is one of the renderer's own allowlisted modules:
the page decodes the packaged `turned-silver.webp`, transfers the bitmap, and the
Worker draws into an OffscreenCanvas and returns bitmaps for two canvases. It
loads nothing itself, and no image URL is created, so the content security policy
is unchanged. Continuous motion animates only `transform` and `opacity`, runs
only while the workspace in view has a running turn, and pauses while the
document is hidden. The one-second poll writes to the page only what changed.

The card column (step 3) keeps it too. `cards.ts` is a pure model that turns
records and readings into each card's line, tested in Node; `cockpit.ts` draws
it. The cards use bridge methods the renderer already had (the latest check,
workspace changes, the publication receipt and the turn's artifact), at the
moments the spec lists, and never read while an agent turn runs. No bridge
method, route or record is added.

The Roadmap card (step 5) adds three read-only routes and one stored
preference. `base-commit.ts` is the bounded reader of a workspace's recorded
base that the command configuration already used, now shared: it checks the
worktree, repository and base identity before and after, and reads only Git
objects named by the base tree, with literal pathspecs, through the hook-free
Git wrapper. `roadmap-file.ts` lists regular Markdown and text files at the
base (at most 500, 256 KiB each, names without control or bidirectional
characters), stores one chosen path per repository, keyed like the command
approval by the Git common directory, and reads that path's blob at the base.
A choice is accepted only when it exactly matches the service's own listing,
and the desktop bridge forwards only a path it was offered for that workspace.
The renderer's `roadmap.ts` parses the text, shown through `textContent`; the
branch side comes from the existing changes reading, never from a new read of
the worktree. Nothing in the file is executed, sent to an agent or used to
decide anything.

The [desktop interaction revision](docs/specs/0020-cockpit.md#desktop-interaction-revision-in-development)
in development keeps the activity log and project map in the renderer.
The map groups existing workspace records by repository path and starting
commit. Its Changed files disclosure shares the card and dock request
lifecycle. The renderer reuses line counts per immutable file reading.
During a same-workspace refresh a previous file list is labelled and
disabled. A switch, archive or disconnect invalidates the preview.
No additional service operation or agent call is required.

The existing `/service/stop` response explicitly closes its keep-alive socket so
an interrupted desktop service can finish draining and release ownership. It
preserves the existing worker-shutdown `needs_attention` state and does not replay
work. The API/worker/store boundaries and loopback restriction remain unchanged.

## Local execution mode (engine and desktop controls implemented)

[Spec 0013](docs/specs/0013-local-mvp.md) adds a second workspace provider beside
the simulation. A `local-worktree` workspace records a local repository, its base
commit, a branch named after its element (`argent/silver`; workspaces created
before readable names keep `argent/<id prefix>`) and a worktree under the service's private data
directory. The same worker claims its runs with the same leases, deadlines,
cancellation and reconciliation; only the adapters differ. The Claude Code
adapter launches the official CLI in the worktree as a child process group,
writes the task to standard input and maps its JSON event stream to bounded log
events. Completion evidence is the worker's own inspection of the worktree
(commit, changed files, diff hash), never the agent's statement.

The [desktop permission flow in development](docs/specs/0013-local-mvp.md#claude-code-permission-requests-in-development)
keeps the Claude Code input pipe open in Edits only. The service pairs
a live CLI control request with a fresh request ID. The renderer can return
only a decision and the two IDs. The store checks the lease and deadline
and records a grant with the mode change in one transaction. The adapter
then requests the CLI mode switch and waits for confirmation before replying
with the original tool input. A failed switch stops the turn. The grant
records consent, never proof that a command ran. Restart loses the live
pipe and any unanswered request. No worker reconstructs it from events.

[Codex support](docs/specs/0013-local-mvp.md#l16-codex-and-model-choice) is in development.
The workspace owns the agent choice. The store copies it onto each run at
enqueue time and defaults existing local rows to Claude Code. The desktop
service checks readiness for that CLI. The worker refuses a mismatched agent.
A leased Codex run binds the CLI's thread identifier to the workspace in the
same transaction as the event. Follow-ups pass that identifier explicitly.
Each Codex turn receives a private temporary copy of the CLI's cached model
catalog with sub-agents removed, deleted when the turn ends.
The worker still collects the worktree record independently of the CLI.

The [composer refinement](docs/specs/0015-desktop-restyle.md#dashboard-and-model-choice-acceptance-in-development)
in development uses a read-only desktop call with no arguments to obtain
model suggestions. The main process reads bounded local CLI catalog files
and returns only recognized model IDs, generated labels, supported effort
levels and local icon URLs. The renderer cannot request a file path or
launch a CLI. The store validates the requested options and the worker
passes them to the workspace's CLI.

The detached desktop service is both the control plane and the execution host in
this mode, on the developer's own computer and as the developer. That is a
deliberate, labelled exception for local use: it is not isolation, and a remote
or managed control-plane host still never executes repository code. Argent's own
Git commands disable hooks and fsmonitor, every process is started without a
shell, and agents receive an allowlisted environment without provider API keys.
The repository folder reaches the service only from a native dialog in the
desktop main process, or from a workspace the service already recorded; the
sandboxed renderer cannot pass a path.

### Local hardening contract

The implemented [local hardening acceptance criteria](docs/specs/0013-local-mvp.md#local-execution-hardening)
require a supervisor to retain process-group ownership until quiescence, including
early transcript rejection. Unconfirmed termination blocks the workspace;
database leases and operator notes do not prove an old process has stopped.
A [desktop recovery action](docs/specs/0013-local-mvp.md#agent-process-reconciliation-after-a-service-crash)
uses a private launch record and a same-boot kernel probe. The process group
number stays inside the service. A developer requests the check by run ID.

A [cancellation follow-up](docs/specs/0013-local-mvp.md#cancellation-regression-acceptance)
is implemented in main `88ea2e9` for transient process-group permission errors during exit.
It bounds retries within the live supervisor and still requires independent
quiescence checks. It does not unlock historical uncertain runs or add recovery
after a service restart.

Trusted Git commands use bounded asynchronous child processes and neutralize
configured filters. Repositories containing submodules are unsupported: their
nested configuration and contents cannot be safely covered by parent-only
inspection. Versioned evidence binds untracked content as well as tracked diffs,
with explicit size and filesystem limits. This is a record of Git-visible content,
not a sandbox, a test result or an atomic filesystem snapshot.

The desktop dispatch change in development reserves two slots for agent turns
and two for approved commands (checks or run actions). Both use atomic store
claims and the single-run-per-workspace constraint. Shutdown drains all slots before closing
the store. The renderer retains the selected run's bounded event history and
paginates it without changing execution ownership.

### Read-only local changes

The authenticated changes service and desktop panel are implemented. Evidence
recorded on 11 November 2026 at `37ea7804b1c024e6324b766951ab98329c7037b0`
covers the complete native inspection flow. A narrow `workspaceChanges(id)`
bridge accepts only a workspace UUID and validates response identity, hash format,
file metadata and content bounds. The changes request has a twenty-second client
timeout to accommodate the service's ten-second inspection deadline and cleanup;
other client requests keep their existing timeout.

The desktop uses a modal changed-file list and selected
unified diff, read on open or explicit refresh. Transcript polling never scans
repository content. Closing, changing workspace or observing a service disconnect
invalidates pending results. All content is literal text, with quoted filenames
and visible control-character escapes. Inspection never dispatches work or
replaces a verification record. See the
[acceptance criteria](docs/specs/0013-local-mvp.md#desktop-changes-acceptance).

### Internal local command configuration

The internal, read-only `local-command-config.ts` module is implemented at
`914323d962b031f4e44e9c0047c626c5800e6643`, with validation recorded on
11 November 2026. The reader derives owned workspace
identity from the store and reads the fixed
`argent.json` blob at the exact stored base through trusted Git. It validates a
bounded versioned schema of argument arrays and returns immutable commands,
source hashes and an approval-candidate identity. It has no worker entry point
and launches no configured command; the approval service and desktop dialog
below display its result.

The candidate hashes the canonical common Git directory, its device and inode,
the exact configuration bytes' SHA-256 and the interpretation-policy version.
Sibling workspaces and later bases with identical bytes share the candidate;
changed content or an ordinarily replaced repository does not. This identity
is not a persisted approval. Rechecked filesystem identities detect observed
replacement, not arbitrary concurrent tampering by the host owner.

See the [reader acceptance contract](docs/specs/0013-local-mvp.md#internal-command-configuration-reader-acceptance).
The [implementation evidence](docs/specs/0013-local-mvp.md#internal-reader-implementation-evidence)
records passing reader and repository checks, plus full-suite test failures,
unchanged-main comparisons and a controlled reproduction of the short test
lease's sensitivity. The test-only correction preserves production expiry rules.
Internal approval storage is implemented at
`268ed61759d50285d5a89d3319542caff6027ac4` under the
[durable approval acceptance contract](docs/specs/0013-local-mvp.md#internal-durable-command-approval-acceptance).
`Store.localCommandApprovals` shares the existing SQLite connection. Fresh
server-side reads bind immutable per-operator snapshots to repository identity,
exact bytes and policy; snapshot, attributed event and idempotency receipt commit
atomically. Every snapshot read verifies its stored checksum, including historical
receipts; the checksum detects accidental corruption and can be replaced by the
host owner. A duplicate
request returns only historical audit data. Reuse lookup
freshly reads and compares the candidate and stored snapshot, including across
sibling workspaces and newer bases. It supplies a point-in-time match, not a
portable grant or permission to dispatch. Approval has no worker entry point and
never queues work; it is reached only through the local service routes and the
desktop dialog below. Existing history exports and restores
exclude its authority. The executable local checks described below consume separately reviewed commit consent. Before a result qualifies as verification,
command-defining and test changes must be compared to the trusted base and
surfaced for human review; freezing argv alone is insufficient.

[Suggested npm commands](docs/specs/0019-suggested-commands.md)
use the same approval and consent flow. When the root configuration entry is
absent, the reader checks the lockfile marker and the pinned manifest. The
suggestion identity includes the repository, versioned rule and exact actions
and arguments. The stored descriptor records the reviewed base and input paths.

### Configuration approval service

The configuration approval service implements the
[service acceptance contract](docs/specs/0013-local-mvp.md#configuration-approval-service-acceptance-in-development).
The authenticated GET reads configuration and its approval from one
source observation. POST takes the displayed `expectedCandidateIdentity` in the
body and the request key in the `Idempotency-Key` header. The service owns the stable single-user actor,
independent of its rotating bearer token. Receipts remain historical and cannot
dispatch work. Standalone mode stays disabled. The service step adds no
renderer bridge; the desktop step below does. The accepted execution and
candidate-review contracts are unchanged.

### Desktop configuration approval

The desktop's Commands dialog uses those two routes under the
[desktop acceptance contract](docs/specs/0013-local-mvp.md#desktop-configuration-approval-acceptance-in-development).
The preload adds `commandConfiguration` and `approveCommandConfiguration`. The
renderer supplies a workspace identifier, the candidate identity of the
configuration it displayed and a request key; the main process validates their
formats and rebuilds each response from validated fields with the reader's own
schema. Commands, paths, revisions and the operator never come from the
renderer. The dialog reads only when opened, on Refresh and after an approval
request, and shows approval only from a fresh reading, never from a receipt.
Arguments are literal text with every character outside printable ASCII
escaped. Approval still creates no job and runs nothing.

### Dormant command ownership

Internal command ownership is implemented at
`f70dbf3240daa14e4a8240ba5aaf16694015e3dc` under the
[acceptance contract](docs/specs/0013-local-mvp.md#dormant-command-job-ownership-acceptance).
It shares the runs table, active-workspace exclusion, request-key
namespace, leases, deadlines and uncertainty handling with agent runs. A command
detail binds an action to a freshly matched operator approval and the workspace's
base configuration. Its version-1 payload is explicitly dormant and execution
is forbidden: it is not a complete reviewed execution plan.

The database claim protocol requires a command-specific version marker in the
same update as the lease. An older claim statement omitting that marker must
fail atomically, even when prepared before migration. Older workers may stop
with an error; graceful downgrade and older-client interpretation are not
supported. This marker never authorizes execution. The existing worker must
claim only agents and guard the kind before selecting an adapter. Public agent
lists and routes, artifacts and portable simulation history must exclude command
jobs. Dormant version-1 records cannot execute. The local worker runs only the
separately authorized executable jobs described below.

### Internal exact-commit candidate observation

Implemented at `b7c426b` under the
[acceptance contract](docs/specs/0013-local-mvp.md#internal-exact-commit-candidate-observation-acceptance),
with [validation evidence](docs/specs/0013-local-mvp.md#internal-candidate-observation-evidence)
recorded on 11 November 2026.
A read-only inspector binds the stored workspace/base, observed HEAD/tree and a
fresh operator configuration approval. It compares the raw index and safely read
tracked bytes/modes to HEAD, rejecting nonignored untracked changes. Final
per-file identity/metadata checks detect observed edits after earlier reads.
The existing changes reader supplies the no-follow filesystem logic; its public
live display contract remains unchanged.

The returned object explicitly has no human review, no tests and no permission
to execute. It is a bounded point-in-time observation, not an atomic snapshot.
Ignored dependencies and build outputs remain excluded; the verification
worker requires a fresh owned checkout and complete candidate review. No
receipt, job, endpoint, desktop control or runnable plan is created.

Argent's Git commands ignore the developer's global and system configuration.
The exception is `developerIdentity` in `src/git.ts`: one `git config` read of
the user and author name and email, to fill in the
[commit form](docs/specs/0013-local-mvp.md#commit-staged-changes). It runs no
hook, filter, helper or transport.

Trusted Git transport denial uses an empty `GIT_ALLOW_PROTOCOL` allowlist, which
[overrides protocol configuration](https://git-scm.com/docs/git#Documentation/git.txt-GITALLOWPROTOCOL).
`GIT_NO_LAZY_FETCH=1` adds a guard where supported; older Git still denies
transport. Optional index refresh remains disabled. Local marker-only fixtures
exercise explicit protocol overrides and missing promisor objects without a
network or account. No minimum Git version is raised.

### Internal pinned candidate review

Implemented at `042a169` under the
[acceptance contract](docs/specs/0013-local-mvp.md#internal-pinned-candidate-review-acceptance),
with [validation evidence](docs/specs/0013-local-mvp.md#internal-pinned-review-evidence)
recorded on 11 November 2026. The read-only `local-command-review.ts` module
first requires a fresh exact-commit observation, then compares the recorded
base tree with the observed commit's tree. Trusted Git reads only objects named
by those two commits through the stored repository's pinned common directory.
Each commit, recursively traversed tree and changed blob is checked against its
object ID; changed blobs also match their declared sizes. The live changes inspector and the review share one comparison
helper for exact renames and bounded whole-file hunks; the inspector's public
contract is unchanged.

The immutable result lists every changed path with modes, blob IDs and sizes.
Binary content has identity only and is labelled as never displayed. Commands
always come from the approved base; the candidate's own configuration file is
reported as unchanged, changed or removed. Argent does not guess which changed
files a command executes, so the complete change set is the review. The review
identity binds the observation and every changed entry.

Any failure, overflow, cancellation or deadline yields no review. The
service uses the complete review to bind consent to the exact commit.

### Internal candidate consent

Implemented under the
[consent acceptance contract](docs/specs/0013-local-mvp.md#internal-candidate-consent-acceptance-in-development).
`local-command-consent.ts` recomputes the pinned review and accepts only the
identity the trusted caller says was displayed. Every changed entry must be
text; binary and invalid-UTF-8 entries and review overflow are refused. The
approved configuration must contain `test`. The versioned consent binds setup
followed by test to one actor, workspace, configuration approval, review,
observation, base, commit and tree, with no raw repository text in SQLite.

The receipt and its event commit atomically. Retrying an identical request
returns validated history, even if the worktree is gone. A fresh match requires
another complete review; a different commit or unclean worktree cannot reuse
consent. New consent also requires an idle running workspace, checked again in
the write transaction. Receipts and matches explicitly forbid execution.
The service and desktop implement the
[desktop candidate-review contract](docs/specs/0013-local-mvp.md#desktop-candidate-review-and-consent-acceptance-in-development).
An explicit GET obtains one fresh review and checks for a matching historical
receipt; POST records only the displayed review identity. Both use the stable
service actor and omit it from the desktop response. The bridge rebuilds bounded
display fields, and the renderer shows the complete escaped text change set
before enabling consent. Reconnect does not inspect repositories or replay consent.
At dispatch the worker obtains
exclusive ownership, revalidates consent and creates a fresh verification checkout; a
point-in-time match cannot fence later repository writes. Checksums detect
corruption, not host-owner tampering.

### Internal bounded command runner

Implemented at `e4260cc` under the
[acceptance contract](docs/specs/0013-local-mvp.md#internal-bounded-command-runner-acceptance),
with [validation evidence](docs/specs/0013-local-mvp.md#internal-bounded-runner-evidence)
recorded on 12 November 2026. `local-command-runner.ts` starts one validated
argument array through the existing process-group supervisor, in a validated
directory, with the agent's allowlisted environment and closed standard input.
It counts and hashes both output streams, retains a bounded tail, stops at a
total output limit or the deadline, and returns an immutable observation of the
outcome. Cancellation and unconfirmed termination return no result.

The local check worker calls the runner for each approved command. It binds
the observed outcomes to the commit after verification and cleanup.

### Internal verification checkout

Implemented at `217ad9d` under the
[acceptance contract](docs/specs/0013-local-mvp.md#internal-verification-checkout-acceptance),
with [validation evidence](docs/specs/0013-local-mvp.md#internal-verification-checkout-evidence)
recorded on 12 November 2026. `local-verification-checkout.ts` adds a detached
linked worktree of one exact commit under a private verification folder that
is apart from the repository and the workspace worktrees. The repository and
branch come from the store; the commit must carry the named tree and be
reachable from the workspace's own branch. Trusted Git creates the worktree
with hooks, filter commands and transports disabled. It registers without
population, then populates from inside the linked worktree so conditional
filter configuration is neutralized there too.

Before returning, Argent applies the exact-commit observation's clean-commit
check to the new folder, which the two now share, and requires that no other
file exists. Failure removes what was created, or reports incomplete cleanup.
A moved or missing folder is reported as kept. Removal takes only a checkout
object created by the live process and only the same real folder, through
Git's removal of that one worktree; Argent deletes nothing recursively itself
and prunes no other worktree.

A checkout is not isolation: a command there runs as the developer and shares
the repository's Git directory. The local check worker runs `setup`, when
configured, and then `test` or the separately approved `run` in one such checkout.
An interruption can leave a checkout behind for reconciliation.

### Clean-commit check bounds

Implemented at `2ed334f` under the
[acceptance contract](docs/specs/0013-local-mvp.md#clean-commit-scale-acceptance),
with [validation evidence](docs/specs/0013-local-mvp.md#clean-commit-scale-evidence)
recorded on 12 November 2026. The clean-commit check in `workspace-changes.ts`
hashes each file's Git blob identity while reading it and holds no content,
so its bounds protect time and not memory: 50,000 files, 2 GiB in total,
32 MiB per Git listing and a two-minute deadline. The changes panel keeps its
own smaller limits because it holds and displays what it reads. The pinned
review applies its 1,000-path limit to changed paths only.

### Executable local checks

The [desktop result contract](docs/specs/0013-local-mvp.md#desktop-setup-and-test-results-in-development)
connects consent to the local worker. `LocalCheckStore` owns versioned check
rows on the shared runs/exclusion boundary; dormant command records remain
non-executable. A transactional table migration extends the claim protocol
without losing state or references. Only the local service dispatches these
checks, through the same bounded worker pool as agents.

The worker revalidates complete review consent under its lease, creates an owned
verification checkout, captures its manifest and checks that identity before and
after setup and test. It reasserts ownership immediately before launch. Results
and audit events commit together after confirmed process and checkout cleanup;
uncertainty blocks subsequent work and never restarts a command. A queued check
whose stored record is unreadable stays queued and blocks only its own
workspace; other claims and the service continue. A confirmed stop during a
check still settles as `needs_attention` but records the confirmed
process-group termination and checkout removal as evidence for later
reconciliation. Evidence stores
argv, outcomes, timing and stream digests/counts, with no raw output retention.
The Checks dialog reads latest state explicitly; current/stale is a fresh
hash-verified review comparison, not a watcher. No agent transcript becomes test evidence.

### Run commands with separate consent

The [run-action contract](docs/specs/0013-local-mvp.md#desktop-run-action-in-development)
extends the same owned-checkout and worker path to approved setup followed by
run. Consent and results identify the action explicitly; existing setup/test
receipts remain limited to checks. A run-command result is a command outcome,
not test evidence, and latest checks and run-command records are read separately.
Workspace exclusion, pre-dispatch revalidation, immutable manifest checks,
process supervision and conservative cleanup remain shared. The fixed bounded
lifetime adds no interactive terminal, port discovery or persistent server.

## Local workspace archive

The [L1.5 archive contract](docs/specs/0013-local-mvp.md#local-archive-acceptance)
uses the local service and the existing store. A creation identity binds the
worktree directory to its original Git registration. The archive intent records
the developer's discard choice and stops new work before Git removes the
directory. The final event confirms that the directory and registration are gone
and the branch still points to the observed commit. History reads need no
worktree. An interrupted removal has no replay path.

## Local staged commits

The [staged commit contract](docs/specs/0013-local-mvp.md#commit-staged-changes)
uses a private index copy to materialize a staged tree. The service reads its
objects through the same bounded, hash-verified comparison as candidate reviews.
An intent event fences the workspace before a compare-and-swap advances its
branch. The success receipt and restored running state commit together.

## Local GitHub publication

The [L1.5 publisher](docs/specs/0013-local-mvp.md#github-publication-boundary)
belongs to the local desktop service. The renderer receives a bounded review and a
status record. The generic API server enables no publisher by default. The
authenticated Git process uses a private bare repository prepared from the
reviewed history. Its environment, configuration and transport are separate
from worktree Git and agent execution.

The store stops competing workspace writers in the transaction that records
the push intent. After verifying the remote refs, the publisher records a
second intent for draft creation. Only a verified draft URL completes the
operation and restores the workspace. Reading its status requires neither the
worktree nor GitHub access. The [authenticated walkthrough](docs/specs/0013-local-mvp.md#authenticated-draft-publication) verifies that receipt after a service restart.
