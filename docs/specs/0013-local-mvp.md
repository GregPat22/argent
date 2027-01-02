# L1: local MVP with real agents in isolated worktrees

Recorded 7 November 2026, based on main `7ef28ac`.
The [L1 exit walkthrough](#exit-evidence-for-l1) covers local execution,
checks and a human-merged draft. The local MVP is available from source.
[Codex and model choice](#l16-codex-and-model-choice) precede signed distribution in the [work queue](../../ROADMAP.md#work-queue).
The dated slice criteria and validation notes below describe their recorded revisions.

## Product decision

The first release people can use for daily work runs real coding agents on the
developer's own computer. Each Argent workspace is a new Git branch checked out in
its own worktree of a local repository, so parallel workspaces use separate
working directories. Follow-up tasks reuse their workspace; this is not
filesystem isolation. The agent runs through its official command-line
interface with the developer's own sign-in. The developer reviews the diff and
the recorded checks, and opens a draft pull request when satisfied.

This moves real execution ahead of cloud workspaces. It is the shortest path to a
usable product, and it exercises the agent, transcript, cancellation, diff,
check and pull-request contracts that [M1](0002-cloud-mvp.md) reuses later. The
cloud lifecycle, custody and GitHub pilot work stays as implemented.

The [8 December decision](../DECISIONS.md#the-order-before-the-release-and-its-go-ahead--8-december-2026)
places Claude Code and Codex before the first public release, with checked
links (L2) afterwards. Each workspace chooses one official CLI and each run
can request a model from that agent under the developer's own sign-in.
Cursor and OpenCode remain later targets.

## User journey

Agent choice arrives with L1.6. The local composer already accepts a model and
effort request for each Claude Code turn.

1. Add a local repository by choosing its folder.
2. Create a workspace and choose its agent: Argent gives it a readable element
   name, creates branch `argent/<element>` (for example `argent/silver`) from
   the current commit and checks it out in a private worktree.
3. Choose a model (or keep the agent's default) and describe a task. The agent
   works in that worktree; its messages and tool
   calls stream into the session view. Follow-up messages continue the same
   conversation. Cancel stops the agent and its child processes.
4. Inspect the changed files and diff, run the repository's test command, and see
   the result recorded against the exact commit.
5. Open a draft pull request through the developer's own `gh` sign-in. Merging is
   always a separate human action. Archive the workspace when done.

## Agent and model choice

1. **The agent is chosen per workspace.** A workspace's conversation belongs to
   one agent and is resumed only by that agent. Running another agent on the same
   change means a new workspace from the same base.
2. **The model is chosen per run.** Argent passes the choice to the agent's own
   model option (for example Claude Code's and Codex's `--model`) as a separate
   argument, never through a shell. Omitting it keeps the agent's default.
3. **Model access belongs to the CLI.** The desktop picker in development
   uses local suggestions without manual entry. The service still accepts
   identifiers matching `^[A-Za-z0-9._:][A-Za-z0-9._:-]{0,63}$` for existing
   clients and retries. The agent and the developer's plan determine access.
   A refusal fails the run visibly. Argent never calls models itself, proxies
   them or switches to another agent, provider or paid API usage on failure.
4. **Recorded.** Each run's events record the requested agent and model and,
   separately, the model the agent reports having used.

<a name="claude-code-chat-controls-in-development"></a>

### Claude Code chat controls

The controls are included in the source build at `93a79af` (3 December 2026).

The welcome composer and each local workspace composer offer a model and
effort for the next turn. Default leaves the corresponding CLI argument
absent. The original composer supports aliases and a typed model identifier. Effort is
one of the levels accepted by Claude Code. The service validates and stores
the requested pair before dispatch. Retrying an uncertain submission keeps
the same choices. Requested values remain distinct from the model Claude
Code reports. Scripted workspaces do not offer model controls. The [Codex adapter and model picker](#l16-codex-and-model-choice) cover both agents.

On 3 December 2026, the native walkthrough at `2999673` selected Sonnet and
high effort from the composer and observed both on the saved local run. A
fake CLI recorded the separate model, effort and resume arguments on a
follow-up. Tests covered a changed request under the same retry key, an
invalid model or effort, and the original argument list when both are omitted.
These checks exercised the desktop and adapter with a fixture. Model access
under a particular subscription requires a signed-in run.

## Security model

Local execution is **not a sandbox**. The agent runs as the developer, with the
same file, network and credential access as running it in a terminal. A worktree
separates changes, not privileges. The desktop and documentation say this plainly
and never describe local mode as isolated execution.

What Argent guarantees in local mode:

1. **No shell.** Every process (Git, the agent, `gh`, configured actions) is
   started with an explicit executable and argument array, never a shell string.
   Task text reaches the agent on standard input, never as a command-line argument.
2. **Validated paths.** A repository path must be absolute, resolve to the top
   level of a non-bare Git repository and contain no NUL bytes. Worktrees are
   created only under Argent's private data directory, named by validated UUIDs.
   Argent never deletes a path it did not create and record.
3. **Argent's own Git commands do not run repository code.** They pass
   `core.hooksPath=/dev/null` and `core.fsmonitor=false`. Commands through
   Argent's Git wrapper also empty every configured filter command and set
   `enabled=false` for each hook named in the configuration the command
   reads, named or unnamed, which newer Git runs regardless of
   `core.hooksPath`; a configuration change between reading those names and
   starting Git is not covered. The GitHub publisher's Git commands pass only
   the first two settings: in the worktree they only locate the object
   store, and reading, packing and the push run from a private scratch
   repository with no configuration file of its own, the push with
   `--no-verify` to a URL, which updates no local ref. (The agent's own
   commands are the agent's and the developer's responsibility.)
4. **Minimal agent environment.** The agent receives an allowlisted set of
   variables (`PATH`, `HOME`, `USER`, `LOGNAME`, `SHELL`, `LANG`, `LC_*`, `TERM`,
   `TMPDIR`). Provider API-key and token variables are not passed, so a missing
   sign-in fails visibly instead of silently using billable API credits. Argent
   never reads, copies or stores the agent's sign-in.
5. **Conservative default permissions.** By default Claude Code may read and edit
   files in the worktree. Actions needing approval are denied automatically
   unless the developer grants [in-chat access](#claude-code-permission-requests-in-development)
   in the desktop integration in development. Full access (commands without
   approval) is an explicit per-run choice recorded in the run's events.
6. **Bounded runs.** Each run has a deadline and bounded log events; cancellation
   and deadlines terminate the agent's whole process group.
7. **Untrusted output.** Agent statements are logged as agent output. Completion
   evidence comes from Argent's own inspection of the worktree (commit, diff hash,
   changed files) and, from L1.4, from checks Argent runs itself.
8. **Unchanged boundaries.** The service stays on loopback with its private
   credential; the renderer stays sandboxed without Node access. A remote or
   managed control plane must still never execute repository code on its host.

## Slices and acceptance criteria

### L1.1 worktree workspaces and Claude Code adapter (engine)

1. `POST /workspaces` with `{"source":"local","path":"/absolute/repo"}` validates
   the repository, records the base commit, creates branch `argent/<8 hex>` (since
   [spec 0021](0021-local-workspace-lifecycle.md#identify-a-workspace),
   `argent/<element>`) and its
   worktree, and persists a `local-worktree` workspace. A failure removes any
   worktree it created. The existing GitHub-URL simulation workspace is unchanged.
2. Runs in a `local-worktree` workspace use the Claude Code adapter: `claude -p
--output-format stream-json --verbose` with the security rules above. The first
   run creates the conversation; later runs in the same workspace resume it.
3. Assistant text, tool calls and the final result are stored as bounded log
   events. A real run's events and views carry `simulation: false`.
4. Completion requires the agent to exit successfully and Argent's independent
   worktree inspection: `HEAD` commit, branch, changed-file count and a SHA-256 of
   the working-tree diff against the base. The evidence says it is a worktree
   record, not a test result.
5. Cancellation, deadline and lost-worker behavior keep the existing state
   machine: cancel kills the process group and records `cancelled`; a service
   shutdown or lost lease becomes `needs_attention` and is never replayed.
6. Tests use a fake `claude` executable and real temporary Git repositories; they
   call no model and need no sign-in.

<a name="desktop-cli-readiness-before-submission-in-development"></a>

#### Desktop CLI readiness before submission

Acceptance against main `97b2489`, 26 November 2026:

1. Submitting a new local task checks the configured Claude Code executable,
   the supported minimum version and the CLI's sign-in status before a run or
   event is created. The desktop shows a specific remedy for a missing
   executable, outdated version or signed-out CLI and keeps the task editable.
2. The service runs bounded `--version` and `auth status` probes outside the
   repository with the agent's allowlisted environment and no task input.
   Malformed or unavailable status refuses the submission with a diagnostic.
   Acceptance requires exit zero, a positive login flag and the CLI’s
   `claude.ai` authentication method. API credentials and unrecognised methods
   do not establish this sign-in. Account details and raw output are never
   stored or returned to the desktop.
   The [official CLI reference](https://code.claude.com/docs/en/cli-reference)
   documents the status command and its exit codes.
3. The existing request key still retrieves an accepted run after sign-out.
   Conflicting keys and occupied workspaces are refused. Concurrent submissions
   recheck ownership in the enqueue transaction after readiness is observed.
   Simulated runs need no CLI. The worker checks the version again at dispatch.
4. Offline fixtures exercise the desktop bridge and service using a temporary
   executable. The probe observes the CLI outside the repository at submission
   time. Settings the CLI loads in the worktree and later credential changes
   can affect dispatch.

On 26 November 2026, a native Electron walkthrough of development commit
`52a6c93` submitted one task through a fixture CLI. After the fixture reported
sign-out, the desktop showed the Terminal login command and kept the second
draft editable. The service still listed only the first run. Separate bridge
fixtures exercised missing and outdated executables, malformed status,
credential-helper authentication and idempotent delivery. These observations
use no model account.

#### L1.1 implementation and evidence

- `src/local-worktree.ts` validates repositories, creates and rolls back the
  branch/worktree with hook-free Git, and records Argent's worktree evidence.
- `src/claude-code.ts` launches the CLI as its own process group with an
  allowlisted environment, maps its event stream to typed log lines
  (`text`, `tool`, `tool_error`, `status`) and resumes the workspace conversation.
- The store adds `local_worktrees`, per-run `simulation` and `permission_mode`
  columns (additive migration for existing databases) and allows real runs up to
  two hours and 2,000 log events of
  [bounded length](#whole-agent-replies-in-development). The worker uses the real adapters only for
  `local-worktree` workspaces and fails such runs safely when they are not
  configured. Only the desktop service enables them; the standalone API and
  worker do not.
- `tests/local-worktree.test.ts` covers path validation, hook suppression,
  rollback, the CLI contract (argv, standard-input task, environment allowlist,
  resume, permission modes), failure without evidence, process-group
  cancellation, the disabled path, API gating and the migration, using a fake CLI
  and real temporary repositories.
- Real-CLI evidence: see the [development walkthrough](#development-walkthrough-evidence)
  and its integration limits. L1.3 provides the diff view and L1.4 adds
  approved checks. [L1.5](#local-archive-acceptance) adds archiving. A conversation whose CLI process died before
  announcing its session is not recovered automatically.

#### Failure-summary regression (in development)

Acceptance criteria, 10 November 2026, based on main `527babe`:

1. A usage-limit result with subtype `success`, `is_error: true` and exit code
   1 must remain `failed`, with no verification record. The summary must read
   "Claude Code failed (exit 1)." without repeating the CLI's internal subtype.
2. The provider explanation and earlier conversation remain bounded, untrusted
   transcript text. Provider markup must not become executable UI content or
   part of Argent's failure summary. When a failed run's last event is the
   CLI's own error, its text follows that summary under "Claude Code
   reported:", and is not repeated among the steps. A tool's error is never
   shown as the CLI's reason.
3. A nonzero exit, an error result, a non-success subtype or a missing result
   must still fail. A successful run still requires independent worktree evidence.
4. Reading history or ticking the worker must not retry a failed run. An explicit
   follow-up resumes the same initialized session and keeps the earlier turn;
   edits-only defaults and explicit full-access permissions remain unchanged.

Regression coverage uses fake CLI processes in `tests/local-worktree.test.ts`
and the compiled renderer in `tests/renderer-safety.test.ts`. These fixtures
exercise contradictory result fields, stderr fallback, hostile subtype/text,
retained history and explicit follow-up permissions. They call no model and do
not replace the [real-CLI walkthrough](#development-walkthrough-evidence)
or complete the roadmap's first gate on their own.

#### Whole agent replies (in development)

Against main `261a3c9` on 1 January 2027. Argent kept only the first 2,048
characters of anything an agent wrote. In a maintainer's real use one final
reply of 29 runs was cut in the middle of a sentence, and most final replies
were between 1,500 and 2,000 characters long.

1. A local agent's reply is recorded whole up to 65,536 characters. Tool
   requests, tool errors, status lines and simulated runs keep the limit of
   2,048, which cuts a longer line and never stops the run.
2. A longer reply is cut without splitting a character, and its event is
   marked. The chat then says below the reply, in Argent's own voice, that it
   was longer, how much was recorded and to ask the agent for the rest. An
   ellipsis the agent wrote itself shows no such note.
3. Replies recorded before this change stay as they are. Argent does not have
   the missing text and cannot tell a cut reply from one that ends that way.
4. A reply is untrusted text. One of the longest recorded size cannot exhaust
   the window's stack, memory or time: see the
   [rendering limits](0015-desktop-restyle.md#step-6-agent-replies-as-markdown).

Regression tests use fake agents and the compiled renderer. They call no model
and do not show a signed-in CLI writing a long reply.

### L1.2 desktop on real execution

Add-repository and create-workspace controls; the session view renders real
transcripts and follow-ups; a visible permission-mode choice; the local-execution
notice; real-agent labels replace simulation labels only for real workspaces.

#### Claude Code permission requests (in development)

Against main `ccbbb99` on 18 December 2026. A developer asking Claude Code
to start a local preview can grant Full access for the remaining message.

- Start in Edits only. In the desktop service, use the CLI's streaming
  permission protocol. Only a live Bash permission request from the matching
  session may open the prompt. Never interpret a reply, tool log or error as
  a request. Show the complete bounded command as literal text.
- Give the developer a choice in chat. Deny answers the request without
  changing mode. Approval grants Full access for the rest of the same
  message, including other commands. Do not retry the task or change the
  next message. Keep Codex, simulations and independent checks separate.
- Keep the original deadline, heartbeat, Stop and workspace exclusion active.
  Bind the decision to one live request and lease. Reject stale or duplicate
  decisions. Commit the permission change and its event together before
  communicating it. Retrying submission compares the originally selected
  mode. Reconnect can redisplay a live request but cannot replay a decision.
- Exercise approval, denial, withdrawal, cancellation, stale requests and
  follow-ups offline. A signed-in walkthrough remains separate.

Offline verification on 19 December 2026 against `ccbbb99` used Claude Code
2.1.348 with a local fixture supplying model responses. One grant covered
two successive commands. The resumed session requested permission again
and received a denial. The Electron walkthrough uses a fake CLI to check
both decisions and the reset. Neither test establishes signed-in behavior
or compatibility with every supported CLI version.

On 20 December 2026 at `d86d2d8`, a script drove the desktop bridge, local
service and worker with the signed-in Claude Code CLI 2.1.348, `haiku` and
low effort, in a disposable copy of Argent with no remote. Each message used
Edits only.

- Two `node -e` commands that write a file: one permission request appeared.
  Granting it confirmed Full access for the rest of the message, and the
  second command ran without another request. Both files were written.
- The next message asked for another such command. A new request appeared,
  showing the grant had not carried over. Denying it returned a permission
  error to Claude Code. The file was not created.
- Read-only `git rev-parse` and `git log`, and `mkdir` and `touch` in the
  worktree, ran without any request. This matches Claude Code's own
  [permission rules](https://code.claude.com/docs/en/permissions): a
  built-in set of read-only commands needs no approval, and `acceptEdits`,
  the mode Edits only uses, accepts common filesystem commands in the working
  directory. Edits only therefore does not mean that every command asks.

#### L1.2 implementation and evidence

- **The renderer never supplies a path.** The bridge method
  `createLocalWorkspace(fromWorkspaceId, agent)` opens a native folder dialog in the
  main process, or reuses the repository recorded for an existing local workspace
  to start a parallel one. The service then applies the L1.1 path validation.
- The workspace dialog offers "Choose a local repository" first; GitHub-URL
  workspaces stay as labelled simulations. Local workspaces show the repository
  name, branch and worktree path, a "Claude Code · not a sandbox" notice and a
  "Parallel workspace" action.
- The task dialog for a local workspace has the permission choice (edits only by
  default, or full access with a warning), a limit in minutes up to two hours,
  and becomes "Continue the conversation" once the workspace has a run. A pending
  submission keeps its permission mode when retried. (Since
  [spec 0015](0015-desktop-restyle.md) these choices are composer chips: edits
  only by default, full access reset after each send. The
  [picker in development](0015-desktop-restyle.md#message-permissions-in-development)
  makes the one-message choice explicit every time.)
- The activity view labels agent text, tool calls, tool errors and status lines;
  the verification view shows the worktree record as "NOT TESTED".
- Resolving an interrupted real run records `abandon_run` with
  `simulation: false` instead of the simulation labels in the initial
  implementation. The hardening contract below removes this unsafe resolution
  path: a note does not prove that the previous process has stopped.
- The desktop service now receives `USER`, `LOGNAME`, `SHELL`, `LANG`, `LC_ALL`,
  `LC_CTYPE`, `TERM`, `CLAUDE_CONFIG_DIR` and `ARGENT_CLAUDE_PATH` from the app, so
  the CLI can find its sign-in when Argent is opened from Finder. It also
  receives `XDG_CONFIG_HOME`, only to read the developer's Git identity. The
  agent still receives only the allowlist above.
- Evidence: `tests/desktop.test.ts` drives the bridge against a real detached
  service with a fake CLI (cancelled dialog, parallel workspace, refusal of
  renderer paths and simulation sources, a full-access run completing with a
  worktree record in the right worktree only). `npm run desktop:smoke` drives the
  same flow through the Electron interface.

### L1.3 changes panel

The workspace's changed files and unified diff against its base, bounded in size,
read through the service. The service slice is implemented in main `8715f58`,
11 November 2026. The desktop panel is implemented and independently exercised
at `37ea7804b1c024e6324b766951ab98329c7037b0`; see the
[implementation evidence](#l13-implementation-evidence).

#### Read-only changes service acceptance

Acceptance recorded 11 November 2026 against main `b216b38`:

1. `GET /workspaces/{id}/changes` requires the existing operator bearer token,
   rejects browser origins and is enabled only by the local service's configured
   worktree root. No query parameters, paths, revisions or Git options are
   accepted. Simulation workspaces and unowned, replaced or misplaced worktrees
   are refused. The recorded branch, base commit and repository identity determine
   the read.
2. The response is typed `workspace-changes`, with `simulation: false`,
   `tested: false` and `consistency: live`. Its files describe the current content
   against the recorded base, combining committed, staged, unstaged and untracked
   changes. Ignored untracked files are excluded. Reading never changes the
   index, worktree, runs or verification history.
3. Added, modified, deleted, exact-content renamed, binary, empty, executable-mode
   and symlink changes are represented. Renames require identical bytes and mode;
   an edited rename is an addition and a deletion. Text uses bounded whole-file
   replacement hunks, including missing-final-newline markers, rather than a
   minimal line edit algorithm. Binary or invalid-UTF-8 content has metadata and
   `binary: true`, with no text diff. Symlinks show their target bytes, never the
   target file's contents. All returned text remains untrusted display data.
4. Trusted Git enumerates tree and index paths and reads base blobs by object ID.
   Replacement refs are disabled, alongside hooks, fsmonitor and command-producing
   filters. Git never computes a working-tree diff or runs textconv/external diff.
   Current content is read with bounded file descriptors, rejecting observed
   parent symlinks, final-link swaps, hardlinks and special files. Submodules,
   unsafe paths and invalid-UTF-8 path names fail closed.
5. Each request permits at most 1,000 enumerated paths, 4 MiB per input file,
   32 MiB of inspected current/base content and 1 MiB of diff text. Metadata
   commands also have bounded capture. Content/file-count/diff overflow returns
   HTTP 413 with no partial success. This first slice reads all tracked and
   nonignored untracked files: an unchanged oversized file or a large repository
   can therefore prevent inspection. Large binary files within the input limit
   do not consume the text-diff allowance. Diff size is checked before constructing
   line bodies, including newline-heavy input.
6. A single ten-second deadline covers ownership checks, enumeration and content
   reads; expiry returns HTTP 408. Cancellation and HTTP disconnect abort the
   operation and await supervised Git cleanup. The service does not start an
   agent, test command or other repository code.

Regression coverage in `tests/workspace-changes.test.ts` uses real temporary Git
repositories and authenticated foreground HTTP servers. It exercises mixed Git
states, literal unusual filenames, replacement refs, hostile command settings,
symlink/hardlink/FIFO refusal, unsupported submodules, input/output limits,
cancellation, disconnect and the global deadline. These fixtures call no model
and supply no desktop or trusted-test evidence.

Limits and next steps: this is a live observation, not an immutable snapshot.
Per-file identity checks and repeated branch/listing checks detect some concurrent
changes, but cannot fence a host owner rewriting directories or configuration
between filesystem operations. There is no staged-versus-unstaged split, rename
similarity search, pagination or partial oversized-file view. The desktop
integration below connects the narrow bridge and changes panel. Native
acceptance is recorded below; trusted checks remain L1.4.

#### Desktop changes acceptance

Acceptance recorded 11 November 2026 against main `8715f58`:

1. A Changes button opens an accessible dialog for the selected workspace. Local
   workspaces show current changed files and a selected unified diff against the
   recorded base, including untracked, renamed, deleted, binary and mode changes.
   A demo explicitly says that no repository is checked out and no real diff is
   available. Empty, loading, request-error, oversized and missing-worktree states
   never show a partial successful result.
2. Only opening the dialog or pressing Refresh reads changes. Transcript polling,
   reconnecting and selecting a file never trigger a repository scan. Refresh
   clears old content while loading and preserves the selected filename if it
   still exists. Closing, changing workspace or observing a disconnect clears
   content and invalidates pending success and error responses; reconnect requires
   explicit refresh. A queued close event cannot invalidate a reopened dialog.
   _Amended for the desktop (in development):_ Changes is a panel docked
   beside the conversation instead of a dialog. While it is open it also reads
   when another workspace is selected, after reconnecting and once when an
   agent turn ends; polling, selecting a file and a closed panel still never
   read. See
   [spec 0015](0015-desktop-restyle.md#step-8-changes-docked-beside-the-conversation).
3. The sandboxed preload exposes only `workspaceChanges(workspaceId)`. The main
   process rejects extra arguments and non-UUID identifiers, performs an
   authenticated GET with a twenty-second timeout, and validates workspace
   identity, SHA-1/SHA-256 hash format, flags, file shapes and byte/count bounds.
   The renderer additionally checks the selected workspace's recorded base.
   No paths, Git options, revisions, credentials or command capabilities are
   accepted from the renderer.
4. Every path and diff is rendered through `textContent`. Filename labels are
   quoted, with escaped backslashes, newlines, tabs and invisible controls;
   control and bidi-format characters in diff content are displayed as escapes.
   Binary or invalid-UTF-8 files show metadata without a text preview. The file
   list, selected diff and close/refresh controls are keyboard accessible; Escape
   closes the modal and returns focus. Long paths and diffs scroll within the
   existing dark desktop layout.
5. The view labels all reads as live observations, not tested or immutable
   snapshots. Inspection never creates a run, launches an agent, modifies source
   content or replaces a verification record. It inherits the service's whole-file
   hunks, exact-only rename detection and complete-request overflow limits. The
   desktop displays those hunks as a bounded readable line diff
   ([spec 0015](0015-desktop-restyle.md#step-3-changes-viewer)); the service
   output is unchanged.

Focused regressions are in `tests/desktop-changes.test.ts` and
`tests/renderer-changes.test.ts`. Native smoke coverage uses the fake CLI and real
throwaway Git repositories, checks empty and mixed changes, manual refresh,
quoted hostile content, binary previews, keyboard close/focus and unchanged run
and artifact records. These fixtures call no model. Trusted checks remain L1.4;
this panel does not meet that gate.

#### L1.3 implementation evidence

Recorded 11 November 2026 against implementation commit
`37ea7804b1c024e6324b766951ab98329c7037b0`. An independent validation run passed
`npm run check`, including strict types, formatting and all 467 automated tests.
Service regressions cover path traversal, unsafe filesystem inputs and oversized
inspection/diff refusal; bridge and renderer regressions cover response validation,
stale selection, close/reopen, disconnect, literal untrusted text and explicit
refresh.

The native Electron smoke passed with a fake CLI and real temporary Git
repositories. It displayed empty and mixed changed-file lists, untracked text,
exact-content renames, deletion and binary metadata; selected diffs and manual
refresh showed the expected current bytes. Escape closed the dialog and returned
focus. Hostile markup remained literal text, and inspection left run and
verification records unchanged. Screenshot review confirmed the usable file list,
selected diff and existing dark desktop layout. This proves the inspection flow
with real Git, not a new model-backed run or trusted test execution.

Website typecheck and build passed at that revision; this evidence does not
claim a completed browser suite at that commit. Integration additionally requires
the complete website browser suite and the delivery regression gates. No new
real-account walkthrough, trusted checks, pull-request flow or cloud execution
is established by this evidence.

### L1.4 setup, run and test actions

The developer approves the commands in `argent.json` at the workspace base
and reviews the committed changes before consenting to a check. A change to
the base configuration requires fresh approval. Argent creates a detached
verification worktree at the reviewed commit, verifies it, then runs the
configured setup (if present) and test under bounded output and deadlines.

The check result is separate from the agent run record. Opening or refreshing
Checks reads whether the result still matches the workspace. The
[run action](#desktop-run-action-in-development) requires separate consent and
produces its own outcome. See the [manual walkthrough](#l14-manual-walkthrough).

Accepted on 16 November 2026: reading the commands at the base commit fixes
which commands run, not what they do, because scripts, tests and dependencies
come from the candidate commit. The
[judging-changes report](0018-judging-changes-report.md) lists recognised
changes to those inputs for the exact commit. Its [real-task trial](0018-judging-changes-report.md#real-task-trial)
completed work-queue item 4. It adds no requirement to this slice.

#### Desktop setup and test results (in development)

Acceptance recorded 16 November 2026 against main `9be85dc`. This connects the
existing complete-text consent flow to the first visible result; it does not
change the accepted security model, consent policy or milestone order.

1. **Explicit execution.** After configuration approval and exact-commit
   consent, Run checks submits only the consent ID and an idempotency key.
   Consent itself runs nothing. Only the authenticated local service enables
   enqueue, latest-result and cancellation routes; standalone mode refuses them.
   Paths, commands, revisions and actors cannot be supplied by the desktop.
   Repeated keys return history, including after changes or restart.
2. **Exclusive ownership.** Versioned executable details share the existing
   runs table and workspace exclusion with agents and dormant jobs. Enqueue,
   claim, completion and their events are transactional. A dedicated claim
   protocol permits executable completion; dormant jobs keep their prohibition.
   Migration preserves rows, references, indexes and triggers. Legacy claims
   without a protocol marker still fail. Worker loss leaves uncertainty and
   never replays or reclaims the check.
3. **Revalidation and checkout.** Under a live lease, recompute the complete
   review and compare every consent binding. Create the existing fresh detached
   verification checkout. Capture its file manifest before any command; before
   and after each command compare tracked bytes, index, HEAD, tree and manifest,
   and recheck the owned directory and common Git directory identities. A
   command cannot substitute a different tree under the original object name.
   Reassert the lease after inspection and immediately before dispatch.
4. **Bounded setup then test.** Run the approved base setup when present, then
   test in the same checkout, without a shell and with the existing allowlisted
   environment and process-group supervisor. Failed setup prevents test.
   One thirty-minute deadline bounds preparation, both commands and result
   acceptance. Cleanup has its own bounded deadline and may finish afterward;
   ownership remains held until cleanup settles.
   Cancellation confirms process quiescence before releasing ownership; unknown
   termination or cleanup leaves `needs_attention`. Only the live-owned checkout
   can be removed. A checkout left by a crash remains for manual inspection.
5. **Exact evidence.** Persist base/commit/tree, configuration and review
   identities, consent ID, ordered argv, exit or stopping outcome, timestamps,
   durations, stdout/stderr byte counts and SHA-256 digests. Raw output tails are
   deliberately not persisted or displayed. A pass requires setup (if present)
   and test to exit zero, unchanged committed files and confirmed cleanup. A
   preparation failure or cancellation produces no test evidence. Agent run
   records and portable history remain separate.
6. **Desktop result.** Checks opens the latest durable job/result, including
   queued, running, failed, cancelled and uncertain work. A result is shown as
   passed or failed and current only when a fresh hash-verified complete review
   matches; changed, dirty, busy or unreadable state is stale. A stale result
   says that Refresh only reads it again and how to get a new one. Freshness is
   point-in-time, recomputed on opening or Refresh, never a filesystem watcher.
   Close, workspace change and disconnect invalidate pending responses. Reconnect
   reads nothing until Refresh; only an explicit Run checks queues work.
   _Amended for the desktop (in development):_ the header's Checks button also
   reads the latest check when a workspace opens, after reconnecting and when
   an agent turn ends, and queued or running work is read again every few
   seconds, in the open dialog too, until it ends. Each reading is still
   point-in-time and nothing watches the files; only Run checks queues work. See
   [spec 0015](0015-desktop-restyle.md#step-7-check-status-at-a-glance).
7. **Validation.** Real temporary Git repositories and SQLite cover successful
   setup/test, failure, stale commits, mutation after consent, hostile Git
   metadata, idempotency, atomic rollback, cancellation, expired ownership,
   corruption, post-result tree forgery, migration and route restrictions. Renderer and bridge tests cover
   literal output, request bounds and stale replies. Native smoke runs harmless
   fixture commands and shows passed then stale evidence, with no model account.
   The full repository check and independent security review are required.

Limits: local execution is not a sandbox and cannot resist arbitrary host-owner
modification. Ignored dependencies are installed afresh; caching is absent.
Setup/test that changes tracked files or leaves nonignored files cannot produce
an exact-commit result. The first view exposes the latest check only; earlier
records remain durable. `run`, crash reconciliation, real-account walkthroughs,
PR creation and packaged/signed distribution remain outside this integration.

#### Desktop run action (in development)

Acceptance recorded 17 November 2026 against main `a32048b`. The deferred
`run` action uses a fresh exact-commit checkout and separate explicit consent.
It runs the approved setup first, when configured, then the approved run
command. It does not execute in the editable workspace or establish test evidence.

1. **Separate consent.** Select setup/test or setup/run before reviewing the
   complete committed text changes. Consent binds the selected action, exact
   commit, review, configuration approval, workspace and actor. Existing
   setup/test receipts retain their meaning and never authorize setup/run;
   setup/run receipts never authorize checks. A run-only configuration can be
   reviewed and consented to without a test command. A missing selected command
   refuses consent and execution. Configuration approval itself runs nothing.
2. **Explicit dispatch.** After matching setup/run consent, an explicit start
   queues the command. Requests contain identifiers and an idempotency key,
   never argv, paths, revisions, actor identities or executable overrides.
   Repeated keys return history; changed action or payload conflicts. Reads,
   reconnects, consent and approval never dispatch work. Standalone service mode
   refuses the local execution routes.
3. **Existing execution boundary.** Setup/run shares workspace exclusion with
   agents, checks and dormant jobs, with transactional ownership and audit
   events. It revalidates action-specific consent under a live lease, creates
   an owned detached checkout of that exact commit and checks the immutable
   manifest and repository/directory identities before and after each command.
   Failed setup prevents run. Dormant jobs remain non-executable. No old consent
   or result is upgraded into new authority.
4. **Bounded lifetime and cleanup.** The existing thirty-minute deadline covers
   preparation, setup, run and result acceptance. Commands use explicit argv,
   the allowlisted environment, closed stdin, bounded output and the process
   group supervisor. Explicit cancellation terminates owned processes. Cleanup
   must settle before ownership is released; unconfirmed termination or removal
   remains `needs_attention`, never retried automatically. Closing the dialog
   or desktop does not cancel the durable job. A long-running command can be
   cancelled or reach its deadline; this is not an interactive terminal or a
   persistent development-server facility.
5. **Distinct record.** A successful run command is labelled as a run-command
   outcome, never checks passed or verification. Persist its action-specific
   identity, exact commit/review/configuration/consent, ordered argv, stopping
   outcome, timing and stdout/stderr counts and hashes. No raw output or URLs
   discovered from output are retained or rendered. Preparation failure,
   cancellation or an expired overall
   deadline produces no successful result. Checks and run-command records are
   read separately, so starting run cannot hide the latest test result.
6. **Desktop behavior.** Display the selected purpose before consent and launch.
   Show the latest run-command status and record separately from checks, with
   explicit Refresh and cancellation. Freshness follows the same complete
   review comparison as checks and is a point-in-time observation. Late replies
   after purpose change, close, workspace change or disconnect cannot restore
   consent or affect another action. Run-only configuration remains usable.
7. **Evidence.** Real temporary Git, SQLite and harmless commands cover both
   consent directions, run-only configuration, idempotency across actions,
   setup/run ordering, setup failure, cancellation, ownership, stale results,
   rollback and corruption. Bridge and renderer tests cover literal display,
   bounds, distinct labels and stale replies. Native smoke must show a run
   result without a test pass and preserve separate check evidence. Require the
   full repository check and independent security review of the actual diff.

Local execution remains unsandboxed, with the developer's filesystem and
network privileges. This contract adds no port forwarding, browser launch,
raw-output retention, live editing, process recovery or release authority.
Real-repository walkthrough evidence and the complete L1.4 exit remain pending.

#### Desktop run-action validation

Development implementation `d43001d8bc3b68e8da9c589951bfe673cb0ff430`, with the
test-fixture correction at `1713336919df0a7756799636fb19d95b9a71f75a`, validated
17 November 2026 against main `a32048b`:

- The corrected implementation passed `npm run check` in a separate checkout
  with dependencies installed from the lockfile: strict types, formatting, build
  and all 658 tests, with no failures, cancellations or skips.
- Independent security review found no blocking issue in the complete diff.
  Action-specific consent policies, fingerprints, routes and result validation
  prevent setup/test and setup/run authority or results crossing. Existing
  setup/test bindings retain their serialized meaning. The same review approved
  the subsequent test-only correction.
- Focused store, worker, service, bridge and renderer checks cover both consent
  directions, run-only configuration, setup failure, run failure, cancellation,
  restart, stale results and distinct labels. The corrected candidate-desktop
  suite passed all eight tests, including cancellation and error redaction for
  both actions.
- Native Electron smoke passed on the implementation's freshly built outputs
  in a separate verification checkout. Harmless fixture commands show separate
  setup/run consent and a successful run record explicitly labelled as not test
  evidence, while preserving the previous check result. The captured consent
  and result screens were visually inspected. Renderer isolation, reconnect,
  window reopening and service survival checks also passed. No owned desktop
  or service process remained after teardown. The later correction changes only
  a test fixture, not the native code exercised here.
- A programmatic integration exercise at `1713336` used this repository's own
  committed `argent.json`, configuration approval and exact-commit consent.
  The actual check worker created a fresh checkout, ran `npm ci` and
  `npm run check`, and recorded both zero exits as passed/current evidence for
  that commit. A later untracked workspace file made the result stale. The
  owned verification checkout was removed and execution-process cleanup was
  confirmed. This uses the real repository and commands, without a real agent
  account; it is not a maintainer's desktop walkthrough.

The initial full candidate run passed 657 tests and cancelled one: an existing
HTTP disconnect fixture treated the last argument as the cancellation signal,
but that argument now carries the selected action. This caused its ten-second
wait to expire. Unchanged main passed its full 648-test check and a separate
focused execution of the original test. The correction reads the explicit signal
position, asserts its runtime type and following action, and tests both consent
purposes. It preserves the deadline and all behavioral assertions.

A programmatic check of this repository at `d43001d` also recorded a failed
result: approved `npm ci` exited zero and approved
`npm run check` exited one. Argent retained that failure for its exact commit
and removed the owned verification checkout. The validation harness expected a
pass and consequently failed too; it did not turn the command failure into a
successful result. Raw command output was not retained by Argent.

Limits: native commands are fixtures and no real agent account was used.
Programmatic repository checks are separate from a maintainer completing the
real desktop workflow. Packaged builds, website checks, signing, release,
process recovery and the full L1 exit are not established by this change.
Website source is unchanged. L1.4 remains in development.

#### L1.4 review corrections

Acceptance recorded 18 November 2026 against main `cd27e1d`, after a review of
the merged setup/test and run-action integrations with temporary repositories
and harmless commands. This changes no accepted state, transition, consent or
uncertainty policy, and adds no milestone scope.

1. **One unreadable check stays local.** A queued check whose stored record or
   consent fails validation is never claimed and is not rewritten: it stays
   queued, keeps its own workspace blocked and is still refused when read.
   Claims continue with other workspaces' checks, and the service's dispatch
   loop keeps running. Before this correction, one such row stopped the service
   on every start and interrupted executions in other workspaces.
2. **A confirmed stop is recorded, not resolved.** A service stop during a check
   or run command still ends in `needs_attention`, as the
   [state machine](../../ARCHITECTURE.md#persistence-and-execution) requires.
   When termination of each command's process group and removal of the owned
   checkout are both confirmed, the event also records
   `processGroups: "confirmed-stopped"` and
   `verificationCheckout: "none-remaining"`. Unconfirmed cleanup keeps
   `check_cleanup_unconfirmed` without those fields. This is evidence for the
   planned [process reconciliation](../../ROADMAP.md#work-queue) item, not a way
   to unblock the workspace.
3. **Settlement cannot stop the service.** If ownership expires between the
   worker's ownership check and its final write, the refused write is
   contained, and reconciliation records `needs_attention`.
4. **Accurate labels.** A cancellation first observed at result acceptance
   records `user_cancelled`. Enqueue refusals name the required consent
   (`setup/test` or `setup/run`), and a busy workspace is reported as active or
   uncertain work, not as a consent problem. A failed setup is headed "Checks
   failed · setup failed, test did not run" or "Run command did not start ·
   setup failed". Interrupted work says that commands may still be running
   after an unexpected stop and that the workspace stays blocked because
   recovery is planned, not available. The stop-service dialog says the same
   instead of promising a review that does not exist.

Limits, stated for both L1.4 contracts:

- Supervision covers each command's process group. A process that a command
  starts in a new session, such as a daemon, is outside that group: it can
  outlive cancellation and even a passed or successful result. The candidate
  notice says so.
- If the service itself is killed, its commands keep running with no deadline.
  After restart the job is `needs_attention`, and Argent never signals a PID
  from a previous instance. The owned checkout then remains registered as a
  detached linked worktree of the developer's repository, in the service's
  `verification` data folder and named by the job ID; `git worktree list` in
  the repository shows it. Remove it manually only after confirming that no
  command from it is still running, with `git worktree remove --force <path>`.
- Event types still combine action-specific names (`check.*`, `run-action.*`)
  with shared `command.*` settlement names. The existing audit format is kept.

Development validation, 18 November 2026, against main `cd27e1d`:
`npm run check` passed strict types, formatting, build and all 662 tests, with
no failures, cancellations or skips. Four new and two extended regressions
cover one unreadable queued check beside a healthy check in another workspace
under the real dispatch loop, the confirmed-stop evidence fields, a cancellation
observed at result acceptance, a lost-ownership settlement, the action-specific
refusal and the setup-failure and interrupted labels. All six fail on unchanged
main and pass with the correction. Separate reproductions with real temporary
repositories and harmless commands confirmed that an unrelated simulated agent
run now completes beside an unreadable check, and that duplicate requests still
create exactly one job. No real agent account, native smoke or packaged build
was used; L1.4 remains in development.

#### L1.4 desktop walkthrough evidence

Recorded 19 November 2026 against main `c3bd69d`, on macOS 27 with the
signed-in official Claude Code CLI 2.1.325. The development desktop app was
driven through its real interface: clicks, the composer, the
dialogs and the Refresh buttons. Playwright did the clicking, and an
automated agent drove it, not a person. Only the native folder picker was
answered programmatically. The data folder was isolated and the repository a
fresh local clone of `c3bd69d`, so it used this repository's own `argent.json`
(`npm ci`, then `npm run check`). Agent tasks used the `haiku` model alias at
low effort through a local CLI launch override. That is test configuration, not
a model picker. A second repository carried harmless setup, test and run
commands to exercise the run action. The later [manual walkthrough](#l14-manual-walkthrough) supplies the L1.4 exit evidence.

| Step                       | Observed result                                                                                                                                                                                                                                                                       |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Configuration and approval | The Commands dialog showed `setup` `npm ci` and `test` `npm run check` read at base `c3bd69d` within half a second, with no error text. Approving created no run.                                                                                                                     |
| Real agent commit          | In full access, Claude Code added one comment line to `scripts/demo.ts` and committed it as `4e52241`. The permission returned to Edits only after the message, and the worktree was clean.                                                                                           |
| Passed                     | After the complete committed review and consent, setup and test ran in a fresh checkout of `4e52241`: `npm ci` exit 0, `npm run check` exit 0 after about ten minutes. The desktop showed "Checks passed · matches this reading". The verification checkout was removed.              |
| Stale                      | An untracked file in the workspace turned the same result into "Checks passed · stale" on the next Refresh.                                                                                                                                                                           |
| Failed                     | Claude Code committed a deliberately unformatted Markdown line as `3ddc260`. Its own consent was required. `npm ci` exited 0 and `npm run check` exited 1. The desktop showed "Checks failed · matches this reading".                                                                 |
| Cancelled                  | A second check of `3ddc260` reused that commit's consent. It was cancelled while running and showed as cancelled within five seconds, with no result. No verification checkout, registered worktree or command process remained.                                                      |
| Separate run consent       | In the second repository, setup/test consent left the run command unauthorised, and run consent left the setup/test consent valid. Checks passed, and the run command then reported "Run command succeeded · not test evidence" while the Checks dialog still showed "Checks passed". |
| Cancelled run              | A second run was cancelled five seconds in. It was recorded as `user_cancelled` about one second later, with no success, no remaining checkout and no remaining process.                                                                                                              |

Defects:

1. **Ligatures in the literal review.** The bundled monospace font drew `=>`
   in a reviewed argument as an arrow, contrary to the character-for-character
   display the review promises. Corrected with this record: ligatures are off
   throughout the desktop, and the native smoke asserts this for the reviewed
   arguments and the complete candidate review. Before the correction, the
   new assertion failed.
2. **A service from an older build is reused.** In a separate manual run, the
   development app attached to a desktop service still running from an
   earlier build in the same data folder. The Commands dialog then showed
   "Route not found". Stopping that service and relaunching fixed it.
   Corrected by the [service build check](#service-build-check) below.

Observations for design review, not defects in the accepted contracts: the
Checks dialog does not refresh on its own and shows no current command or
elapsed time while a check runs, so it can say "Check queued" well after the
check has started. The agent run's record still shows "No checks yet" for a
commit whose checks passed. The agent is not told when a later message runs
with a different permission mode: after an earlier refusal in Edits only, the
model declined to retry the commit even in full access.

Limits: no packaged build, signing, website check or process recovery is
established here. The candidate commits are local to the walkthrough and are
not on `main`. Draft pull requests and archive remain L1.5.

#### L1.4 manual walkthrough

On 20 November 2026 a maintainer exercised the desktop built from main
`157e0e5`, using a fresh clone of Argent and its signed-in Claude Code
workflow. The repository's approved base configuration supplied `npm ci`
and `npm run check`. The following candidate commits were local to the
walkthrough.

| Action                    | Desktop observation                                                                                                                                                                         |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Review and run checks     | A one-comment change at `99797f3` received exact-commit consent. Setup and test both exited 0.                                                                                              |
| Edit after passing        | After an uncommitted edit, Refresh showed the same passing result as stale.                                                                                                                 |
| Check a new commit        | The deliberate TypeScript error at `060f0f3` required fresh consent. Setup exited 0 and the check exited 2. The result matched that commit.                                                 |
| Cancel a check            | A new attempt on `060f0f3` reused its recorded consent and ended as cancelled, without a test result.                                                                                       |
| Run with separate consent | In a second local repository, passing checks left the run command disabled until its own consent was recorded. Its success left the passing test result intact. A second run was cancelled. |

These observations satisfy work-queue item 3. They cover a local development
build. Packaging, crash recovery and draft pull requests have separate exit criteria.

Usability observations for design review: a one-line addition appeared inside
two full copies of the file. Check progress and freshness required manual
refreshes. The disabled **Consent recorded** control drew attention away from
**Run checks**, and stream digests took up space beside the outcome. Open design
questions include how to show the changed lines, keep the next action visible
and update status automatically while preserving review of the exact commit.

#### Service build check

Acceptance recorded 19 November 2026 against main `6e1b900`, correcting the
second walkthrough defect. The detached service outlives the window by design,
so a rebuilt or updated desktop can meet a service still running older code in
the same data folder. This changes no state, transition, consent or
uncertainty policy and adds no milestone scope.

1. **A build identity.** The service and the desktop each compute a SHA-256
   over every compiled module path and its bytes under the code they run,
   once per process. The service reports it on its authenticated health
   check. A plain compiler rebuild changes it, so no generated file can go
   stale against the code that loads. It identifies a build for
   compatibility; it is not an integrity proof.
2. **Another build is named, not used.** A service that answers the health
   challenge with its own instance identity but a different build, or none
   (every service from before this check), is reported to the desktop as
   another build. The desktop shows it as not connected: "A local service from
   a different Argent build is still running. Stop it, then reconnect." The
   bridge refuses every request to it except the stop request, so no route of
   the other build is used.
3. **Never replaced implicitly.** Starting or reconnecting does not launch a
   second service against another build's live service, which would only
   wait on its ownership lock, and does not stop it either: a stop interrupts
   its runs and checks, so it stays the developer's choice. The banner button
   and the service menu open the existing stop confirmation, and the stop
   keeps its documented semantics: interrupted work stays `needs_attention`.
   After the stop, Reconnect starts this build's service.
4. **Unchanged otherwise.** A service of the same build connects as before; a
   service that does not answer the challenge is treated as absent, as before.

Development validation, 19 November 2026, against main `6e1b900`:
`npm run check` passed strict types, formatting, build and all 669 tests. New
tests cover the build identity (paths and bytes of compiled modules only), a
live service reporting a different build or none (reported as another build,
`ensureService` refuses it without launching), and the bridge reporting
`otherBuild`, refusing a request before it reaches the service, allowing
only the stop, and connecting once the build matches. An existing startup test
that stacked two `fetch` mocks, which leaked the first one into later tests in
the same file, now replaces the mock instead. A native check launched this
build's development desktop against a live service started from main
`6e1b900`'s build in an isolated data folder. That service reported no build.
The window showed "Service offline" and the other-build banner with a "Stop
it…" button, and the older service kept running with its record untouched.
After the stop confirmation it exited; Reconnect then started a new service
that reported this build, and the banner cleared. Playwright drove the window.
No real agent, packaged build or service crash was used.

#### Desktop setup and test validation

Development implementation `7cebe40058eec21275b073c3e983d022fef308c0`, validated
16 November 2026 against main `9be85dc`:

- `npm run check` passed strict types, formatting, build and all 648 tests,
  with no failures, cancellations or skips. Final typechecking and formatting
  also passed. Relative documentation links and anchors resolve.
- Real temporary Git repositories, SQLite and configured Node processes prove
  setup/test ordering, durable passed/failed results, clean-commit freshness,
  stale changes, cancellation after process start, expired ownership, rollback,
  corruption, migration preservation and concurrent request deduplication.
  Nested-tree forgery is rejected both during setup and when checking freshness.
  The freshness regression directly demonstrates that the older observation
  helper accepts the forged nested tree before the complete review rejects it.
- Bridge and renderer cases pass for identifier-only requests, private-field
  omission, literal commands, uncertain retries, explicit reads, cancellation
  and late responses after close or disconnect.
- Native Electron smoke passed with harmless setup/test commands and a fake
  agent CLI. It displays a passed result, then stale evidence after a later
  commit; screenshots were visually inspected. Existing keyboard, renderer
  isolation, reconnect and service-survival checks also pass. The final
  duplicate-receipt fallback has focused and full-suite coverage.
- Independent security review found no remaining blocking issue after the
  immutable manifest, pre-dispatch ownership and hash-verified freshness
  corrections. No accepted security or product decision changes.

Earlier checks exposed and corrected a concurrent identical-request race: a
reservation made during another request's Git inspection must return its
historical receipt even if that inspection subsequently fails or has no match.
New fixture errors also required correction: missing DOM event support and an
assumed workspace selection, intentional foreign-key corruption attempted with
constraints enabled, and native polling that refreshed before reading a result.
A root-tree forgery was already rejected by Git; the regression instead targets
the nested-tree case the older observation accepts. No production assertion was
removed or weakened. Unchanged main passed its original native smoke and all ten
dormant ownership cases; the new check integration has no equivalent there. The
initial incomplete full run was superseded by the passing full run above.

Limits: no real-account walkthrough, packaged build, website checks or public
release was performed. Website source is unchanged. Commands in the native
walkthrough are fixtures, not this repository's own setup/test configuration.
The `run` action, full L1 evidence and process reconciliation remain open;
L1.4 is not marked complete.

#### Internal command-configuration reader acceptance

Acceptance recorded 11 November 2026 against main `763d078`; the internal reader
is implemented at `914323d962b031f4e44e9c0047c626c5800e6643`. This groundwork does
not execute commands, store approvals or test evidence, or expose an API or
desktop control. L1.4 remains incomplete and in development.

1. The reader accepts a stored workspace identifier and the service's worktree
   root. It derives the repository, owned worktree, branch and exact base commit
   from the store, validates their canonical paths and common Git directory,
   and rechecks filesystem identity before returning. Callers cannot select a
   file or revision. Trusted Git reads only root `argent.json` at the stored
   base, never the current worktree, index or `HEAD`. Missing configuration means
   not configured; a directory, symlink, gitlink, malformed object or oversized
   blob fails closed. No repository or execution state is mutated.
2. The version-1 shape is, for example,
   `{"version":1,"commands":{"test":{"argv":["npm","test"]}}}`. Only `version`
   and `commands` are accepted at the root, with one or more optional `setup`,
   `run` and `test` actions. Each action has only `argv`, a nonempty array of
   strings. Unknown keys, unsupported versions,
   shell strings, an empty executable, NUL, invalid UTF-8 and unpaired Unicode
   surrogates are rejected. Environment, working-directory and runtime overrides
   are not accepted. Parsed commands and returned metadata are immutable.
3. Limits are 64 KiB of configuration bytes, 64 arguments per action and 4 KiB
   per argument. Blob size is bounded before content is read. One ten-second
   deadline and cancellation signal cover validation and every Git read;
   cancellation awaits supervised Git cleanup. Errors never disclose file
   contents or raw process output.
4. The descriptor records the source base SHA, fixed path, blob ID and SHA-256 of
   the exact bytes. Its approval-candidate identity hashes a versioned structured
   encoding of the canonical repository common-directory path, device and inode,
   content digest and interpretation-policy version. The same bytes in sibling
   workspaces or at a newer base have the same candidate identity. Changed bytes,
   repository identity or interpretation policy require a different identity.
   This is not an approval grant, and local mode is not tamper-resistant against
   the host owner.
5. Real temporary Git fixtures cover base-versus-current content, identity
   stability and changes, strict schema/byte bounds, unsafe blob modes,
   replacement refs, hostile hooks/filters, cancellation and the shared deadline.
   Reads leave store records, events, index and working files unchanged and never
   execute a configured action. These fixtures call no model.

Later execution must compare command-defining and test changes against the trusted
base and surface them for human review, as required by the
[verification architecture](../../ARCHITECTURE.md#evidence-and-external-actions).
Freezing an `npm test` argument array alone does not prevent candidate code from
changing what that command tests. Approval persistence is covered by the
[internal durable approval contract](#internal-durable-command-approval-acceptance)
below. Process execution, exact-commit results and stale-result UI remain
separate work.

#### Internal reader implementation evidence

Recorded 11 November 2026 for implementation commit
`914323d962b031f4e44e9c0047c626c5800e6643`. `npm run check` passed strict types,
formatting, build and all 484 automated tests. The fifteen reader regressions in
`tests/local-command-config.test.ts` cover the acceptance criteria above with
real temporary Git repositories, including linked source worktrees, ordinary
common-directory replacement and cancellation of an active supervised Git read.
The cancellation fixture publishes its PID by atomic rename before requesting
cancellation. Scoped diff, public-content and documentation link checks passed.

An earlier full-suite check passed 483 of 484 tests and failed the existing
slow-Git verification test: it observed `running` where `completed` was expected.
Two independent focused comparisons on unchanged main `763d078` passed that test.
A later independent full check at `00de4a7` also passed 483 of 484 tests, failing
the unchanged ordinary CLI-completion case with the same unexpected state.
A full unchanged-main check passed all 469 baseline tests. A controlled 250 ms
scheduler stall after claim reproduced the ordinary failure in an instrumented
build of main, retaining
the token with expired ownership and `lease_lost`. This demonstrates the shared
200 ms test lease's sensitivity and the safe refusal to settle expired ownership;
it does not establish the precise cause of either uninstrumented failure.
The [test-only fixture correction](0014-ci-test-determinism.md#local-worktree-process-fixture-lease-correction)
uses the production lease for ordinary process cases and explicitly controlled
heartbeat timing for the real-Git responsiveness case. With the same main runtime
and controlled stall, ordinary completion passed using the corrected fixture.
Production execution and reader code remain unchanged.

This evidence establishes the internal reader and its refusal boundaries only.
It establishes no real-account agent run, command execution, persisted approval,
trusted test result, desktop control or completed L1.4 exit. The approval candidate
remains a descriptor rather than a grant, and local host-owner tampering remains
outside the protection claimed. The durable approval implementation below adds
persistence separately. Reviewed command/test changes, bounded execution and
exact-commit evidence with stale-result handling are still required.

#### Internal durable command-approval acceptance

Implemented at `268ed61759d50285d5a89d3319542caff6027ac4`, based on main
`37e20b3dd43361151e76172b16cc37f0eef60e1e`.
This implements internal storage within the accepted L1.4 contract. It does not
expose approval controls, create a command job or execute configured code. The
complete L1.4 exit remains open.

1. The internal approval operation accepts a stored workspace ID, expected
   candidate identity and idempotency key. The service supplies its worktree root
   and authenticated operator identity; neither comes from untrusted request
   content. The operation freshly invokes the existing base-commit reader. It
   never accepts caller-provided command arrays or configuration descriptors as
   authority. Missing configuration or an unexpected candidate rejects without
   recording approval. No public API or desktop bridge is added.
2. One immutable approval snapshot per operator and candidate retains the parsed
   commands, source base/blob/content hashes, policy, originating workspace and
   approval timestamp. The candidate binds the canonical common Git directory's
   path, device and inode as well as exact configuration bytes and interpretation
   policy. A sibling workspace or later base with identical bytes can reuse the
   same operator's approval. Another repository, changed bytes (including
   whitespace), changed policy or another operator cannot reuse it.
3. Approval, an attributed ordered event and the request receipt commit in one
   `BEGIN IMMEDIATE` transaction on the existing SQLite connection. A new request
   that reuses an approval records its own attributed reuse event and receipt;
   it does not replace the original snapshot or timestamp. The transaction
   rechecks duplicates and the stored workspace binding after the asynchronous
   Git read. Concurrent writers serialize; any failed write rolls back the entire
   request. Schema initialization is additive and rejects unsupported versions.
4. The idempotency fingerprint binds workspace, operator and expected candidate.
   An identical completed request returns its original historical receipt,
   including after restart or loss of the workspace files, without reading Git
   or adding an event. Changed request content with the same key conflicts.
   A receipt is explicitly historical: it is never a current authorization,
   command request or portable execution grant.
5. Reusable-approval lookup always freshly reads the service-owned candidate and
   compares its identity, current policy, source content/blob hashes and parsed
   command snapshot with the stored approval. Missing approval returns no match;
   unsafe reads and malformed or inconsistent stored snapshots fail closed.
   Every snapshot read, including historical receipt reads, verifies its stored
   checksum. This detects accidental corruption; the host owner can replace it.
   Returned records are deeply immutable. This is only a point-in-time match.
   Future execution must independently revalidate under its own ownership rules;
   no database transaction makes the filesystem immutable. Local host-owner
   tampering remains outside the protection claimed.
6. Approval has no effect on workspace execution state, runs, leases or worker
   dispatch. Portable history retains its existing version and field allowlist:
   local worktree exports remain unsupported, approval records are excluded from
   unrelated simulation exports, and restore creates only read-only history
   tables. An imported bundle cannot install approvals or execution authority.
7. Automated fixtures cover fresh-source binding, expected-digest rejection,
   repository/operator separation, sibling and newer-base reuse, invalid inputs,
   cancellation, snapshot corruption, rollback at event and receipt insertion,
   migration, independent-process contention, duplicate/conflicting requests,
   restart and portable-history exclusion. Configured marker commands remain
   unexecuted, and the normal worker has no job to claim.

Validation recorded on 11 November 2026 for implementation
`268ed61759d50285d5a89d3319542caff6027ac4`: all thirteen focused approval tests
passed, as did `npm run check` with strict types, formatting, build and all 499
automated tests. Diff review found no remaining blockers. Independent final
checkout verification and hosted integration checks remain required.
These fixtures use local temporary Git repositories and no actual agent account.
Command execution,
review of candidate changes to command-defining files and tests, exact-commit
results, stale-result display and the complete L1.4 exit remain separate work.
Configuration approval alone does not approve later changes to a test script.

#### Configuration approval service acceptance (in development)

Acceptance recorded 12 November 2026 against main `1d3c949`. This integration
step exposes the existing configuration reader and approval store through the
local service. It does not complete L1.4 or enable execution, candidate-change
consent, desktop controls or verified results.

1. `GET /workspaces/:id/command-configuration` reads the stored base configuration
   and looks up its approval from that same fresh observation. It returns the
   workspace ID, descriptor (commands, source hashes and candidate identity),
   approval ID/time when matched, and `executionAllowed: false`. Missing
   configuration returns null configuration and approval; malformed or unsafe
   source and corrupt stored approval fail closed. Current worktree bytes never
   supply configuration authority. GET does not record approval.
2. `POST /workspaces/:id/command-approvals` accepts exactly
   `{"expectedCandidateIdentity":"<sha256>"}` and requires `Idempotency-Key`.
   It invokes the existing fresh-source approval transaction. No request can
   select the operator, repository, root, revision, command array or descriptor.
   Changed expected identities reject without mutation. Its projected receipt
   includes the original approval descriptor, originating workspace, approval
   ID/time, requesting workspace and audit event. It is labelled
   `historical: true` and `executionAllowed: false`; it is never candidate consent
   or a job.
3. Both routes require the existing bearer authentication, reject browser origins
   and query parameters, and require explicit service configuration with a
   worktree root and stable operator. The desktop service supplies the fixed
   `local-desktop` actor within its private single-user store. Token/instance
   rotation does not change that actor. This is not multi-user authentication or
   resistance to an agent with the host owner's filesystem privileges. The
   standalone API does not enable these routes. Responses omit the internal
   operator identity, use `no-store`, and never return raw unexpected exceptions.
4. A duplicate POST returns the original historical receipt after restart or
   source loss without rereading Git or adding events. A fresh GET or new POST
   still revalidates source. Reused keys with different content conflict. The
   original approval workspace and the requesting sibling workspace remain
   distinguishable. Inspection, approval and retry never create runs, enqueue
   commands or invoke a configured command.
5. The existing 16 KiB body limit and ten-second source-read deadline apply.
   Disconnect signals cancel in-flight source inspection; the approval store
   checks cancellation before committing. A receipt committed before a lost
   response remains retrievable with the same key. Authentication and exact
   request-shape validation precede source reads or writes.
6. Real temporary repositories and loopback HTTP tests cover base versus current
   bytes, missing/malformed configuration, auth/origin/enablement gates, caller
   authority rejection, request bounds, stale digest, sibling reuse, operator
   separation, service restart/token rotation, lost source, corrupt snapshots,
   disconnect propagation and error redaction. Marker commands stay unexecuted
   and the agent queue remains empty. Existing approval-store regressions retain
   transaction, repository separation and concurrency coverage.

Desktop configuration review and approval controls are covered by the next
acceptance section. Candidate-change consent follows the
[complete-text policy](#internal-candidate-consent-acceptance-in-development):
undisplayed changes cannot be approved by identity alone. Candidate consent,
command execution and exact-commit test results remain separate integrations.

#### Configuration approval service validation

Development validation recorded on 12 November 2026 for implementation
`9b6ddef2dc2e15915177e117bfb6dac12006e46a`, based on main `1d3c949`.
`npm run check` passed strict type checking, formatting, compilation and all
589 automated tests, including ten HTTP cases and the existing approval-store
regressions. Focused HTTP/storage tests also passed before the final cancellation
case was added. An initial typecheck rejected a test helper outside the configured
ES2023 library; ordinary promises corrected it without changing the compiler target.

Independent diff and security review found no blocking issue against the local
execution model. Added documentation links and anchors resolve. The fixtures
establish authenticated configuration approval, historical replay and cancellation
propagation with real temporary Git repositories and loopback HTTP. They do not
establish human review, desktop usability, configured command execution or a
verified commit. No real agent account or native desktop walkthrough was used.
L1.4 remains incomplete; desktop configuration approval controls are the next
integration step.

#### Desktop configuration approval acceptance (in development)

Acceptance recorded 14 November 2026 against main `8540e07`. This integration
step connects the desktop app to the
[configuration approval service](#configuration-approval-service-acceptance-in-development).
It runs no command and records no test result. Candidate-change consent,
execution, exact-commit results and stale-result display remain open, so L1.4
is not complete.

1. A Commands button opens an accessible dialog for the selected workspace. For
   a local workspace it shows the configuration read from root `argent.json` at
   the recorded base commit: the abbreviated base commit and content digest,
   then each configured action in the planned order (`setup`, `test`, `run`)
   with every argument. A demo says that no repository is checked out. A base
   without `argent.json` says so, shows an example file and offers nothing to
   approve. Loading, request-error, mismatched and disconnected states never
   show a partial or approvable configuration.
2. Every argument is rendered through `textContent` as a quoted JSON string in
   which each character outside printable ASCII is written as an escape. Empty
   arguments, surrounding spaces, control and bidi-format characters, invisible
   characters and look-alike letters are therefore visible in review. Nothing
   is shortened: the reader's 64 KiB configuration limit bounds the display,
   and the list scrolls inside the dialog.
3. Only opening the dialog, pressing Refresh or a completed approval request
   reads the configuration. Transcript polling and reconnecting never read the
   repository. Refresh clears the old content while loading. Closing, changing
   workspace or observing a disconnect clears the content and invalidates
   pending readings, receipts and errors; reconnect requires an explicit
   refresh.
4. The Approve control is enabled only while an unapproved configuration is
   displayed, the service is connected and no request is pending. It sends the
   workspace, the candidate identity of exactly the displayed configuration and
   a request key. The service reads the base again and refuses a different
   identity. The window keeps one request key per workspace and identity, so
   repeating an approval whose outcome was not confirmed returns the same
   receipt. A definite rejection says that nothing was approved; any other
   failure says that the outcome could not be confirmed. Both clear the
   displayed configuration and require an explicit refresh.
5. A receipt is never displayed as the current state. After a successful
   request the dialog reads the configuration again and shows the approval and
   its time from that fresh reading. An approved configuration cannot be
   approved again from the dialog.
6. The sandboxed preload exposes only `commandConfiguration(workspaceId)` and
   `approveCommandConfiguration(workspaceId, expectedCandidateIdentity, key)`.
   The main process rejects other argument counts, non-UUID workspace
   identifiers and request keys, and anything but a lowercase SHA-256 identity
   before contacting the service. It sends only the expected identity and the
   key, with a twenty-second timeout. No command, path, revision, descriptor or
   operator is accepted from the renderer. Responses are rebuilt from validated
   fields: exact key sets, the reader's own schema and limits, hash formats,
   `executionAllowed: false`, `historical: true` on receipts, and a receipt
   identity equal to the one requested. The renderer additionally checks the
   selected workspace and its recorded base.
7. The dialog says that Argent does not run these commands yet, that approving
   records a review for this repository and these exact bytes, and that the
   `run` action has no control. Review, approval and retry create no run,
   command job or verification record, and start no agent or configured
   command.

Limits: the approval request originates in the sandboxed renderer, like the
per-run full-access choice, with no native confirmation. It is attributed to
the service's fixed `local-desktop` actor. As in the service contract, this is
neither multi-user authentication nor resistance to a process with the host
owner's filesystem privileges. Approving a configuration does not approve
later changes to the scripts those commands run.

Regressions are in `tests/desktop-commands.test.ts` and
`tests/renderer-commands.test.ts`. The first validates bridge arguments and
response shapes, then drives the bridge against the real loopback service,
store and temporary Git repositories: base versus worktree bytes, stale
identity, retry with the same key, sibling reuse, missing and malformed
configuration, an empty agent queue and unexecuted marker commands. The second
runs the compiled renderer against a fake document. `npm run desktop:smoke`
reviews and approves a configuration through the Electron interface with a
fake CLI. These fixtures call no model.

#### Desktop configuration approval validation

Development validation recorded on 14 November 2026 for implementation
`bfeb63aea629932f95221671d8eb397ac0ad16a8`, based on main `8540e07`. `npm run check` passed strict type checking,
formatting, compilation and all 599 automated tests, with no failures,
cancellations or skips. The ten new cases are five bridge and five renderer
regressions. Two bridge cases use the real loopback service, store and
temporary Git repositories; the others use fixed responses or a fake document.

Five deliberate faults in the compiled renderer each failed a renderer case and
were then removed: unescaped arguments, a skipped workspace check, a receipt
shown as the current state, a new request key on every attempt and content
kept after a rejected approval.

`npm run desktop:smoke` passed through the Electron interface on macOS with a
fake CLI and a real throwaway repository. It showed the demo notice, the
`setup` and `test` arguments of the base configuration as literal text
including hostile markup, recorded an approval, read it back as approved,
closed with Escape and returned focus. The run list was unchanged by review and
approval. Screenshots of the review and approved states were inspected.

Not established: a real agent account, a maintainer's own review of a real
repository's configuration, the packaged application, or any command
execution. The website was not changed or rebuilt, because trusted checks stay
labelled as planned there. No independent security review was performed beyond
inspection of the final diff against the [security model](#security-model):
the change starts no process, builds no path and runs no Git command of its
own. L1.4 remains incomplete; candidate-change consent is the next piece.

#### Dormant command-job ownership acceptance

Acceptance recorded 11 November 2026 against main `51c3aa1`. Internal ownership
is implemented at `f70dbf3240daa14e4a8240ba5aaf16694015e3dc`.
It adds no command runner, public enqueue
operation, desktop control, command completion or test evidence. L1.4 remains
incomplete.

1. Command jobs share the existing `runs` table, active-work uniqueness,
   idempotency keys, fencing tokens, deadlines and uncertainty exclusion with
   agent runs. An additive kind defaults old rows to agent work. A command job
   requires a running local workspace, no lifecycle enrollment and no active or
   uncertain job of either kind. Its immutable detail and queue event commit
   with the run in one transaction.
2. Internal enqueue freshly looks up the approving operator's service-owned
   configuration and binds the expected approval and candidate identity, action,
   source base/blob/content/policy, command snapshot and bounded runtime. It
   accepts no argv or caller descriptor. Identical request keys read the existing
   job without source access or another event; changed requests and cross-kind
   reuse conflict. Snapshots are checked and deeply frozen on reads and claims.
3. The payload is explicitly versioned as dormant, ownership-only and forbidden
   to execute. It is not a reviewed candidate or complete execution plan, and a
   future runner must never silently dispatch it. The normal worker claims only
   agents and additionally checks the kind before choosing any adapter. Internal
   command claims acquire ownership only; malformed detail cannot become an
   agent task, an agent log, command completion or verification evidence.
4. SQLite requires an explicit command-claim protocol version in the same update
   as the running state and fence. Legacy claim SQL, including a statement
   prepared before migration, omits that version and must fail atomically before
   dispatch. Existing agent claims continue working. Older workers may stop with
   an error; transparent downgrade or old-client interpretation is not promised.
5. Queued cancellation prevents claims; claimed cancellation, heartbeat expiry
   and restart retain the existing acknowledgment and uncertainty rules. Late
   writes fail at exact expiry. Uncertain command work blocks agent and command
   jobs and cannot be resolved by a simulation note. No uncertain work is replayed.
   Claims persist the bounded runtime deadline; with no command runner, this
   slice performs no runtime abort or configured-command deadline enforcement.
   Reconciliation handles lease expiry, preserving the existing store/worker
   responsibility split.
6. Existing run lists, cursors, direct run/event/artifact reads and mutations do
   not expose or mutate internal command jobs as agent conversations. Existing
   agent wire shapes remain unchanged. Portable export refuses command rows and
   retains its existing local-history refusal; imports cannot install jobs or
   approvals.
7. Regressions cover fresh approval/source binding, immutable snapshots,
   duplicate/conflicting requests, migration, legacy SQL refusal, transactional
   rollback, independent-process contention, exact-expiry fencing, cancellation,
   worker dispatch refusal and public/history compatibility. Fixtures execute no
   configured command and use no real agent account.

Validation recorded on 11 November 2026 for implementation
`f70dbf3240daa14e4a8240ba5aaf16694015e3dc`: all ten focused integration cases
passed, including independent-process enqueue and claim contention, prepared
legacy SQL across migration, rollback, exact-expiry refusal, cancellation and
public/history guards. `npm run check` passed strict types, formatting, build
and all 510 automated tests. Public-content and documentation-link checks passed.

A separate probe loaded the prior Store and Worker code from the tree merged as
`51c3aa1` alongside the new store. It opened the older Store before migration:
an ordinary agent claim still succeeded, but the older worker's command claim
failed at SQLite before workspace preparation or adapter invocation. The command
remained queued without a lease or extra event; the new internal command claim
then acquired ownership, and the configured marker remained unexecuted. This
checks the claim boundary, not a packaged-app downgrade or older-client support.
Independent final review, clean-checkout verification and hosted integration
checks remain required.

Execution still requires a separate reviewed candidate and command plan, clean
verification checkout, bounded process supervision and exact-commit evidence.
Ownership and configuration approval alone establish none of those facts.

#### Internal exact-commit candidate observation acceptance

Implemented at `b7c426b26e4ab126a292aee8d7e58b49ac9c7235`, with validation recorded
on 11 November 2026.
This read-only groundwork binds an operator's approved base configuration to an
exact observed commit. It does not collect human review, produce a complete
review diff or execution plan, persist consent, enqueue work or run commands.

1. The service supplies its worktree root, stored workspace ID and trusted
   operator identity. The inspector freshly looks up that operator's approved
   configuration and derives HEAD, tree and base identities itself. It accepts
   no caller path, revision, argv or purported review. The immutable versioned
   observation binds workspace, operator, approval, configuration identity and
   policy, base, HEAD and tree. It explicitly says review is not collected,
   execution is forbidden, ignored content is excluded and no tests were run.
2. Require the complete raw index to equal the pinned HEAD tree, including modes
   and stage zero. Read every tracked file's actual bytes with the existing
   bounded, no-follow changes reader and compare its Git blob identity and mode
   with HEAD. Executable mode follows the owner execute bit, as Git does. Reject
   staged, unstaged, index-only, missing and nonignored
   untracked files, unresolved entries and submodules. Do not trust Git's stat
   cache, assume-unchanged/skip-worktree flags, filters or normalization to prove
   byte equality. A file Git considers clean after conversion may be refused.
3. Recheck HEAD, index, nonignored untracked listing, stored workspace binding,
   directory identity and fresh approval binding. After the complete traversal
   and those Git reads, recheck every observed file's identity and metadata so
   an early-read file changed later in the operation cannot silently pass.
   These are point-in-time checks, not an atomic filesystem snapshot or protection
   against arbitrary host-owner tampering.
4. Bound the check by time, not by what a screen can show: 50,000 files, 2 GiB
   of file bytes in total, 32 MiB per Git listing and one two-minute deadline
   over the complete operation, as set out under
   [clean-commit scale](#clean-commit-scale-acceptance). Reject unsafe
   types/paths and fail the whole operation on overflow, observed change or
   cancellation. Binary bytes can be compared for identity but are not thereby
   human-reviewed. Existing changes display and API shapes, and their own
   limits, stay unchanged.
5. Trusted Git keeps optional index refresh disabled. An empty
   `GIT_ALLOW_PROTOCOL` allowlist denies transports despite per-protocol repository
   configuration; `GIT_NO_LAZY_FETCH=1` adds a guard on Git versions that support
   it. Missing promisor objects fail closed without transport/helper execution.
   This requires no minimum Git version increase. Local marker-only helper
   fixtures exercise the older-Git transport refusal without contacting a server.
6. Observation has no idempotency receipt or durable approval state. Restart
   performs a new read; an old object cannot authorize execution or prove current
   cleanliness. Ignored dependencies, caches and build outputs remain excluded:
   future verification still needs a fresh owned checkout. Complete pinned
   base-to-candidate review, including changed command/test machinery and a
   truthful treatment of binary content, remains separate work.
7. Tests cover stable and changed commit identities, actor/configuration binding,
   raw index and file changes, hidden dirtiness flags, final file mutation,
   binary/symlink behavior, unsupported files/submodules, bounds, abort/deadline
   and no store/index/job mutation. Existing changes and approval tests must pass,
   followed by the complete repository check and security review. No configured
   marker is executed and no dormant command job becomes runnable.

The same owner-execute interpretation applies to live changes and the untracked
worktree manifest. Group-only execute permission must neither masquerade as Git
mode `100755` nor hide removal of owner execute. Existing historical records are
not rewritten; the records remain untested.

#### Internal candidate observation evidence

Implementation `b7c426b26e4ab126a292aee8d7e58b49ac9c7235`, validated on 11 November
2026: the focused Git/candidate/changes suite passed 45 tests, the local-worktree
suite passed 36 tests, and `npm run check` passed type checking, formatting,
build and all 531 repository tests without failures, cancellations or skips.
The actual source/tests diff received a separate security review. Local owned
fixtures exercised the transport denial on Git 2.42.0 and 2.54.0; guarded reads
of missing promisor objects did not launch the marker helper or mutate Git
files in the older-Git probe.

The executable-mode regression first reproduced Git treating group-only execute
as `100644` and removal of owner execute as a change from `100755`. Candidate
inspection, live changes and untracked manifests now use the same interpretation.
The fixtures also cover concealed dirtiness, final file mutation, approval and
workspace binding, raw binary/symlink identity, bounds and cancellation. No
configured command marker is executed, and observations create no receipt or
job. Existing historical evidence is not rewritten.

This is automated fixture evidence for read-only inspection. It does not complete
L1.4 or establish human consent, fresh-checkout isolation, command execution or
trusted test evidence. The next work remains complete pinned candidate review,
explicit consent, fresh-checkout execution and exact-commit result handling.

#### Internal pinned candidate review acceptance

Acceptance recorded 11 November 2026 against main `ab41d4e`; implemented at
`042a169f7267adf1b4d2806ba802de04b81d3b83`. This read-only
groundwork produces what a person would have to read before consenting to run
the approved base commands against one exact commit. It collects no consent,
persists nothing, enqueues no work and runs no command. L1.4 remains incomplete.

1. The service supplies its worktree root, a stored workspace ID and the trusted
   operator identity. The review first requires a fresh
   [exact-commit observation](#internal-exact-commit-candidate-observation-acceptance):
   the operator's matching configuration approval and a worktree whose index
   and Git-visible bytes equal one commit. It accepts no caller path, revision,
   argv, diff or purported observation. A dirty, unapproved, simulated or
   unknown workspace has no review.
2. The change set compares the recorded base commit with the observed commit,
   tree to tree. Trusted Git reads only objects named by those two commits:
   never the worktree, the index, replacement refs, filters, textconv or an
   external diff. The object source is pinned to the stored repository's common
   Git directory, independently of the worktree's `.git` file. Every commit,
   traversed tree and changed blob is hashed against its Git object ID; changed
   blobs also match their declared sizes. The common-directory binding is
   checked again after the reads. A missing object, a gitlink, an unsafe
   path, an invalid-UTF-8 path name or a malformed listing fails the whole
   review.
3. Each changed file records its status, both modes, both blob IDs and both
   sizes. Added, modified, deleted, exact-content renamed, mode-only and
   symlink changes are represented with the same bounded whole-file text hunks
   as the changes panel. Binary or invalid-UTF-8 content has identity and size
   only, and the review says so: it is counted as binary and never described
   as displayed or reviewed. All paths and text remain untrusted display data.
4. Commands always come from the approved base configuration. The review
   reports whether the candidate's own `argent.json` is unchanged, changed or
   removed relative to the base, and marks that file in the change set. It
   states that Argent cannot identify which changed files a command will
   execute: the complete change set is the review, and no heuristic narrows it.
5. The versioned review identity hashes the observation identity (workspace,
   operator, approval, configuration, base, commit and tree), the configuration
   state and every changed path with its status, modes, blob IDs and binary
   flag. Another commit with the same tree, another operator and any content
   change produce another identity. The immutable result explicitly has no
   consent, forbids execution and is untested.
6. The changes limits apply to what a person must read: 1,000 changed paths,
   4 MiB per changed blob, 32 MiB of inspected blobs and 1 MiB of diff text;
   binary content does not consume the diff allowance. Unchanged paths cost
   only verified tree traversal, bounded to 50,000 files, 50,000 trees and
   32 MiB of commit/tree bytes per revision. Changed blobs alone are read. Overflow fails the complete review with a limit error and no
   partial result, so a candidate that cannot be reviewed in full cannot later
   be consented to. One four-minute deadline covers the observation and every
   object read; cancellation awaits supervised Git cleanup. Errors never
   disclose file contents or raw process output.
7. The review has no idempotency receipt and no durable state. Its content is
   pinned to immutable objects; the cleanliness of the worktree is only the
   observation's point-in-time statement. Restart performs a new read, and an
   old review cannot authorize execution. Ignored content stays excluded, and
   host-owner tampering with the object database remains outside the
   protection claimed.
8. Real temporary Git fixtures cover every change kind, identity stability and
   change, candidate configuration changes, refusal without a clean approved
   commit, replacement refs and hostile command settings, literal unusual
   names, a missing and a forged object, each bound, cancellation and the
   deadline. Reviews leave store records, the index and working files
   unchanged; no configured marker runs and no dormant job becomes runnable.
   The existing changes inspection keeps its behavior and tests.

Explicit consent bound to a review identity, a fresh owned checkout, bounded
command execution and exact-commit results remain separate work. A reviewed
change set is not evidence that a command passed.

#### Internal pinned review evidence

Recorded 11 November 2026 for implementation commit
`042a169f7267adf1b4d2806ba802de04b81d3b83`, on macOS with Git 2.42.0. `npm run check`
passed strict types, formatting, build and all 554 automated tests without
failures, cancellations or skips; unchanged main `ab41d4e` passed its 541 tests
in the same environment. The thirteen focused cases in
`tests/local-command-review.test.ts` use real temporary Git repositories and
cover the acceptance criteria above. The existing changes, candidate and
approval suites pass unchanged against the shared comparison helper.

Each check was also disabled in turn in a built copy: blob size and object-ID
verification, the per-blob, total and path-count limits, the observation
binding in the identity, the configuration state and the final abort check.
Every omission made a focused case fail. That probe found the first
total-bytes fixture passing through the diff-text limit instead; the fixture
now uses NUL-filled content so that only the input allowance applies.

The forged-object case replaces a base blob's loose object with different
bytes of the same length. Git 2.42.0 served those bytes under the original ID
without error; the review refused them through its own object-ID check and
produced a result again once the object was restored. The live changes panel
does not verify base blobs this way: its diff remains unverified, untrusted
display data, as its contract states.

The diff was checked by its author against the
[security model](#security-model): explicit argument arrays, object IDs taken
only from validated listings, no caller-supplied path or revision, no worktree
or index read after the observation and no process other than trusted Git.
Blob content is the only thing the review hashes itself: a forged commit or
tree object that Git serves could still misstate the change set, which stays
within the originally stated host-owner tampering limit. The subsequent
[security correction](#review-and-checkout-security-correction) replaces that
assumption: an agent-writable Git-directory redirect can supply forged subtrees.
Independent hosted integration checks remain required.

Limits: every trusted Git read starts two processes, and a review reads up to
two blobs per changed file, so a change set of several hundred files can reach
the deadline before the size limits. The observation it depends on reads every
tracked file and refuses a commit with more than 1,000 of them, which excludes
larger repositories from trusted checks until that bound is revisited.
These fixtures establish bounded read-only review. They establish no consent,
fresh checkout, command execution or test result, and L1.4 remains incomplete.

#### Internal candidate consent acceptance (in development)

Acceptance recorded 14 November 2026 against main `afc57be`. The first consent
policy requires every changed file to have a complete text display. Binary and
invalid-UTF-8 changes, including deletion, rename and mode-only changes, cannot
be consented to. Existing review limits still refuse the whole request; there
is no identity-only exception or partial-review override. Unchanged binary files
are not part of the change set and do not block consent.

1. The internal consent store accepts the stored workspace ID, a trusted actor,
   the identity of the review displayed to that actor and an idempotency key.
   The service supplies the worktree root. It accepts no caller diff, path,
   revision, argv, approval snapshot or execution override. It recomputes the
   pinned review and requires the exact identity, complete text changes and an
   approved `test` command. Consent covers only approved setup followed by test;
   it never covers the deferred `run` action.
2. A compact immutable binding records the versioned consent policy, workspace,
   actor, configuration approval and identity, review policy and identity,
   observation identity, base, exact commit and tree. No raw file or diff text
   is persisted. One receipt and its audit event are committed in the same
   immediate transaction. A checksum and strict decoding protect stored reads
   against accidental corruption, not the host owner.
3. The idempotency fingerprint includes policy, workspace, actor and expected
   review. A repeated key returns validated history even after files change or
   disappear; a changed payload conflicts. Concurrent identical requests
   produce one receipt and event. A different key records another explicit
   acknowledgement after a fresh review.
4. New consent requires a running local workspace with no active or uncertain
   agent or command job, checked again inside the write transaction. Approval
   and stored workspace bindings are rechecked before insertion. Abort, stale
   identity, dirty worktree, missing approval, binary changes, review overflow
   and audit insertion failure leave no consent or event.
5. A separate lookup binds actor and workspace and repeats the whole review.
   A different commit, even with the same tree, does not match. Dirty or
   unreviewable state fails closed. A receipt is always historical; even a fresh
   match explicitly forbids execution. This is a point-in-time observation, not
   a lease or proof that a person read the displayed text. Future dispatch must
   revalidate under exclusive ownership and use a fresh verification checkout.
6. Real temporary Git and SQLite tests cover text and binary changes, review
   bounds, stale identities, actor/workspace isolation, no-test configuration,
   restart, concurrent processes, rollback, corruption, cancellation and active
   or uncertain work. No configured marker runs, no job is queued and no agent
   or test result is created. Existing review and approval behavior is retained.

This is internal storage groundwork in development. Service routes, desktop
candidate review and consent controls, command execution, exact-commit results
and stale-result display remain separate integration steps. It does not finish
L1.4 or establish a real-account walkthrough.

#### Internal candidate consent validation

Validation recorded on 14 November 2026 for development implementation
`2920f296b2d7774688fec837abf16904942dc17e`, based on main `afc57be`.
`npm run check` passed strict types, formatting, compilation and all 619 tests,
with no failures, cancellations or skips. The focused consent suite passed
20 cases using temporary Git repositories, SQLite and two competing fixture
processes. The unchanged-main configuration-approval suite passed all 13 cases.
Documentation links and anchors resolve.

The initial focused run failed one new fixture assertion: Node's IPC callback
also supplied a handle argument, while the assertion expected only the payload.
The fixture now checks the payload and bounds message and exit waits. That new
test has no counterpart on unchanged main; the existing approval-process tests
provide the baseline comparison. No production assertion was removed or weakened.

Independent review checked trusted actor/root inputs, recomputed review
identities, binary and overflow refusal, transactional events, historical
retry semantics and the absence of execution authority. The resulting race
and process-teardown test improvements are included in the passing suite. No
blocking finding remains.

Not established: service or desktop candidate consent, a real account or human
review walkthrough, configured command execution, exact-commit test evidence
or stale-result UI. No website source changed and no local website or native
smoke run was performed for this step; hosted delivery checks remain required.
The next integration step is exposing candidate review and consent through the
service and desktop, while execution remains forbidden. L1.4 remains incomplete.

#### Desktop candidate review and consent acceptance (in development)

Acceptance recorded 15 November 2026 against main `4d12fe2`. This is the first
reachable integration of the remaining L1.4 result flow. It records consent;
execution and passed, failed or stale results remain the next integration.

1. The authenticated local service exposes `GET /workspaces/:id/candidate-review`
   and `POST /workspaces/:id/candidate-consents`. Both require the configured
   local worktree root and stable service-owned actor; standalone mode stays
   disabled. Requests cannot choose paths, revisions, argv or actors. POST
   accepts only the displayed review identity and an idempotency header. Browser
   origins, extra fields and query parameters are refused.
2. GET requires an idle running local workspace and reads one complete pinned
   review with the approved base configuration. It returns only display data,
   omitting internal actor and observation bindings. Consent is shown only when
   a validated stored receipt matches this fresh review. POST uses the existing
   atomic consent transaction and returns historical metadata, never a current
   grant. Reading, consenting and retrying enqueue and execute nothing.
3. The Commands dialog leads to a separate candidate-review dialog after
   configuration approval. It shows exact base and candidate commits, the base
   commands, configuration-change status, and every changed path, mode, blob
   identity, byte size and whole-file text diff. All content is literal text;
   controls, non-ASCII characters and backslashes use visible escapes without
   truncation. Binary entries are labelled undisplayed and block consent.
   Missing `test`, dirty, oversized, busy and uncertain candidates cannot be
   consented to. Empty change sets remain reviewable.
4. The only new bridge methods are `candidateReview(workspaceId)` and
   `consentCandidate(workspaceId, expectedReviewIdentity, key)`. Exact argument
   counts, UUIDs and digests are checked before HTTP. Responses are rebuilt
   from bounded validated fields, cross-checking workspace, base, summary,
   file metadata and historical/no-execution flags. The request timeout covers
   the four-minute review deadline plus ten seconds for supervised cleanup.
5. The renderer reads on open, Refresh and successful consent only. It clears
   old content on loading or failure, and invalidates pending responses and
   errors on close, workspace change or disconnect. Reconnect waits for Refresh.
   Consent requires a complete eligible displayed review and no pending request.
   A request key is retained per workspace and review for uncertain retries.
   A receipt triggers a fresh read and is never shown as current consent.
6. Automated real-Git/service and bridge tests cover binding, request rejection,
   stale identity, dirty/binary/busy candidates, no-test configuration, retries,
   corrupt responses and unchanged queues. Renderer tests exercise full literal
   display and response races. Native smoke covers review, consent and keyboard
   closure with a local fixture and no model account. The complete repository
   check and independent security review remain required before completion.

The local security model and accepted consent policy are unchanged. A complete
text display does not prove a person read it; matching consent is point-in-time
and cannot fence later filesystem writes. No executable job, runner wiring,
verification result or new prevention control is introduced.

#### Desktop candidate review and consent validation

Development implementation `6dd49682db347e7d419fa39c463e96e3151c0997`, validated
15 November 2026 against main `4d12fe2`:

- `npm run check` passed types, formatting, build and all 631 tests. The final
  response-validation corrections were then checked with strict types,
  formatting and 22 focused service, bridge and renderer tests, all passing.
- Real temporary Git repositories and SQLite exercised exact-commit identity,
  complete text changes, reused configuration at later bases, historical retry,
  restart reads, stale identity, dirty/binary/oversized candidates, missing test
  configuration, active and uncertain work, request restrictions, disconnect
  cancellation, corrupt receipts and unchanged execution queues. Configured
  marker commands remained unexecuted.
- Native Electron smoke passed with a fake CLI. The dialog displayed escaped
  markup/control characters as text, recorded consent, refreshed its match,
  removed that match after a later fixture commit, closed with Escape and
  restored focus. Captured review and consent states were visually inspected.
  Existing renderer isolation, reconnect and service survival checks also passed.
- Independent security review found a desktop bounds mismatch for mode-only
  changes and exact renames: the same blob was counted twice. The correction
  mirrors the service's one-read accounting, with a regression for five large
  mode-only changes. Final bridge tests also reject newline-suffixed UUIDs and
  non-string configuration-state values before accepting display data.

The full repository and native runs preceded those final response-validator
corrections; the focused run covers the corrected validators. No test failed;
initial test-source type errors were corrected before the focused runs. This
establishes the review-and-consent flow, not command execution, a real-agent
walkthrough, a packaged build or a test result about a candidate. L1.4 stays
incomplete. The next integration connects exclusive executable ownership,
setup/test in the verified checkout, exact-commit evidence and stale display.

#### Internal bounded command runner acceptance

Acceptance recorded 12 November 2026 against main `ab41d4e` with the pinned
candidate review above; implemented at
`e4260cc61b42983f5092006af737cc36fbf56263`. This is the process primitive a later trusted check
needs under every design: one argument array, started under the
[security model](#security-model)'s process rules, with bounded output and one
deadline. Nothing calls it. No configuration, approval, review, job, worker,
route or desktop control reaches it, dormant command jobs stay forbidden to
execute, and Argent still launches no repository command. L1.4 remains
incomplete.

1. The runner accepts an argument array, a working directory, a runtime bound
   and an optional cancellation signal. The array has the configuration
   reader's bounds: 1 to 64 strings of at most 4 KiB, without NUL or unpaired
   surrogates, and a nonblank first element. The directory must be an existing
   directory given by its real absolute path. The runtime is an integer from
   one second to two hours. Invalid input is refused before anything starts.
2. No shell string is built or passed. A bare executable name of letters,
   digits, dot, underscore and hyphen is searched on the same path as the agent
   CLI; an absolute path is used as given; a relative path containing a slash
   must resolve, after links, to an executable regular file inside the working
   directory. Remaining arguments are passed unchanged as separate arguments.
   Starting the file is the operating system's: an interpreter line applies,
   and a file without one is run by the system shell, as `execvp` does.
3. The process receives the agent's allowlisted environment (`PATH`, `HOME`,
   `USER`, `LOGNAME`, `SHELL`, `LANG`, `LC_*`, `TERM`, `TMPDIR`) and nothing
   else: no provider API key, host token, service credential, agent
   configuration location or runtime option variable. Standard input is closed.
   The command runs as the developer. This is not a sandbox.
4. Standard output and standard error are each counted and hashed with SHA-256
   over every byte; only the last 256 KiB of each is retained, with a
   truncation flag. Both streams together are limited to 64 MiB: reaching the
   limit stops the command and is reported as such. Output is untrusted bytes.
5. The deadline, the output limit and cancellation terminate the command's
   whole process group and wait for confirmed quiescence, with the existing
   supervisor. A deadline or output limit returns a result with that outcome
   and no exit status. Cancellation returns no result. Unconfirmed termination
   raises the existing uncertainty error and is never described as an outcome.
   The runner waits for both output streams to close, so a command whose
   leftover child keeps them open ends at the deadline.
6. The immutable result records the argument array, the resolved executable,
   the directory, the outcome (exited, signaled, timed out or output limit),
   the exit status or signal when the process ended on its own, start time,
   duration and both stream records. It is labelled untested and as no
   recorded evidence: an exit status of zero says only that this process
   exited with zero. An executable that is missing, not executable, outside
   the directory or refused by the system fails without a result.
7. Fixtures start only the test runtime and small scripts written by the test
   in temporary directories; no repository command or configured action runs.
   They cover literal shell metacharacters, exit and signal outcomes, closed
   input, the environment allowlist, each executable form and its refusals,
   invalid input, output accounting and truncation, the output limit, and
   deadline and cancellation with a child process in the same group.

A fresh owned checkout, explicit consent bound to a review identity, wiring to
command jobs and exact-commit results remain separate work, with their own
security review. Until then this runner establishes nothing about a commit.

#### Internal bounded runner evidence

Recorded 12 November 2026 for implementation commit
`e4260cc61b42983f5092006af737cc36fbf56263`, on macOS with Node 22.19.0.
`npm run check` passed strict types, formatting, build and all 562 automated
tests without failures, cancellations or skips. The eight focused cases in
`tests/local-command-runner.test.ts` passed in three consecutive runs. They
start real child processes and no repository command.

Removing the environment allowlist, the inside-the-directory check, the
cancellation refusal or the output limit in a built copy each made a focused
case fail. The deadline and cancellation cases start a child that starts
another process, and confirm that both are gone afterwards.

One expectation was wrong and is corrected in the contract: an executable file
without an interpreter line is not refused by the system. It is run by the
system shell, as `execvp` does. Argent builds no shell string, but a later
check that runs a repository script inherits this.

The diff was checked by its author against the
[security model](#security-model). It has no caller, so it adds no path by
which Argent runs repository code. Independent security review is required
before anything is connected to it. Limits: bare names with other characters
are not found; a command that leaves a child holding its output open is
reported as timed out; the tail is bytes, not decoded or redacted text. No
commit, checkout, consent or test result is established, and L1.4 remains
incomplete.

#### Internal verification checkout acceptance

Acceptance recorded 12 November 2026 against main `ab41d4e` with the pinned
review and bounded runner above; implemented at
`217ad9d1bb50be7e0f54d7eaeaf374daa5268d56`. This creates and removes the fresh checkout a
trusted check will run in. It runs no configured command and nothing calls it:
no job, worker, route or desktop control. L1.4 remains incomplete.

1. The service supplies its worktree folder, a separate verification folder,
   a UUID naming the checkout, a stored workspace ID and the commit and tree it
   expects. The repository and branch come from the store. No caller path,
   branch or revision name is accepted. A simulated, unknown or inconsistently
   recorded workspace is refused.
2. The commit must resolve to itself, carry the named tree and be reachable
   from the workspace's own `argent/` branch. Any other commit in the
   repository, including one amended away from that branch, is refused before
   anything is created.
3. The verification folder must be apart from the repository and the
   workspace worktrees: none may equal or contain another. Its parent must
   already exist. The checkout folder, named by the UUID, is created
   exclusively with owner-only permissions; a name that already exists is
   refused and left untouched.
4. Trusted Git adds a detached linked worktree at the commit from the stored
   repository, with hooks, fsmonitor, filter commands and transports disabled.
   Registration uses `--no-checkout`; a separate population command runs
   inside the linked worktree after re-reading its conditional filter settings.
   No branch is created or moved. The workspace worktree, its index, its
   ignored files and the store are unchanged.
5. Before a checkout is returned, Argent requires the same folder it created,
   the expected top level and common Git directory, a detached HEAD at the
   commit, and an index and Git-visible bytes and modes equal to the commit,
   using the same check as the exact-commit observation. No other file may be
   present, ignored or not. The reads are repeated at the end. A mismatch,
   such as line-ending conversion requested by the commit's own attributes or
   a submodule entry, refuses the checkout. The observation's limits apply
   (50,000 files, 2 GiB in total) under one five-minute deadline, which also
   bounds Git's own population of the folder.
6. On refusal, cancellation or deadline, what was created is removed through
   Git's removal of that one worktree, or by removing the folder while it is
   still empty. Argent performs no recursive deletion of its own and never
   prunes other worktrees. If removal cannot be completed the remainder is
   left in place and the cleanup failure is reported, including on cancellation.
   A moved or missing owned folder is not reported as successfully removed.
   Unconfirmed process termination stops all cleanup.
7. Removal accepts only a checkout object created by the live service
   process. The folder must still be the same real directory, by path, device
   and inode. Whatever a command left in it is discarded, without following
   links out of the folder. A description of a checkout, or a folder that
   replaced it, removes nothing and is reported. Nothing is removed from a
   stored path or after a restart.
8. The immutable result names the folder, workspace, commit, tree and file
   count, and says that its contents matched at one point in time, that it is
   not isolation and that nothing was tested. A command run there acts as the
   developer and shares the repository's Git directory.
9. Real temporary Git fixtures cover the exact contents and modes, ignored
   and uncommitted workspace content staying behind, hostile hooks and filter
   settings, every refusal above, mismatching checkouts, removal of a dirtied
   checkout with links pointing outside, unowned and replaced folders,
   cancellation and the deadline. The existing observation tests pass
   unchanged against the shared check.

Consent bound to a review identity, wiring to command jobs, running `setup`
and `test` here and exact-commit results remain separate work, with an
independent security review before anything is connected.

#### Internal verification checkout evidence

Recorded 12 November 2026 for implementation commit
`217ad9d1bb50be7e0f54d7eaeaf374daa5268d56`, on macOS with Git 2.42.0.
`npm run check` passed strict types, formatting, build and all 572 automated
tests without failures, cancellations or skips. The ten focused cases in
`tests/local-verification-checkout.test.ts` use real temporary Git
repositories and run no configured command. The observation, review and
changes suites pass unchanged against the shared clean-commit check.

Removing each of these in a built copy made a focused case fail: the branch
reachability check, the tree binding, the separation of folders, the folder
identity check on removal, cleanup after a failed creation and exclusive
creation of the checkout folder. The tree binding is checked before creation
and again after it; removing only the first is not observable, because the
second refuses the checkout.

Two defects were found and corrected before this record. The verification
folder was created before its location was checked, which left an empty folder
inside a repository that should have been refused; the location is now decided
first and the folder's parent must exist. The first hostile-settings fixture
ran the hostile filter through its own untrusted Git calls; hostile settings
are now present only while Argent's code runs.

The diff was checked by its author against the
[security model](#security-model). Independent security review is required
before a command is run in a checkout. Limits: a checkout left by a crash or a
restart is not removed, because ownership is held only by the live process; a
command run in the checkout can change the shared repository's refs and
configuration; a file stored through a filter such as Git LFS stays a pointer;
a commit whose attributes convert line endings, and any commit above the
observation's size limits, cannot be checked out for a trusted check. No
command, consent or test result is established, and L1.4 remains incomplete.

#### Clean-commit scale acceptance

The exact-commit observation first reused the changes panel's limits, which
exist because a person reads that panel. Proving that a folder equals a commit
has no reader: the 1,000-file limit excluded ordinary repositories from
trusted checks without protecting anything. The bound is revised below independently of the display limits.

1. The clean-commit check, shared by the observation and the verification
   checkout, computes each file's Git blob identity while reading it in 64 KiB
   pieces and holds no file content. Memory therefore does not grow with file
   size or total size. Every earlier check is kept: observed parent links,
   final links not followed, regular files only, no hard links, the same file
   before and after the read, and the final recheck of every file. A file
   that grows while it is read is refused.
2. Its bounds protect time: 50,000 tracked files, 2 GiB of file bytes in
   total, 32 MiB for each Git listing and one two-minute deadline. There is no
   separate per-file limit. Exceeding a bound is a limit error with no partial
   result; a listing that does not fit is a refusal, never a shortened tree.
3. The changes panel is unchanged. It still holds whole files, because it
   displays them, within 1,000 paths, 4 MiB per file, 32 MiB in total and ten
   seconds.
4. The pinned review counts changed paths, not tracked files, against its
   1,000-path limit. A tree of up to 50,000 files with a reviewable change set
   is reviewable. The per-blob, total and diff limits on changed content are
   unchanged, under one four-minute deadline.
5. The verification checkout has one five-minute deadline for creation and
   one for removal, each also given to Git's own population or removal of the
   folder.
6. The submodule listings of the worktree ownership check use the same 32 MiB
   bound, so they do not refuse a tree the observation accepts.
7. Real temporary Git fixtures cover a commit above every changes limit, file
   sizes around the read piece size, each bound refusing without partial
   success, a large tree with a small change set and a change set that is too
   large. The existing observation, review, checkout and changes suites pass.

A changed blob above 4 MiB, or more than 1 MiB of diff text, makes the whole
candidate unreviewable and so untestable. The
[full-display consent policy](#internal-candidate-consent-acceptance-in-development)
retains this refusal; identity-only acceptance is not supported.

#### Clean-commit scale evidence

Recorded 12 November 2026 for implementation commit
`2ed334f687b7887e3d86931be4a8e67bf6eae862`, on macOS (Apple M1) with Git 2.42.0
and Node.js 22.19.0. `npm run check` passed strict types, formatting, build
and all 572 automated tests without failures, cancellations or skips. Two
earlier cases that asserted the 1,000-file refusal were replaced by cases for
the new contract; the changes panel's suite is unchanged.

Measured once on that machine, outside the test suite, with other work
running: a commit of 50,000 files totalling 1,995 MiB, one of them 1,800 MiB,
took 21 to 22 seconds to check and 3 to 5 seconds to recheck in two runs,
with the process at 77 to 104 MiB of resident memory. A commit of 50,001
files was refused. The two-minute deadline is about four times the measured
time at the bounds; a slower disk reaches the deadline and is refused, never
passed.

Changing each of these in a built copy made a focused case fail: the
cumulative total, the comparison of the computed blob identity, the file
count, the tree listing bound, the remaining-bytes limit on a single file,
the review's restriction to changed paths and the review's changed-path
limit. Three removals are not observable by outcome, because another check
refuses the same input: the index listing bound (a clean index listing is
never longer than the tree listing), the refusal of growth during a read
(the size comparison after the read refuses it) and the review's tree file
bound (the observation or the changed-path limit refuses first).

The diff was checked by its author against the
[security model](#security-model). Limits: Git's own time to populate or
remove a checkout of this size was not measured; the bounds are engineering
values to adjust by evidence, not a product commitment; and the review still
refuses large changed blobs as stated above. No command, consent or test
result is established, and L1.4 remains incomplete.

#### Review and checkout security correction

Acceptance recorded 12 November 2026 against `43573dd`. An independent review
identified filter commands enabled only in linked-worktree configuration,
filter names containing `=`, forged nested trees supplied through a redirected
worktree `.git`, and incomplete cleanup reporting. These are corrections to
L1.4's existing security contract, not permission to execute commands.

- Filter overrides preserve complete keys through Git's separate environment
  key/value fields. Both workspace creation and verification-checkout creation
  register without population, then populate through trusted Git inside the
  new worktree's configuration context.
- Candidate review pins the object source to the stored repository, verifies
  commit and recursive tree identities as well as changed blobs, and refuses
  a changed common-directory binding. Raw traversal replaces the differently
  sized flat listings; object-size and cumulative bounds refuse with 413.
- Cancellation during population leaves a registered worktree for targeted
  removal. Failed cleanup and a moved or missing owned checkout report a
  remainder instead of success. No recursive deletion or global prune is added.
- Regression fixtures cover both filter bypasses, a forged nested tree,
  redirection immediately after observation, interruption during population,
  a moved folder and cancellation with failed cleanup.

Validation recorded 12 November 2026 for correction commit
`2f243e1`: `npm run check` passed types, formatting, build and all 579 tests,
without failures, cancellations or skips. The focused Git, review and checkout
suites passed all 32 tests. Six new filter, forged-tree, redirection and cleanup
regressions failed against unchanged `43573dd` and passed with the correction;
the population-cancellation fixture also passed. These are real temporary Git
and process fixtures, not real-agent or end-to-end trusted-check evidence.
The final diff was inspected against the independent review's findings.

These helpers remain unconnected. Consent, command-job integration, durable
results, stale marking and desktop controls remain required before L1.4 is
complete. A crash still requires manual inspection; local execution remains
unsandboxed, and an escaped process is not fenced by a process group.

### L1.5 draft pull request and archive

Commit and push the workspace branch and open a draft pull request through `gh`,
recording the pull request URL. The pull request description carries Argent's
evidence record (commit, checks and their results, diff hash, agent, model and
permission mode), so the proof travels with the code. The record includes the
[judging-changes report](0018-judging-changes-report.md) for the same commit. Archive removes the worktree only when it has no
uncommitted changes, unless the developer explicitly discards them; the branch is
kept.

#### Commit staged changes

- From a local workspace the developer enters a commit message, author name and
  email. Review shows the same identity for author and committer, the branch,
  parent commit, staged tree and its changes. Binary changes show their blob
  identities and sizes. Only the Git index supplies the new tree.
- The service compares the reviewed parent and staged content again before
  recording intent. A single-parent commit moves the recorded workspace branch
  only if it still has that parent. The original index, unstaged files and
  untracked files stay in place. An empty staging area, conflicts, special
  index entries and an in-progress Git operation prevent committing.
- The intent and workspace exclusion commit together before branch mutation.
  A confirmed tip yields a durable receipt. An unknown outcome leaves the
  workspace stopped for inspection across restarts. A repeated confirmation
  reads its receipt, including when overlapping inspections finish out of order.
  Checks and publication remain separate actions.

The form starts from what Git already knows:

- The author name and email come from the developer's own Git configuration,
  including a value the repository overrides. They stay editable, and a value
  that arrives late never replaces typed text. Without one, or with one the
  form would refuse, the field stays empty.
- Before any review the form says how many files are staged and how many have
  changes that will be left out. Staging happens in the developer's terminal:
  the form gives the commands and copies the worktree path.
- The configuration read is the one Argent's own environment points to:
  `~/.gitconfig`, `XDG_CONFIG_HOME` when it is set, and the repository. An app
  opened from Finder does not see variables set only in a shell profile, and
  `GIT_CONFIG_GLOBAL` and `GIT_AUTHOR_*` are not read. The form and the review
  both show the address before anything is recorded.
- An unfinished message is kept for its workspace, across closing the form and
  the app, until that commit is created. A newer message typed while the commit
  is being created is kept. After a commit the form says that
  nothing was pushed and offers only Done.
- The buttons stay visible while a long review scrolls.

This reading is `GET /workspaces/:id/git-defaults`. It changes nothing. It is
the one place where Argent asks Git for the developer's global configuration,
and it asks only for the user and author name and email. Every other Argent
Git command continues to ignore that configuration.

Review uses a temporary, private copy of the index. It can write immutable tree
objects in the repository. A crash can leave the temporary index and unreachable
Git objects on disk. A commit interruption before the ref update can also leave
an unreachable commit. A pending intent alone never proves that the branch
moved. Other processes running as the developer can still change files outside
Argent. The ref update compares the live branch with the reviewed parent.

#### Local archive acceptance

- The desktop names the workspace branch before requesting removal. The default
  requires the index and tracked files to match HEAD and preserves untracked
  and ignored files by refusing removal. Discarding files requires an explicit
  choice for each kind of file, bound to the
  [list the person saw](0021-local-workspace-lifecycle.md#review-before-archiving).
- The local service accepts a workspace identifier, the kinds of files that may
  be deleted and the identity of the review they were chosen from.
  It checks the original directory and linked Git registration recorded during
  creation. A missing creation record, changed registration, detached or different
  branch, locked worktree or nested repository prevents removal. Older workspaces
  without a creation identity remain usable and require manual cleanup.
- Active or uncertain work and lifecycle ownership block archive. The service
  records its intent and stops the workspace in one transaction before asking
  Git to remove it. An interrupted or unconfirmed removal stays blocked across
  restarts. Opening a workspace, refreshing and repeating a request never replay
  that removal.
- After confirmed removal the branch, commits and stored history remain
  available. The archived workspace cannot start again. This slice can be
  verified against temporary local repositories without publishing a pull request.

The security review against `53c5ca6` on 22 November 2026 identified two
separate checks. The creation record must still identify the directory and its
Git registration, and no agent or command may start and finish during the
filesystem inspection. Archive compares the workspace's retained run generation
again inside the intent transaction. Its file checks are point-in-time. Another
process running as the developer can still change the filesystem outside
Argent's control.

#### Draft evidence preview

- From a local workspace's setup/test candidate review, the developer can
  preview the Markdown evidence for that exact base, commit and tree before
  publication. The service rechecks the displayed review identity. Opening
  the preview reads state and Git objects without starting jobs.
- The body identifies the committed diff by SHA-256 over a versioned manifest
  of changed paths, modes and Git blob IDs. It labels the workspace agent,
  requested default model and limits of run attribution. If the latest completed
  agent run observed the same branch, base and HEAD at exit, the body gives its
  recorded permission mode and, when available, the model identifier the CLI
  reported for that session. An observed HEAD does not establish authorship. The latest setup/test
  outcome and individual phases appear only when the stored consent, review,
  configuration, tree and commits match. A missing or older result is explicit.
- The full judging-changes report names each finding and marks unsupported
  inputs and unsummarised files. The body contains only selected evidence
  fields, with finding names displayed as literal data. A lockfile version
  that is an address or another non-version string is marked unshareable.
  The preview excludes
  command arguments, file contents, logs, local configuration and package
  addresses. If a complete description exceeds the size bound or a finding
  cannot safely be represented, the service refuses to produce a partial body.
  Paths and labels come from the repository and require review before sharing.
  Filtering recognised private references cannot establish that a name is public.
- Refresh, disconnect and workspace changes invalidate the displayed preview.
  Committing staged files and publishing a draft each require separate confirmation.

#### GitHub publication boundary

- The desktop shows the canonical GitHub repository, base and workspace refs,
  exact commit IDs, the number of commits to publish, title and complete
  Markdown evidence. Editing any field requires another review. Confirmation
  explicitly authorizes sending the branch history, including intermediate
  file versions and commit metadata, to the displayed destination. The local
  review supports a linear series of 1–64 SHA-1 commits ending at the workspace
  base. The evidence body summarizes the base-to-head diff.
- The form starts from Git on this computer: the repository when `origin` is on
  github.com, the branch the workspace was created from, and the latest
  commit's subject as the title. The remote address itself never leaves the
  service, because it can carry a password. The form says that nothing was
  checked on GitHub yet, names each field still needed, and starts no review
  by itself. If Git cannot be read, the fields stay empty and usable.
- Review is local. On confirmation, the service verifies the same review and
  checks the repository and refs on GitHub. The destination must be a non-fork
  on github.com with the exact workspace base at the chosen base ref and an
  available workspace ref. Confirmation binds the repository name. GitHub's
  repository ID is first read at preflight and checked on subsequent reads.
  The push requires the source ref to be absent at creation. The base and
  repository identity are point-in-time observations across separate GitHub
  operations. A later change can leave a remote branch or draft requiring
  manual inspection.
- Only the desktop's separate publisher uses the developer's GitHub CLI sign-in.
  The local Git helper continues to deny network transports and credential
  helpers. Agents, the renderer and durable events receive no GitHub credentials.
  Git prepares and validates a private bare repository before claiming the
  workspace. The pack is limited to 64 MiB, 100,000 objects, 256 MiB of
  expanded object data and 16 MiB per blob. The base snapshot counts toward
  these limits. A known local preparation failure leaves the workspace usable.
  The system Git runs the create-only HTTPS push. The publisher reads the
  developer's default github.com sign-in through a standard installation of
  the GitHub CLI. The publisher disables CLI telemetry for sign-in lookup
  and GraphQL commands. The CLI sends its GraphQL command through a private Unix
  socket. Only the approved request reaches the fixed GitHub API endpoint,
  with redirects refused.
- Before the push and again before draft creation, the service records a durable
  intent. Once the remote head and base are confirmed, the publisher uses the
  GitHub CLI to create a draft with the reviewed title and evidence. Success
  requires independently reading the matching draft and recording its canonical
  URL. One workspace records one publication. An uncertain step stays blocked
  for inspection across a restart. The status names the repository, refs,
  commits and last attempted phase even when no URL could be verified.
  Reopening, refreshing and repeating confirmation cannot replay either effect.
- Offline fixtures must cover the production command construction, exact remote
  ref, review and receipt checks, mismatches, overlapping requests and restart
  after each intent. A live walkthrough requires separate authorization.

#### Local L1.5 verification

On 22 November 2026 the Electron walkthrough at `d79b2fc` used a temporary
Git repository and a fixture Claude CLI. In the desktop it reviewed staged
changes, confirmed the commit, ran the approved checks, and opened the draft
evidence preview for that same commit. A second scenario archived a workspace
and verified that its branch retained the committed tip.

At `4b6f0b1` the staged-index cleanup also checks ownership of the file it
removes. Git can replace the temporary index when caching a tree. Argent
retains a handle to the original file and verifies the replacement's staged
entries before allowing cleanup. The regression covers both an occupied path
and replacement of a held file. An interruption can leave the temporary index on disk. The authenticated walkthrough below covers the push, draft body and recorded URL.

#### Offline GitHub publication evidence

On 22 November 2026 the native Electron walkthrough at `fa8a426` reviewed a
staged commit, ran its checks, prepared a publication and changed the draft
title. The edit invalidated confirmation. Closing the dialog left the saved
publication status empty.

A separate offline test used the desktop client, the loopback service, SQLite,
the publisher and a disposable Git receive-pack. Two workspace commits reached
the fixture at the exact reviewed tip. The fixture draft contained the reviewed
title and Markdown, including the judging-changes report. A restarted service
returned the same verified URL without another upstream request. A separate
service test repeated confirmation and observed one push and one draft.

The transport tests at `9ffa8ea` exercised the installed GitHub CLI over a
private Unix socket, redirected responses, competing ref creation, mismatched
draft receipts and preservation of replaced scratch files. Verification used a
fixture upstream and disposable credentials. The authenticated walkthrough below exercises live GitHub sign-in and repository permissions.

#### Authenticated draft publication

On 26 November 2026 the desktop client and local service from `caf87bd`
created a workspace from this repository at that commit. The staged-commit
review produced `05b126b`, a one-file documentation change. After approval
of the base configuration and consent to the candidate, Argent ran `npm ci`
and `npm run check` in a fresh checkout. Both commands exited zero.

One confirmation published the workspace branch and opened the GitHub draft
through the developer's GitHub CLI sign-in. A separate GitHub read matched
both refs and commit IDs, the draft state, title and complete Markdown body
to the saved review. The body included both phase results. The judging-changes
report listed zero recognised changes and marked committed npm registry
settings as not checkable.

After a service restart, the desktop client returned the same publication URL.
Clean archive removed the worktree and retained the branch at `05b126b`.
The walkthrough drove the desktop client programmatically. The native
dialog and interrupted-publication cases have separate offline coverage.
A maintainer merged this pull request on 27 November 2026; see the
[exit evidence](#exit-evidence-for-l1).

#### Human-triggered merge design todo

Accepted design requirement, 15 November 2026: provide a way for a person to
explicitly merge a pull request from the desktop app. This is planned design
work, not an implemented control or an addition to L1.5's release criteria.
The delivery milestone remains open; automatic merging remains out of scope.

Before implementation, review an Argent-specific UX and workflow covering:

- How review, exact-commit check results, Create PR, Merge and Archive connect,
  including which actions are available at each stage.
- What the person sees and explicitly confirms before merging: the pull
  request, target branch, commit and merge strategy.
- How stale or failed checks, repository protections, conflicts and changed
  remote state affect the flow.
- How pending, failed or uncertain merge outcomes are displayed and reconciled
  without silently retrying; when archiving is offered and what it preserves.

The design todo is complete when a reviewed interaction proposal, delivery
placement and testable acceptance criteria are recorded. Button layout,
confirmation details, merge strategy and whether archiving is a separate step
remain design questions. Existing human authority, security and safe-archive
requirements remain in force.

##### Proposed interaction for design review

In the publication walkthrough, Argent checked `05b126b` and opened the draft.
The pull request gained another commit before a maintainer merged it as
`95ca29b` on 27 November 2026. This gives the design a concrete test case.
The receipt identifies the published commit. Only a matching setup/test record
can say what Argent checked. The proposed review would show both alongside
GitHub's current head.

The following interaction is a proposal. Delivery placement remains open.

1. **Publish the draft.** Keep the existing sequence of reviewing changes,
   consenting to checks and confirming publication. In **Draft publication
   status**, show the saved receipt. Offer **Review merge…** for an active
   workspace with a verified publication bound to GitHub's stable repository
   and PR identities. This would require saving those identities at publication.
   Existing receipts store the URL, repository name, refs and commits. For
   those receipts or an archived workspace, offer the saved receipt and a
   GitHub handoff. For an uncertain publication, show its inspection steps.
2. **Review eligibility.** On opening or refreshing, read GitHub and the local
   check status. Show the repository and PR number, source and target
   branches, their observed commit IDs, and the commit Argent checked. Show the
   local setup/test result and judging-changes report separately from GitHub's
   required checks and reviews. A draft would offer **Open on GitHub** so the
   developer can mark it ready there and return to refresh the review.
3. **Confirm a merge.** For an eligible PR, show the proposed merge method and
   resulting commit title. For this repository, propose squash with the title
   required by its contribution rules. Keep the first version to squash where
   the repository permits it. Label the final action **Squash and merge #123
   into main** using the actual PR and branch. Focus **Cancel** on entry.
   Closing the dialog or switching workspaces clears unsubmitted consent.
4. **Show the outcome.** A verified merge would show the PR, target and resulting
   commit. Keep the workspace available. **Archive workspace…** would remain
   a separate choice with its own worktree ownership, clean-state and discard
   checks. Archiving a clean workspace before merge would still be possible.

**Proposed acceptance cases**

| Situation                                                                                                                      | Expected behavior                                                                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fresh passing local check on the published head, eligible PR                                                                   | Confirmation rechecks local freshness, remote identity, refs, merge method and eligibility. The service claims the workspace and records intent together before dispatch. Two confirmations send at most one request.                 |
| Missing, stale, failed or cancelled local checks                                                                               | Show the reason and offer the existing check review. Running checks requires its own consent.                                                                                                                                         |
| The PR head differs from the published commit, as in the walkthrough                                                           | Show both commits and direct the developer to GitHub. A green GitHub check only describes the head it ran against.                                                                                                                    |
| PR closed, conflicted, blocked on reviews or required checks, squash unavailable, merge queue required, or eligibility unknown | Show the observed reason, or identify the unavailable information. Offer the PR link. Refresh reads current state.                                                                                                                    |
| A ref, repository identity or reviewed input changes                                                                           | Invalidate the review on a detected change. A different PR or repository ends the in-app flow. Bind any remote request to the reviewed head and method.                                                                               |
| Merge pending, then a definitive refusal                                                                                       | Show progress and block competing workspace actions. On proof that the request had no effect, show the reason and release the claim. Another attempt requires a fresh review and confirmation.                                        |
| Restart after intent, or GitHub's reply is lost                                                                                | Reopen or refresh reads the recorded attempt and the same PR. Show a verified merge only when its identity, head and target match, with the resulting commit. While unresolved, keep the claim and block another attempt and archive. |
| Another person merges the PR on GitHub                                                                                         | Show the observed merge and its commit. Attribute the action to Argent only with evidence linking it to the recorded request.                                                                                                         |

**Decision for design review.** The narrower option is to keep merging on
GitHub and expose the comparison between the published and current commits.
The proposed in-app option saves the trip to GitHub for a ready PR whose head
still matches. Revisit placement after the first release, once further use
shows how often a PR stays at the checked head. Before scheduling it,
establish which target guarantees the publisher can enforce. GitHub documents a head SHA precondition for its merge
endpoint. A read of the base SHA immediately before dispatch still allows the
target to advance or the PR to be retargeted. If the required target guarantee
cannot be enforced, retain the GitHub handoff. [GitHub merge parameters](https://docs.github.com/en/rest/pulls/pulls#merge-a-pull-request).

**Decided 5 December 2026.** The in-app option, as
[work-queue item 16](../../ROADMAP.md#work-queue), before the first release.
Argent merges only the commit shown in the confirmation. Where the table above
directs the developer to the check review or to GitHub because the check is
missing, failed or stale, item 16 shows a warning with that context and asks
for a separate confirmation instead; the person decides. Item 16's acceptance
contract revises the table accordingly.

### L1.6 Codex and model choice

Complete since 2 January 2027, when the maintainers accepted the
[two real tasks](#what-the-two-tasks-show-together). Choose an agent in the welcome
composer or when creating an additional workspace, then a model for each
message. The [agent and model contract](#agent-and-model-choice) applies to both
CLIs. Model suggestions are examples, independent of account entitlements.

#### Acceptance for the Codex integration

- Choose the agent once when creating a local workspace. An additional
  workspace asks in Argent's own dialog, which names the repository, says what
  the worktree starts from and selects Claude Code first. Cancel, Escape or a
  click outside creates nothing. Only the repository folder is chosen in a
  macOS dialog. Existing workspaces
  and runs retain Claude Code. A follow-up uses only the saved agent and
  thread, even after restart. A missing or mismatched thread must fail.
- Probe the selected CLI outside the repository. Require ChatGPT sign-in for
  Codex and refuse API-key, unknown or missing sign-in. Accept only Codex
  versions from the oldest to the newest checked version, and refuse a newer
  one until its Edits only tools have been checked. Never send provider
  variables, save probe output or fall back to another agent.
- Offer agent-specific options and the CLI default in the
  [combined picker](0015-desktop-restyle.md#dashboard-and-model-choice-acceptance-in-development).
  Persist the requested model and effort with the run. Pass a selected effort
  through Claude Code's `--effort` or Codex's `-c model_reasoning_effort="…"`
  before any resume subcommand. Omit the option for automatic effort.
  Exclude modes requiring parallel agents or persistent execution. Only CLI-reported model metadata can populate the observed
  model. Retrying an accepted submission must return the original receipt.
- Use stdin, bounded JSONL, the managed worktree and existing group cleanup.
  Request no interactive approvals. In Edits only disable command tools.
  Workspace-write alone permits commands and is insufficient. Full access is
  explicit per message. A successful turn requires a matching thread, a
  completed turn, a clean process exit and independent worktree inspection.
  Malformed output, failed turns and cancellation produce no success evidence.
- Review two workspaces with different agents. Switch from a Claude effort
  request to a Codex task and back. Verify the agent, model, permissions,
  history and draft attribution for each, including after a changed commit.
  Exercise missing sign-in and cancellation using offline fixtures. Record a
  real task with each agent separately before closing the milestone.

#### Execution and limits

The adapter under development targets the official
[non-interactive CLI](https://developers.openai.com/codex/noninteractive/).
It checks the executable version and ChatGPT sign-in outside the repository
before accepting a new desktop submission and again before dispatch. The
accepted versions run from 0.177.1 to 0.179.0, the newest version whose
Edits only tools are recorded
[below](#packaged-app-with-a-homebrew-codex-cli-20-december-2026). A newer
CLI can add tools, so the refusal names the checked range. Supporting a new
version means repeating that check and raising the upper bound. It uses
the standard CLI home for authentication, omits provider credentials from
the environment and requests the OpenAI provider with ChatGPT login.
A desktop app opened from the Finder has a minimal `PATH`, so the adapter
also looks where Homebrew and the official installers put the CLI, the same
places as for Claude Code. When no CLI is found, the refusal names an
install command (`brew install --cask codex`), `codex login` with ChatGPT
and `ARGENT_CODEX_PATH`.
The CLI receives the task on stdin. The adapter passes the stored thread
UUID to `exec resume` and never picks the most recent session.

The invocation skips the user configuration and user and project command
policy files. It requests no hooks, plugins, apps, subagents, web search or
shell snapshots. Edits only requests `workspace-write` with both shell tools
and unified execution disabled. Codex can apply patches. With Codex CLI
0.179.0 it has no tool that reads files in Edits only, so it cannot read the
repository; see the
[two-agent walkthrough](#two-agent-walkthrough-in-the-desktop-window-21-december-2026).
Full access requests `danger-full-access` for
one message and permits commands without prompting. These are CLI settings.
`--disable multi_agent` alone does not remove sub-agents: the CLI's model
catalog can mark a model as offering them. For each turn the adapter
therefore reads the CLI's cached catalog in the standard CLI home (regular
file, no symbolic link, at most 4 MiB). It writes a copy with that marker
cleared for every model to a private temporary file and passes it as
`model_catalog_json`. It removes the file when the turn ends. The cache is a
private CLI format. When it is missing or unrecognised, the turn still runs
and the transcript says Codex may offer sub-agents. A model missing from the
copy runs with the CLI's fallback metadata, which the CLI reports as a
startup warning. The CLI also warns when a conversation continues with a
different model. Argent shows either as a status note without the CLI's
text. When a turn fails, the chat shows the last explanation the CLI gave as
bounded, literal text under "Codex reported:", as it does for
[Claude Code](#failure-summary-regression-in-development). Without one,
Argent suggests what to check. On 1 January 2027 Codex CLI 0.179.0 ran against
a local stand-in for the model service that answered "usage limit reached".
No account was used. The CLI reported the limit and the time it resets, which
Argent had replaced with advice to check the sign-in.

The CLI also reports each reconnection as an `error` event, then carries on.
Against the same stand-in, with its first two answers cut off, refused or
failing, CLI 0.179.0 printed "Reconnecting... 1/5", finished the turn and
exited 0. Main `261a3c9` stopped such a run at the first `error`. An `error`
event therefore does not end a run by itself. The chat notes a reconnection
and any other problem that did not end the turn. If the turn then fails or the
CLI exits without finishing it, the last problem is shown as the reason. A
run stopped at its time limit shows only the limit. See the
[Full access and cancellation evidence](#codex-full-access-and-cancellation-evidence-20-december-2026).
The [local security model](#security-model) still applies. Argent offers no
prevention control.

#### Model discovery and effort (in development)

The desktop reads catalogs on launch and when the picker opens, at most
once a minute. It considers listings less than a day old. It looks for a
single Claude Code main catalog or visible Codex families, with the newest
numbered version per Codex family. Each list shows up to five choices plus
the CLI default. The caches are implementation details and may change.
Missing, malformed or ambiguous data falls back to suggestions based on
[Claude Code model configuration](https://code.claude.com/docs/en/model-config)
and [Codex models](https://developers.openai.com/codex/models).
No account probe, sign-in or model request occurs on opening the picker.

On 16 December 2026 against `a103597`, a fixture Codex CLI received the high
effort override. Reusing the request key with a different effort failed.
A follow-up with automatic effort omitted the override. A signed-in run on
the same day confirmed low and medium effort with a named model; see the
[named-model evidence](#named-codex-model-evidence-16-december-2026).

#### Development evidence, 12 December 2026

The implementation recorded at `297784b` was exercised during development
through the desktop bridge, local service and worker. Two signed-in CLIs
worked in separate worktrees of a disposable copy of Argent at `0a4680d`
with no remote. Each created a Markdown note about exact-commit checks in
Edits only. Each recalled its own unique heading on a follow-up. The note
was inspected independently. For each workspace Argent recorded one changed
file, the same diff hash across its two turns and no test result.

- Claude Code completed both turns with `haiku` requested.
- Codex CLI 0.177.1 completed both turns with the CLI default. The stream
  supplied no model identity. A separate `gpt-5.5` request failed before
  writing the note. The cause was undetermined. The same day, the model
  list the CLI had cached for the signed-in account did not include
  `gpt-5.5` and did include the three suggestions the picker offers. This
  is a likely cause, not a confirmed one. The successful trial began
  in a new workspace with an explicit choice of the default.
- Offline fixtures covered model arguments, upgrade of existing Claude
  sessions, rejected credentials, retry, cancellation, corrupt and mismatched
  threads, malformed streams, nonzero exits and draft attribution. The
  native desktop walkthrough exercised model selection and switching back
  to Claude Code using a test CLI. These checks do not establish which
  named Codex models a subscription can use.

The live trials did not exercise Full access, cancellation or publication.
A successful signed-in run with an explicit Codex model remained unverified
until the evidence below.

#### Named Codex model evidence, 16 December 2026

At `df4dfb1`, a script drove the desktop bridge, local service and worker
against a disposable copy of Argent at that commit with no remote. The
signed-in Codex CLI 0.177.1 used ChatGPT sign-in. A new Codex workspace
received two Edits only messages, each with `gpt-6-luna` chosen from the
model list the CLI had cached for the account.

- The first message requested low effort and asked for a Markdown note with
  a given heading. The run completed. Argent recorded one added file and no
  test result. The note was inspected independently in the worktree.
- The follow-up requested medium effort and asked for the heading without
  reading any file. Codex resumed the same thread, replied with the exact
  heading and changed nothing. Argent recorded the same diff hash as after
  the first turn.
- The CLI's own session record for that thread, outside Argent, listed
  `gpt-6-luna` with low effort for the first turn and medium for the second,
  with `workspace-write` and no approval prompts. Argent does not read that
  record. The JSONL stream again supplied no model identity, so Argent's
  reported model stays unavailable.

This confirms that a named model and an effort request reach a signed-in
Codex CLI through Argent. It does not show which other models a
subscription can use. Full access and cancellation with Codex remained
unexercised against a signed-in CLI until the evidence below. Publication
with Codex still is. The milestone still requires a real task with each
agent.

#### Codex Full access and cancellation evidence, 20 December 2026

At `d86d2d8`, a script drove the desktop bridge, local service and worker
against a disposable copy of Argent at that commit with no remote. The
signed-in Codex CLI 0.177.4 used ChatGPT sign-in. One new Codex workspace
received four messages, each with `gpt-6-luna` and low effort.

- **Edits only refuses a command.** The first message asked Codex to run
  `git rev-parse HEAD` and write the output to a file. Codex tried to call
  a command tool, found none and said it could not run commands. The run
  completed with no file and Argent recorded no changed file.
- **Full access runs one.** The second message, the same request with Full
  access, ran the command and wrote the file. The file held the worktree's
  head commit, checked independently. Argent recorded one changed file and
  no test result.
- **Cancellation during a command.** The third message, with Full access,
  started a shell command that sleeps for 150 seconds before writing a
  marker to a file. Three seconds after the sleeping process appeared, the
  script cancelled the run. Argent settled it as cancelled about one second
  later, with no worktree record. No sleeping process remained. The file
  existed but was empty, because the shell had created it before the sleep;
  the marker was never written. Cancellation stops processes. It does not
  undo changes already made.
- **The workspace continues.** The fourth message, in Edits only, resumed
  the same thread and completed. Argent's record listed two changed files:
  the first file and the empty file left by the cancelled command.

The CLI's own session record for that thread, outside Argent, listed
`workspace-write` for the first and fourth turns and `danger-full-access`
for the second and third, so Full access applied to its message only. It
recorded the third turn as interrupted by the user.

The same record showed the first turn of the new thread offered sub-agent
tools, including `spawn_agent`, although Argent passes `--disable
multi_agent`. Resumed turns offered none. A separate Edits only workspace was
asked to start a sub-agent that would run the same command. The sub-agent
started under `workspace-write` without any command tool and created no
file. The cause is the CLI's cached model catalog, which marks the model
as offering sub-agents. In direct CLI calls, `--disable multi_agent_v2`,
`--disable collaboration_modes`, `agents.max_depth` set to 0 and
`agents.max_threads` set to 1 left the tools in place, and the CLI refused
`agents.max_threads` set to 0. A copy of the catalog with the marker cleared,
passed as `model_catalog_json`, removed them.

After the adapter began passing that copy, the same Edits only sub-agent
request through Argent found no `spawn_agent` tool and did nothing. The
CLI's session record listed no sub-agent tools on the first turn. The
four-message trial above, repeated on the changed adapter, gave the same
results, and no temporary catalog file remained afterwards. The sub-agent
request gave the same result with a Homebrew-installed Codex CLI 0.179.0,
found on the search path without `ARGENT_CODEX_PATH`.

#### Packaged app with a Homebrew Codex CLI, 20 December 2026

The app was packaged from main `2995f4c` with the repository's recipe
(`npm run desktop:package`). A script ran the packaged bridge, local service
and worker under the app's own executable in Node mode. It used the minimal
search path of an app opened from the Finder (`/usr/bin:/bin:/usr/sbin:/sbin`),
no `ARGENT_CODEX_PATH` and a separate data directory. The repository was a
disposable copy of Argent at that commit with no remote.

- **The CLI is found.** The app located the Homebrew Codex CLI 0.179.0 on
  its own search path and accepted the ChatGPT sign-in. The packaged model
  reader listed four Codex models from the account's cached catalog, each
  with five effort levels.
- **A task and a follow-up.** A new Codex workspace received two Edits only
  messages with the first listed model, `gpt-6.3-astra`. The first, at low
  effort, asked for a Markdown note with a given heading. The run completed.
  Argent recorded one changed file and no test result. The note was
  inspected independently. The follow-up, at medium effort, asked for the
  heading without reading any file. Codex resumed the same thread, replied
  with the heading and changed nothing. Argent recorded the same diff hash.
- **The CLI's record agrees.** The CLI's own session record for that thread,
  outside Argent, listed the model with low effort for the first turn and
  medium for the second, `workspace-write` and no approval prompts. It listed
  no sub-agent tools. No temporary catalog file remained afterwards.

Codex CLI 0.179.0 presents its tools through a single JavaScript tool,
`exec`. By the CLI's own description, it runs code in an isolate without
Node, file system or network access and calls the other tools from there.
In Edits only its nested tools were file patching, a clock, goal tracking,
image generation, reading resources of configured tool servers, a request
for user input and image viewing. None runs a command. Codex wrote the note through the patch tool.
Argent does not request the goal and image-generation tools; they come with
the CLI version. Whether to turn them off is open. Because the next version
could add others, the adapter refuses Codex versions newer than 0.179.0 until
they have been checked.

This check drove the packaged code from a script, not the native window or
its folder dialog. It did not repeat Full access, cancellation or
publication. It is not the real task the milestone requires.

#### Two-agent walkthrough in the desktop window, 21 December 2026

At main `c640ee4`, the desktop app built from that commit ran with the
minimal search path of an app opened from the Finder, no
`ARGENT_CLAUDE_PATH` or `ARGENT_CODEX_PATH` and a separate data directory.
A script drove the window through its debugging port. The native folder
dialog and the agent choice sheet were answered through macOS accessibility
controls. The repository was a disposable copy of Argent at that commit with
no remote. Claude Code 2.1.348 and Codex CLI 0.179.0 were signed in, Codex
with ChatGPT.

- **Two agents side by side.** From the welcome composer, Claude Code with
  Haiku 5.5 at low effort created a Markdown note in a new workspace. The
  repository's new-workspace button then asked for an agent. Codex was chosen,
  and the second workspace showed Codex, its own model list and Edits only.
  While the Codex turn ran, the Claude Code workspace received a follow-up at
  medium effort. It recalled its heading without changing anything. Each
  workspace kept its own transcript, agent, model choice and permissions when
  switching between them.
- **Codex in Edits only cannot read files.** The first Codex message asked
  it to read `README.md` and then write a note. Codex looked for a command
  tool, found none and changed nothing. The CLI's session record listed file
  patching, a clock, goals, image generation and the other tools recorded
  [above](#packaged-app-with-a-homebrew-codex-cli-20-december-2026), and no
  tool that reads a file. A follow-up at medium effort that needed no reading
  wrote the note through the patch tool.
- **Draft attribution after a changed commit.** In each workspace the note
  was staged outside Argent and committed with Argent's commit dialog. The
  draft evidence preview for each new commit said that the latest completed
  run supplied no matching context, naming the workspace agent. One more
  message per workspace followed: Claude Code in Edits only at high effort,
  and Codex with Full access for that message, running
  `git log -1 --format=%h`. Codex replied with the new commit. The previews
  then attributed each commit to its agent: Claude Code, edits only, model
  `claude-haiku-5-5` reported by the CLI; Codex, full access, model
  unavailable. The composer returned to Edits only after the Codex message.
  No check ran and nothing was published.
- **After a restart.** The local service was stopped from the app and the
  app was quit and opened again. Both workspaces kept their agent and
  history. A follow-up in each resumed its own conversation and recalled its
  heading.
- **The CLIs' records agree.** The Codex session record, outside Argent,
  showed one thread with the requested model at low, medium and low effort,
  `workspace-write` for the Edits only turns, `danger-full-access` for the
  Full access turn, and no sub-agent tools. The Claude Code record showed
  Haiku 5.5 with low, medium and high effort and `acceptEdits`.

After the restart the composer showed each agent's CLI default rather than
the earlier choice, and the Codex follow-up ran with the CLI's default
model. The CLI warned that the thread had been recorded with another model.
Argent showed this as "Codex reported a startup warning" and counted it as a
tool error. Two changes followed the same day. The composer now starts from
the model and effort of the workspace's latest message when it has no choice
in memory, for example after a restart
([spec 0015](0015-desktop-restyle.md#dashboard-and-model-choice-acceptance-in-development)).
A Codex startup warning is now a status note that names its usual causes,
not a tool error. Argent still does not record the CLI's text. In the same
window, a Codex message with a model chosen after a default one showed that
note without a tool error. After another stop and restart, the composer
showed that model and effort, and the next message ran with them without a
warning. Choosing Default afterwards held across workspace switches.

The walkthrough drove the window from a script and did not exercise
publication with Codex. It is not the real task the milestone requires.

#### Real task with Claude Code, 26 to 29 December 2026

A maintainer used the installed desktop app, packaged from main `3244a84`, for
real work in one Claude Code workspace on another repository of the
maintainers, a macOS app. The facts below come from Argent's local records.
GitHub and Claude Code's own session record were read separately.

- **The work.** Make the app's answers start sooner, keep its answer window
  open while the person works elsewhere, and remember the conversation until
  that window closes.
- **The result.** One pull request with four commits and 11 changed files,
  merged by the maintainer on 29 December. The head recorded by Argent for
  the last working message is the head GitHub merged.
- **Model and effort.** All 18 messages requested `claude-opus-5-6`: four with
  the CLI's default effort, then medium, then high. The CLI reported that
  model for each of the 17 completed messages. Argent receives no confirmation
  of effort. The CLI's session record lists medium and high. The CLI was
  2.1.355, then 2.1.358 on the last day.
- **Usage.** Argent recorded none. The remaining allowance is unknown.
- **Evidence.** Argent ran no check, and the repository has no CI checks on
  the pull request. Test results in the conversation are the agent's claims.
  With Full access the agent committed, pushed and opened the pull request
  itself, so Argent's commit, check and draft actions were not used.

Where work stopped:

1. **Waiting for a command approval.** Eleven messages started in Edits only.
   Seven of them stopped at a command request until the maintainer granted
   Full access for that message. The waits add up to 69 of the 87 minutes the
   18 messages ran. The longest, 58 minutes, was for a message that asked only
   to commit and push. The maintainer saw no notification from Argent. macOS's
   own log shows that Argent asked for one within two seconds and macOS
   refused it, because the packaged app's signature did not cover the app. The
   [packaging fix](0004-desktop-prototype.md#package-signature-and-notifications)
   removes that cause, and the installed app now
   [delivers the banner](0004-desktop-prototype.md#notifications-from-the-installed-app-2-january-2027).
   It does not shorten a wait nobody notices.
2. **An expired sign-in.** One message passed the sign-in check before
   submission and failed within three seconds. The chat showed the
   CLI's explanation, which names `claude auth login`. The same message, sent
   again five minutes later, completed in the same session.

The record for this workspace counted 59 changed files, not 11. Argent counts
from the commit the workspace started at, and the agent had first brought the
branch up to date with its remote, which changed 55 files.

The same week, two Claude Code workspaces on this repository stopped on
defects that are now fixed: a screenshot over the event limit (`7468852`) and a
follow-up after a background command (`235e959`). No task run in Argent on this
repository that week was merged.

#### Real task with Codex, 1 January 2027

With the maintainer's authorization, one task on this repository ran in the
desktop app in a new Codex workspace. The app was packaged from `02e4703`, with
a separate data directory. The repository was a copy at that commit with no
remote. A script operated the window, so this does not show how a person finds
the controls.

- **The work.** Find out why the desktop walkthrough stops after the Mac
  sleeps, and make such a run say so instead of looking like a defect.
- **Model and effort.** One message requested `gpt-6.3-astra` with medium effort
  and Full access. Argent received no model confirmation from the CLI and shows
  none. The session record of Codex CLI 0.179.0, outside Argent, lists that
  model, medium effort and `danger-full-access`.
- **The result.** The run completed in 4 minutes 11 seconds. Argent recorded
  five changed files and no test result. Codex reported that it had not
  reproduced the sleep failure and had not proved its cause.
- **The review.** The change was read and tested outside Argent. The
  walkthroughs `welcome` and `workspace` passed with it. A suspend event
  emitted on purpose during `welcome` ended the run as inconclusive. The
  [testing guide](../testing.md) describes the new behavior.
- **Usage.** Argent recorded none. The CLI's session record holds token counts
  and the used share of the account's limits, which Argent does not show.

Where work stopped:

1. **Before the start, a usage limit.** The account's five-hour limit was used
   up, so the task waited almost two hours for the reset. Argent showed neither
   the limit nor the reset time. A message that a limit stops now shows
   [Codex's own explanation](#execution-and-limits), which names the reset
   time. Argent still shows no limit before a message is sent.
2. **Full access from the first message.** In Edits only, Codex cannot read
   files, so this task could not begin there. A message sent from the welcome
   screen always starts in Edits only. The workspace had to be created first
   and Full access chosen in it.

During the run nothing waited for a person. Two of Codex's commands failed and
it continued without help.

#### What the two tasks show together

| Stop                                      | Agent       | Time lost                         | State on main                                                                                                                                                        |
| ----------------------------------------- | ----------- | --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Command approval nobody noticed           | Claude Code | 69 of 87 minutes of running time  | The notification arrives and opens the workspace, also with the window closed, checked with a fake CLI                                                               |
| Usage limit already reached               | Codex       | Almost two hours before the start | The failure names the reset time. Nothing is shown before a message is sent. [Both CLIs can report it](../research/agent-allowance.md), and showing it is a proposal |
| Full access needed from the first message | Codex       | Extra steps, not timed            | Unchanged. The welcome screen always starts in Edits only, where Codex cannot read files                                                                             |
| Expired sign-in                           | Claude Code | About five minutes                | Unchanged. The chat names the remedy                                                                                                                                 |

The first blocker while a task was running was the unnoticed approval. Its
smallest change was the packaging signature, now verified in the installed app.
Neither task shows yet whether the banner shortens the wait in real use.

The maintainers reviewed both tasks on 2 January 2027 and accepted work-queue
item 12 as complete.

## Exit evidence for L1

As of 26 November 2026, main `9776992` includes
[crash recovery](#agent-process-reconciliation-after-a-service-crash) and
[CLI readiness checks](#desktop-cli-readiness-before-submission). On macOS at
that commit, the service-crash fixture confirmed that a surviving group member
keeps the workspace blocked. After the group exited, the developer could submit
a new task. The desktop bridge fixtures checked the remedies for a missing CLI,
an outdated CLI and a signed-out account before accepting a new task.

The [real CLI walkthrough](#development-walkthrough-evidence) records parallel
tasks on this repository. The [publication walkthrough](#authenticated-draft-publication)
records the draft for `05b126b`. On 27 November 2026 a maintainer merged that
pull request, #76, as main `95ca29b`. Before the merge it also received a
commit that brought it up to date with main; Argent's evidence record covers
the reviewed commit `05b126b`, not that update. With this merge the L1 exit
evidence below was complete. The [work queue](../../ROADMAP.md#work-queue) lists the remaining prerequisites for distribution.

Automated tests for every slice, a recorded desktop walkthrough, and maintainers
completing real tasks on this repository through Argent: two workspaces running in
parallel without interference, and at least one pull request created through
Argent and merged by a person. This gates the first public release alongside L1.6. The [judging-changes report](0018-judging-changes-report.md)
precedes the release in the work queue and has its own exit evidence. L1.6 has its own evidence: at least one real task completed
with each of Claude Code and Codex.

## Out of scope for L1

Cloud workspaces, laptop-independent execution, mobile access, sandboxed
execution, team features, links between workspaces, dependent tasks, automatic
merges and any claim of feature parity with other tools.

## Local execution hardening

Acceptance criteria, 9 November 2026, based on main `fae563c`:

1. A note cannot resolve an interrupted real run or permit a replacement writer.
   Until independent process reconciliation is available, such workspaces remain
   blocked. Simulation abandonment remains available.
2. Every post-spawn operation, including the first emitted status, is covered by
   process cleanup. Cancellation waits for group quiescence and escalates even
   when the leader exits before a resistant descendant. Unconfirmed termination
   leaves the run in `needs_attention`. Zombie processes are quiescent; a PID
   from a previous service instance is never signalled without identity proof.
3. Trusted Git operations disable command-producing filters and remain
   asynchronous, bounded and cancellable so service requests and leases stay live.
4. Separate workspaces execute concurrently within a bounded service limit;
   one workspace still permits only one active or uncertain execution.
5. Evidence binds untracked content and file type as well as tracked changes.
   Unsafe or oversized inputs fail verification instead of producing partial proof.
6. Workspace creation has one mutation owner; refresh cannot permit duplicate
   dispatch. Every persisted transcript event remains reachable in the desktop.
7. Before task dispatch, the official CLI must report version 2.1.259 or newer,
   which introduced the required noninteractive permission setting in the
   [official release](https://github.com/anthropics/claude-code/releases/tag/v2.1.259).
   The probe has
   a five-second deadline and a 1 KiB output bound. A refusal dispatches no task.
8. JSONL input is validated before interpretation. Argent holds one event at a
   time and at most 32 MiB of it. An event holds a whole tool result, and Claude
   Code puts two copies of an image it read in one event, so what an agent
   reads must not stop its run. A tool result (Claude Code) or item (Codex) over
   the limit is dropped as it arrives, a note in the chat says so, and the run
   continues. Any other event over the limit, or one whose type Argent cannot
   read at its start, stops the agent: it could be a permission request or the
   final result. The message names the limit and says that file changes remain
   and a new message continues. The stream has no total limit, because memory
   does not grow with it and the run's deadline ends it. Malformed
   events or success results fail the run; every failure still waits for
   process cleanup before settlement.
9. Claude Code adds turns of its own to report a background command: before the
   developer's message when an earlier run ended with one still running, and
   after the answer when one finishes late. Each turn repeats the session's
   start and has its own result. Every start must name the same session and the
   mode in force (Edits only, or Full access once Claude Code confirmed a
   grant), or the run stops. A report that comes first is not the answer: it
   neither completes the run nor ends the message's permission requests. A
   report that comes after the answer fails the run only if it failed. Once the
   answer has arrived Argent grants nothing more, and Claude Code denies later
   requests itself.

On 1 January 2027, Claude Code 2.1.358 with a local fixture supplying model
responses produced both orders, and the adapter completed both. In the first, a
command request after the report could still be answered. No signed-in run was
made, and older supported CLI versions were not checked for this behavior.

The [real CLI walkthrough](#development-walkthrough-evidence) covers agent tasks.
The [service-crash fixture](#agent-process-reconciliation-after-a-service-crash)
exercises process-group recovery after a same-boot service restart.

Hardening verification contract: version 2 worktree records hash the tracked
binary diff and a deterministic untracked manifest (path, Git file mode and
SHA-256 of bytes, or of a symlink target without following it). Reads are bounded
at 16 MiB per regular file, 64 MiB total and 10,000 untracked entries. Special
files supplied to the reader, hardlinks, parent symlinks and files changing during
inspection are rejected. This records Git-visible content, not ignored files or
an immutable filesystem snapshot. Existing versionless records remain historical.
Trusted Git ignores global/system configuration and clears configured local or
included clean/smudge/process filters per invocation; it does not alter repository
configuration. Like the rest of local mode, this is not protection against a
host owner concurrently rewriting configuration or filesystem state.
Submodules are rejected before workspace checkout, agent dispatch and evidence
inspection: a parent repository's filter overrides do not neutralize nested
configuration. No successful record may silently omit submodule content.

The desktop dispatcher uses two execution slots for turns. The [trial defect
fix in development](0020-cockpit.md#trial-defect-verification) reserves two more
for approved commands. Each slot makes
an atomic store claim; the workspace uniqueness constraint is unchanged. Shutdown
signals every slot and waits for all cleanup before closing the store. The
standalone simulation worker retains one slot. Regression coverage requires both
overlapping real-process fixtures and a third queued run at the concurrency limit.

Desktop hardening keeps all fetched events for each loaded conversation turn in
memory, with 500 visible events per turn page and explicit earlier/later controls.
Polling preserves an
older page until the user returns to the latest events. Workspace creation shares
the existing mutation lock, including native-dialog cancellation and refresh.
Renderer regressions cover duplicate synthetic clicks and access to both ends of
a transcript longer than one page.

<a name="agent-process-reconciliation-after-a-service-crash-in-development"></a>

### Agent process reconciliation after a service crash

Acceptance against main `97b2489`, 26 November 2026:

1. Before delivering the task, the desktop service records the spawned CLI's
   process group under the current run lease, with the service instance and
   the operating system boot identity. On Linux the identity also includes the
   PID namespace. A launch interrupted before recording has no recovery proof.
2. After restarting the service, the developer can check the interrupted turn.
   The new exclusive service owner probes the original group on the same boot.
   Only a kernel report that the entire group is absent allows the run to
   become failed. That transition and its reason are recorded together. The
   developer may then submit a new task. Inspection never retries the task.
3. A surviving group (including children of an exited leader), a reused group
   number, an unavailable identity, a different boot or an inspection error
   keeps the workspace blocked. Historical runs without an identity and command
   jobs remain blocked. The probe delivers no signal and accepts no PID or
   evidence from the client.
4. The desktop explains the boundary before the action. Processes that left
   the agent's group require separate inspection. A note, polling and
   reconnecting cannot release the workspace. A service-kill fixture must
   exercise both blocked and released outcomes using independent processes.

On 26 November 2026, a macOS service-crash fixture at development commit
`e61a75f` killed the desktop service while two fixture CLIs were running in
separate worktrees. The replacement service refused recovery while the first
leader lived and again while a child alone kept its group alive. After both
exited, the explicit check closed that run as failed. A new task completed
while the other workspace stayed blocked. This exercises a real service
restart with fixture agents. It establishes no recovery across a machine
reboot or for descendants that leave the group.

### Cancellation regression acceptance

Implemented in main `88ea2e9`; acceptance recorded against main `527babe` on
10 November 2026. Repeated local
process fixtures on macOS reproduced a transient `EPERM` from a process-group
liveness probe during termination, followed by `ESRCH` on a fresh probe. The
baseline treats the transient error as unconfirmed cleanup and blocks the
workspace. This can affect cancellation before the CLI emits its first event.
Apple's [process-group signal implementation](https://github.com/apple-oss-distributions/xnu/blob/main/bsd/kern/kern_sig.c)
can return `EPERM` when a group exists but has no eligible signal recipients.

Acceptance for the follow-up:

1. The live supervisor retries a group probe or termination signal after
   `EPERM` at most three times, with a 25 ms delay between attempts. No other
   error is retried. `ESRCH` still confirms that the group is absent.
2. A successful signal is not itself proof of quiescence. Cancellation still
   inspects the whole group, distinguishes zombies and escalates for surviving
   descendants. Persistent permission denial or failed inspection remains
   `needs_attention`; no failure is silently treated as a stopped process.
3. Deterministic regressions cover transient denial while a process remains
   live, denial of a termination signal, and denial followed by confirmed
   absence. The existing persistent-denial and resistant-descendant cases must
   continue passing. Native fixture repetition exercises the actual exit race
   without calling a model.
4. This does not reconcile previously blocked runs or recover ownership after a
   service restart. Real-CLI cancellation requires separate walkthrough evidence;
   automated fixtures alone do not meet it.

### Development walkthrough evidence

Recorded 10 November 2026, based on main `527babe2fed094f5f4b975fc76e375f0f235fd42`
plus the cancellation implementation committed as
`87011a2cd774fd4cb06482246cd361818a6ea0a2`. The manual run exercised that
supervisor implementation before the unrelated failure-summary correction from
main `dfb78a2` was integrated for automated checks. The cancellation correction
is integrated in main `88ea2e90727d6694654282ff8cf4c3939c3143c1`. Integration
review on 10 November 2026 confirmed that `src/process-group.ts` and
`tests/process-group.test.ts` match the recorded implementation at `87011a2`
exactly. The recorded cases below and the integrated defect corrections satisfy
work-queue item 1. This is an integration review of existing walkthrough evidence,
not a new manual run against the combined revision.

The manual desktop walkthrough used the signed-in official Claude Code CLI
2.1.322 on macOS. Saved execution events and a separate read-only inspection of
the worktrees establish the following:

| Case                      | Observed result                                                                                                                                                                                                                                                                                                                              |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Edits only                | A real task added a linked-worktree regression test. Argent recorded one changed file and no test evidence.                                                                                                                                                                                                                                  |
| Full access and follow-up | The same conversation resumed, ran commands and completed with the same diff hash. The agent reported passing repository checks; Argent correctly retained `tested: false`, because those are not trusted checks run by Argent.                                                                                                              |
| Permission denial         | A command requiring approval was denied in edits-only mode. The transcript identified the denial; the agent's successful conversational exit did not turn it into test evidence.                                                                                                                                                             |
| Cancellation              | With the supervisor correction, a foreground command was dispatched, cancellation was requested, and the persisted outcome became `cancelled` about 1.2 seconds later. No completion record was created. A subsequent task resumed the conversation successfully.                                                                            |
| Parallel workspaces       | Two full-access runs overlapped for approximately 126 seconds and both completed. Separate worktrees contained the same marker filename with distinct contents, `A` and `B`; each had exactly one untracked file and no tracked changes. Their independent version-2 worktree records had distinct diff hashes and remained `tested: false`. |

The cancellation and parallel cases used Haiku with low effort through a local
CLI launch override. This is test configuration, not an implemented model picker;
Argent's normal agent-selection and model-selection scope is unchanged.

Defects and limits:

- Early cancellation exposed transient process-group permission errors. The
  correction passed the real cancellation case above, deterministic regression
  tests, repeated native fixtures and the native smoke test. The original
  uncertain run remains blocked; no historical state was cleared.
- Provider quota failures surfaced a contradictory failure summary containing
  both an unsuccessful exit and the word "success". This defect was corrected
  separately in main `dfb78a2`.
  That correction has automated coverage, but was not part of the manual runs
  recorded here; quota refusal is not itself evidence of an Argent execution retry.
- Selecting a directory containing repositories, rather than a Git checkout,
  correctly failed validation. Model/effort controls and repository/workspace
  removal were unavailable during the walkthrough; the existing milestone scope
  is unchanged.
- This exercise does not verify durable process reconciliation, trusted checks,
  draft pull requests, archiving, signed distribution or the complete L1 exit.
  The next step is L1.3, the changes panel, as ordered in the work queue.

### Hardening evidence

Recorded 9 November 2026 at `8183ff8`, after integrating main `e1e7ce3`:
`npm run check` passes strict types, formatting and the complete suite. Real
temporary Git repositories and fake CLI processes exercise resistant descendants,
early-reader failures, uncertain cleanup, service death, bounded parallel runs,
unsafe filters/submodules, malformed output and content-bound evidence. Compiled
renderer tests cover retained history, keyboard paging, duplicate creation and
the blocked real-run recovery flow. The native Electron smoke passes the
restyled desktop, local fixture execution, cancellation and service reconnection.

These tests call no model. They do not establish recovery of a process that
escaped its original group, durable reconciliation after a hard service crash,
an immutable filesystem snapshot or production sandbox isolation. A real CLI
walkthrough remains required before claiming the complete local MVP exit gate.
