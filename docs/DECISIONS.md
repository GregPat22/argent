# Decision register

**Accepted** means a product or engineering requirement; **provisional** means a
recommendation that still needs a practical check. Neither label proves that a
capability is implemented: see the [README](../README.md#what-works-today) for
what works today and the [roadmap](../ROADMAP.md) for sequencing.

Dated entries record the decision and evidence available at that revision.
The November 2026 interface decisions cover [launching on the welcome screen](specs/0015-desktop-restyle.md#launch-opens-on-the-welcome-screen-in-development),
[first-message drafting and recovery](specs/0015-desktop-restyle.md#desktop-usability-refinements-in-development)
and website copy and motion (spec 0016, now kept with the website's source).

| Decision                                                                | Status                                                                                                                                                                                                    | Rationale and consequence                                                                                                                                                                                                                         | Revisit or completion evidence                                                                                                             |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Argent is desktop-first, downloaded from a website                      | Accepted product requirement                                                                                                                                                                              | The installed app is the primary interface. Browser access may complement it later.                                                                                                                                                               | Local package and hands-on desktop checks; signing, notarization and public distribution are separate.                                     |
| Cloud execution is foundational                                         | Accepted product requirement; sequenced after L1 and after a remote host the developer owns                                                                                                               | A developer can close the client and reconnect elsewhere. Desktop delivery does not move remote execution into the client.                                                                                                                        | A real remotely hosted worker, an isolated persistent workspace and disconnect/reconnect evidence.                                         |
| Evidence Argent collects itself is the reason the product exists        | Accepted 10 November 2026                                                                                                                                                                                 | Running agents side by side in separate branches is common; proof of what they did is not. Parallel workspaces and several agents are the means.                                                                                                  | Checks recorded for the exact commit (L1.4) and the evidence record on the pull request (L1.5). Revisit if users do not value it.          |
| Enforceable project rules with evidence, for several agents             | Accepted 14 November 2026; extends the proof-first decision                                                                                                                                               | The goal is the easiest open-source environment for running several coding agents under consistent, enforceable project rules, with evidence of completion Argent collects itself. Rules are named by what enforces them.                         | L1.4 delivers the first check and gate. Further rule types after the release. Revisit if the maintainers' own use does not bear it out.    |
| A report of whether a commit changed what judges it                     | Retained after the real-task trial on 21 November 2026; work-queue item 4 complete                                                                                                                        | Commands read at the base commit fix which commands run, not what they do: scripts, tests and dependencies come from the candidate commit. Argent reports those changes before consent and records their count with new check results.            | [Spec 0018](specs/0018-judging-changes-report.md#real-task-trial) records both candidate reviews and the decision to keep the report.      |
| Review by exception                                                     | Accepted 27 November 2026 as planned work after the first public release; built alongside the release since 29 November; kept after its trial on 5 December, and ships with the release                   | Each workspace already carries evidence Argent collected for its exact commit. One list says which need a person and why, so attention goes only where a decision is needed. It precedes checked links because links add parallel work to review. | Its own spec, and a security review for anything that starts a process. Kept only if the maintainers keep using it on this repository.     |
| Checked links between workspaces (L2)                                   | Accepted 14 November 2026 as a planned experiment; placed ahead of Codex the same day; after review by exception since 27 November; after Codex since 5 December                                          | Worktrees keep changes apart but do not make them fit. Argent warns on overlapping paths and runs the approved tests on a trial merge of two exact commits. A link grants no access and carries no messages between agents.                       | Its own spec and security review. Kept only if the maintainers keep using it on this repository.                                           |
| The maintainers' daily use decides what stays                           | Accepted 14 November 2026                                                                                                                                                                                 | Argent is built first for its maintainers' work on this repository. No outside research step gates the work queue.                                                                                                                                | A recorded outcome for each experiment: kept, changed or removed.                                                                          |
| Codex joins Claude Code before the first public release                 | Accepted 10 November 2026 (was both agents inside the local MVP); Codex followed checked links from 14 November; the first update after the release since 5 December; before the release since 8 December | A release people can use sooner, with the agent the maintainers use daily. The adapter boundary makes Codex an addition, not a redesign.                                                                                                          | L1 exit evidence without Codex; L1.6 keeps its own two-agent evidence.                                                                     |
| A remote host the developer owns before a managed cloud                 | Accepted 10 November 2026                                                                                                                                                                                 | Work that continues with the laptop closed needs no hosted service of ours: the same API and worker run on the developer's own machine. A managed cloud becomes an optional convenience on the same core.                                         | Its own spec and security review: authenticated, encrypted transport and never a raw exposed service.                                      |
| Local MVP before cloud workspaces                                       | Accepted 7 November 2026                                                                                                                                                                                  | Real agents in local worktrees are the shortest path to a usable product and exercise the contracts cloud needs. Not a sandbox.                                                                                                                   | [Spec 0013](specs/0013-local-mvp.md) exit evidence; revisit if local execution blocks the cloud design.                                    |
| Open-source, independently usable core                                  | Accepted product requirement                                                                                                                                                                              | Self-hosting and model/provider independence are part of the product, not a lesser mode.                                                                                                                                                          | Self-hosted control-plane instructions and a separately verified isolation runtime.                                                        |
| MIT license                                                             | Accepted                                                                                                                                                                                                  | Broad adoption and commercial use; competing commercial forks are accepted as a consequence.                                                                                                                                                      | Review licensing and attribution before importing upstream code or adding modules.                                                         |
| One TypeScript package with separate boundaries                         | Implemented                                                                                                                                                                                               | API, persistence, worker and adapters stay distinct without empty packages.                                                                                                                                                                       | Split only when real deployment or ownership boundaries justify it.                                                                        |
| SQLite for one trusted local host                                       | Implemented                                                                                                                                                                                               | Proves durability without provisioning a database. Never on a network filesystem.                                                                                                                                                                 | Move to PostgreSQL before multiple control-plane hosts or managed tenancy.                                                                 |
| Atomic claims and transactional state/event writes                      | Implemented; required invariant                                                                                                                                                                           | Prevents duplicate dispatch and unrecorded transitions across processes.                                                                                                                                                                          | Keep concurrent-claim, lock-contention and crash regression tests through future adapters.                                                 |
| Unknown outcomes require reconciliation                                 | Implemented blocking behavior; accepted policy                                                                                                                                                            | Avoids silently repeating external effects. Fencing a database writer does not fence provider actions.                                                                                                                                            | Audited operator resolution and failure injection around every real external effect.                                                       |
| Independent evidence before success                                     | Simulation verification, local Git records and exact-commit checks implemented                                                                                                                            | Agent statements are not proof. A local worktree record is not a test result. Trusted checks must identify a policy and the exact commit.                                                                                                         | Trusted test artifacts, actual diff review and exact-SHA draft-PR evidence.                                                                |
| Familiar desktop layout                                                 | Accepted product requirement                                                                                                                                                                              | Developers used to multi-agent desktop tools should be able to switch with little relearning. Original code and assets only.                                                                                                                      | Observed first-use walkthroughs on real tasks; see [spec 0008](specs/0008-desktop-workspace-shell.md).                                     |
| Retain Argent's own core rather than adopt T3 Code for bounded M1a      | Decided; revisit on measured need                                                                                                                                                                         | Existing durable machinery may save effort, but adoption creates coupling and no runtime advantage was shown.                                                                                                                                     | A pinned runtime spike only if measured complexity justifies it.                                                                           |
| E2B as first cloud candidate                                            | Provisional                                                                                                                                                                                               | Its managed offering and open runtime may fit persistence and self-hosting goals.                                                                                                                                                                 | Real persistence, crash, isolation, retention, cost and cleanup contract tests.                                                            |
| Claude Code via its official CLI as first real agent, then Codex        | Accepted 7 November 2026 (was Codex first, provisional); Codex moved after the first release on 10 November                                                                                               | The maintainers use it daily, it signs in on its own and its CLI streams structured events.                                                                                                                                                       | Pinned CLI version; proven streaming, resume, cancellation and permission modes in spec 0013 tests.                                        |
| Subscription sign-in preferred; local mode uses the agent's own sign-in | Accepted direction; hosted eligibility unverified                                                                                                                                                         | Developers want to use the subscriptions they already pay for. Locally, the official CLI signs in on its own and Argent removes API-key variables; API keys remain the hosted-pilot baseline. Never a silent fallback to paid usage.              | A dated provider/deployment authentication matrix; see [spec 0006](specs/0006-portable-continuity.md) and [0013](specs/0013-local-mvp.md). |
| Clean pre-token failures are retryable                                  | Accepted; simulated                                                                                                                                                                                       | A refusal before any GitHub token request changes nothing externally, so it is shown and retried instead of locking the work.                                                                                                                     | Real GitHub App denial, missing-installation and org-approval cases surface clearly and retry.                                             |
| Repository identity is GitHub's numeric ID                              | Implemented in simulation                                                                                                                                                                                 | Owner/name changes on rename or transfer, so token scope pins only the ID the authority returned.                                                                                                                                                 | Real GitHub App tokens for a renamed and a transferred test repository.                                                                    |
| Finite repair attempts and human merge authority                        | Accepted MVP policy                                                                                                                                                                                       | Bounds autonomous loops and keeps humans in control of integration.                                                                                                                                                                               | M1 permits at most one repair attempt; merges always need a separate human decision.                                                       |

## Choices deliberately left open

- Whether a later milestone warrants T3 Code or another foundation, after a
  measured runtime spike.
- Cross-platform desktop releases and automatic updates (the prototype uses
  Electron 45.2.3 on macOS). The first release is a signed and notarized macOS
  build for Apple silicon.
- The cloud region, resource shape, account, quotas and budget.
- Remote authentication, tenant authorization, secrets brokering and recovery UX.
- Evidence retention, artifact access, backup/restore and deletion policies.
- The format, review and trust model of shared rule sets. Nothing is built or
  scheduled.
- **Sandboxed local execution — possible future development, not scheduled.**
  Whether agents and repository commands (including setup and tests) should run
  within an enforced boundary for filesystem, credential and network access.
  Revisit when evidence from users and actual workflows identifies a concrete
  problem worth solving; do not start extra implementation or an extensive
  research effort in advance of that evidence. A later evaluation should check
  whether ordinary development still works while deliberately disallowed access
  is blocked, and assess sign-in compatibility and usability. No isolation
  technology is selected. This open question adds no release requirement and
  changes no milestone order or accepted security policy. Local execution
  remains [unsandboxed](specs/0013-local-mvp.md#security-model); separate worktrees
  and Electron's renderer sandbox do not isolate agent or check execution.

Do not turn an open choice into an implied commitment in product copy or code.
Record the reason and evidence here when a choice is resolved.

## Engineering decisions

### Codex is complete, and a closed window still notifies — 2 January 2027

Accepted by the maintainers.

- **Work-queue item 12 is complete.** One real task with each agent is
  [recorded and compared](specs/0013-local-mvp.md#what-the-two-tasks-show-together).
  Codex is no longer labelled in development. Its limit stays stated: in Edits
  only it can apply patches but cannot read files. Item 15 is next.
- **Argent also notifies with its window closed.** On macOS the app keeps
  running without a window, and an agent waiting for permission was then
  silent. The app now takes the window's own readings until one opens, under
  the same [notification rule](specs/0020-cockpit.md#diff-feedback-and-desktop-notifications).
  It reads only the local service, never a repository. After Quit there are no
  notifications.

### Desktop permission and rename regressions (in development) — 21 December 2026

The [composer checks](specs/0015-desktop-restyle.md#first-message-and-permission-recovery-in-development)
cover the first Codex message and distinguish retrying an uncertain send
from editing after a rejection. Full access remains a one-message choice.
The [rename checks](specs/0021-local-workspace-lifecycle.md#rename-corrections-in-development)
apply the existing name limit consistently across the desktop and storage.
The agent tools and the archive and restore rules stay unchanged.

### Codex versions newer than the checked one are refused — 20 December 2026

Accepted by the maintainers. Edits only for Codex relies on a list of CLI
features Argent turns off, and a new Codex version can add tools that the
list does not cover: 0.179.0 added goal tracking and image generation. The
adapter therefore accepts only versions from the oldest to the newest whose
Edits only tools have been checked, and refuses a newer one with a message
that names the checked range. The cost is that Codex stops working in
Argent after an update until that version has been checked and the upper
bound raised. Whether to turn off the goal and image-generation tools stays
open. See the [L1.6 specification](specs/0013-local-mvp.md#execution-and-limits).

### Editing roadmap points (proposal) — 18 December 2026

[Proposal 0022](specs/0022-roadmap-editing.md) explores edits to the chosen
file in a local worktree. The existing card reads a shortened view based
on a recorded commit. Saving from that view could discard newer edits or
truncated text. File identity, lossless editing and concurrent writes need
review before a write operation can be accepted. The existing read contract
and release sequence stand.

### Archived workspaces stay in the sidebar — 22 December 2026

Accepted by the maintainers. Archived work that leaves the sidebar looks lost,
so a confirmed archive stays under its repository, in an
[Archived group](specs/0021-local-workspace-lifecycle.md#archived-workspaces-stay-in-the-sidebar)
that is open by default. Its conversation stays readable and Restore is on the
row and in the conversation. This replaces the move to Settings of 18 December.
Archive is still the only removal, and Argent never deletes a branch.

### Desktop navigation and activity (in development) — 18 December 2026

The [cockpit revision](specs/0020-cockpit.md#desktop-interaction-revision-in-development)
keeps the end-of-turn record and removes the Next recommendation. The number
of files changed against the base cannot tell a reviewer what is staged.
Keep the commit action in the workspace menu and leave recovery with the
affected record. Show the latest agent comment beside a folded activity log.
The plan and worktrees share a map with distinct sources. Expanding Changed
files there requests the same reading as expanding Changes in the column.

This entry also moved archived workspaces into Settings, which the
[22 December entry](#archived-workspaces-stay-in-the-sidebar--22-december-2026)
reverses. The archive, restore, consent and local execution
contracts remain unchanged.

### Message permissions in the composer — 18 December 2026

In development. The [permission picker](specs/0015-desktop-restyle.md#message-permissions-in-development)
shows the scope of Full access on every selection. An earlier confirmation
in a workspace no longer turns the next click into an immediate grant.
This revises the first-use interaction from 7 November. A new message
still starts with Edits only.

The [desktop Claude Code integration](specs/0013-local-mvp.md#claude-code-permission-requests-in-development)
will pause on a live Bash permission request instead of automatically denying
it. This lets a developer start a preview without resubmitting the task.
Deny covers that request. Allow grants Full access for the rest of the
message, including later commands outside the worktree. The original
deadline still applies. No grant survives into the next message and
ordinary assistant text cannot request access. Other tools requiring
approval remain denied in Edits only. Codex retains its separate controls.

### Removing a workspace is Archive, then Restore — 12 December 2026

Accepted by the maintainers. It revises the removal part of the
[5 December entry](#the-first-release-and-the-order-after-it--5-december-2026).

- **Archive is the only removal.** It removes the worktree, keeps the branch
  and the conversation, and moves the entry into its repository's folded
  Archived group. **Restore** brings the same entry back on its kept branch
  with its conversation. There is no separate Delete, and Argent never
  deletes a branch it created; a person can delete one with Git.
- **Both are one obvious action.** They are in the workspace menu and on a
  right-click on the workspace in the sidebar. Restore asks no
  confirmation because it removes nothing; it refuses, changing nothing,
  when the branch or repository no longer match the archive.
- The security review planned for branch deletion is replaced by one for
  Restore. The [workspace lifecycle spec](specs/0021-local-workspace-lifecycle.md)
  records the criteria and evidence.

### The order before the release and its go-ahead — 8 December 2026

Accepted by the maintainers. It revises the order in the
[5 December entry](#the-first-release-and-the-order-after-it--5-december-2026)
and settles its open points. The [work queue](../ROADMAP.md#work-queue) gives
the order.

- **The release starts on the maintainers' go-ahead.** Item 9 does not begin
  on its own once the items before it are done; the maintainers may add work
  first and will say when the release is ready to prepare.
- **Faster checks of this repository come first (item 18).** One check takes
  about 16.5 minutes, mostly because the tests run one after another
  ([defect T6](specs/0020-cockpit.md#trial-defect-verification)). The
  maintainers use Argent daily on this repository, so the wait matters now.
- **Codex and its models move before the release (item 12),** after faster
  checks. Readable names (15) follow and may be built alongside Codex in a
  separate worktree; shipping from Argent (16) and setting the simulations
  aside (17) come after. Checked links (11) remain after the release.
  The [L1.6 specification](specs/0013-local-mvp.md#l16-codex-and-model-choice)
  records implementation progress and the limits of the CLI trials.
- **Names are chemical elements only.** Minerals and gems are not used. The
  [workspace lifecycle spec](specs/0021-local-workspace-lifecycle.md) already
  uses chemical elements.
- **Offline history export is set aside with the simulations (item 17).** It
  exports and restores simulation history only and rejects local workspaces,
  so after item 17 it has nothing to export. No evidence yet shows that export
  is essential for a local tool: a local workspace's work stays in the
  developer's own Git repository. Real-agent history export stays a possible
  later step under [M1d](../ROADMAP.md#milestones-and-exit-evidence), to be decided on evidence.

### The website's source is maintained separately — 7 December 2026

Accepted by the maintainers. The open-source product is the desktop app and
its engine, which stay in this repository under the MIT licence. The source of
the argent.build website moves out of it, so its design work, including
licensed components that may not be redistributed, stays private. Everything
already published here keeps its licence and history.

- The artwork sources, the export recipe and the website's image exports move
  to [`brand/`](../brand/README.md), because the desktop app is built from
  them. The static download preview moves to `scripts/download-preview/`.
- The website keeps the same rules: its claims must match `main`
  ([AGENTS.md section 2](../AGENTS.md#2-every-claim-must-match-the-code)), and
  its copy runs the same public-content checks. Specs 0016 and 0017 move with
  it.
- This repository's CI no longer builds the website; the website runs its own
  checks before each deployment.

### The first release and the order after it — 5 December 2026

Accepted by the maintainers after the
[real-work trial](specs/0020-cockpit.md#real-work-trial-5-december-2026) of
review by exception. The work queue in the [roadmap](../ROADMAP.md#work-queue)
gives the order; an item's number is its name, not its place.

- **Review by exception stays.** It is how Argent presents work, and it ships
  with the first release. Item 10 is complete; the trial's defects are item 14
  and are fixed before the release. The [trial defect verification](specs/0020-cockpit.md#trial-defect-verification)
  records the results and limits of the follow-up.
- **The first release waits for four items** (revised 8 December: [six items and the maintainers' go-ahead](#the-order-before-the-release-and-its-go-ahead--8-december-2026)): the trial defects (14);
  readable workspace names and removal (15); shipping from Argent (16), from
  commit to merge and clean-up without leaving the desktop; and the simulated
  cloud work set aside (17). Item 17 removes the simulations from the
  desktop, the website and the default check; their code stays in the
  repository for the remote host and cloud milestones. The release itself (9)
  adds a notice when a newer release exists: it links to that release and
  installs nothing.
- **Readable names.** A new workspace takes a name from a fixed list of
  chemical elements (settled 8 December), with a mark drawn from the name, such as an
  element's symbol; a person can rename it. **Archive** moves a workspace into
  a folded group; **Delete** removes its worktree, its branch and its entry,
  and first names any commits not merged into the base (revised 12 December:
  [no separate Delete; Archive, then Restore](#removing-a-workspace-is-archive-then-restore--12-december-2026)).
- **Merging what was checked.** Argent merges only the commit shown in the
  confirmation, so GitHub refuses the merge if the pull request changed after
  the person reviewed it. A missing, failed or stale check for that commit is a
  warning with its context and needs a separate confirmation. It is a check,
  not a gate: the person keeps the authority to merge, and nothing merges on
  its own.
- **Codex before checked links.** Codex and its models are the first update
  after the release (revised 8 December: [before the release](#the-order-before-the-release-and-its-go-ahead--8-december-2026)): each workspace chooses Claude Code or Codex, and each run
  a model that agent offers. Argent still never routes or proxies models.
  Checked links (L2) follow Codex; Cursor and OpenCode come later.
- **A terminal in each workspace, later.** A terminal panel that opens the
  developer's own shell in the workspace's worktree, as other agent
  development environments offer, is planned after the release, with its own
  spec and security review. It runs as the developer and is not a sandbox;
  what runs there is not evidence, and Argent's own processes still never use
  a shell string.
- **Turns do not wait behind checks.** The trial showed a turn queued behind
  two checks; both kinds of work stay bounded, and a turn starts while checks
  run (defect T1).

Where the entries below place Codex after checked links, or call review by
exception the first update after the release, this entry supersedes that
order; their content is otherwise unchanged.

### Claude Code model and effort in the composer — 3 December 2026

Develop the Claude Code controls alongside diff-line drafts and attention
notifications. The first message and each follow-up can request a model and
effort through the official CLI. The stored request and the CLI's observed
model are separate records. This brings forward the Claude-only part of model
choice. Codex and its model picker then followed checked links (revised
5 December 2026: [Codex comes first](#the-first-release-and-the-order-after-it--5-december-2026)). See the
[acceptance criteria](specs/0013-local-mvp.md#claude-code-chat-controls).
The source build at `93a79af` (3 December 2026) includes these controls and
the cockpit interactions. Desktop and adapter fixtures exercise the request path.
The [composer refinement](specs/0015-desktop-restyle.md#dashboard-and-model-choice-acceptance-in-development)
of 16 December 2026 is in development. Use a single picker with native radio
groups for workspace agent, model and effort. Keep the workspace agent fixed
after creation. Replace manual model entry in the desktop with suggestions
from recent local CLI catalogs and documented choices when unavailable.
Only the CLI determines access. Allow Codex to receive a single-agent effort
request through its own configuration flag. Preserve the existing permission
mode, deadline, retry identity and separate record of observed model metadata.

The [real-work trial](specs/0020-cockpit.md#real-work-trial-5-december-2026) ran on 5 December 2026.

### Review by exception built alongside the first release — 29 November 2026

Accepted. Work-queue item 10, review by exception, is built now, alongside the
first public release (item 9), instead of waiting for it. Its interface,
[spec 0020](specs/0020-cockpit.md), arrives in the reviewed steps of the
spec's delivery plan, and each step may merge before the release once it is
reviewed. Release work keeps its priority and is not delayed for it, and no
other item moves ahead of the release.

What a release contains is described as it is. Review by exception remains the
first update after the release; if a step that adds a capability merges
before the release is cut, the README, the website and the roadmap say so in
the same change. The 27 November entries below keep their content; only their
timing changes.

### How review by exception is presented — 27 November 2026

Accepted as the planned interface of review by exception (work-queue item 10),
after the first public release (built alongside it since
[29 November 2026](#review-by-exception-built-alongside-the-first-release--29-november-2026)). The layout stays still; the content follows
the work. Every line comes from a record Argent holds and changes when Argent
records something new: a turn ends, a check moves, a commit is recorded, a
draft opens or a workspace is selected. Changes and check freshness are still
read only on request, as spec 0013 requires.

- **Cards beside the conversation**: workspace, evidence for the exact commit,
  changes, pull request, the other workspaces in order of who needs a person,
  and rules. The conversation stays in the centre. A card collapses to one
  line when it has nothing true to add, and planned features are not shown.
- **One-line progress** for each phase of a turn, expandable into the steps,
  with counts taken from Argent's records, never from the agent's prose.
- **Rules named in plain words**, as a trial to be kept or changed after use:
  _told to the agent_ (Argent cannot tell whether it was followed), _checked by
  Argent_, _blocks a step_ (today, commands wait for consent to the exact
  commit; nothing yet blocks a draft pull request) and _stops edits_ (no:
  local execution is not a sandbox).
- **A living view of the project**: its branches, the paths each workspace
  changed, its rules and documents the developer chooses in the repository.
  Document text is untrusted repository content: shown as text, never run or
  followed by Argent. The warning when two workspaces changed the same paths
  remains checked links (L2).
- **An optional minimal view**: the developer may collapse the sidebar to a
  narrow rail.

Item 10's own spec carries the acceptance criteria; anything that reads new
repository content gets a security review.

**Refined on 28 November 2026** in [spec 0020](specs/0020-cockpit.md). The
default cards are, in order, a roadmap (one document the developer chooses,
shown as written), changes, evidence and the pull request, each folded to one
line; the other workspaces appear in a last card only while one needs the
person, so its arrival moves nothing above it. Workspace details (worktree,
base, head, mode and "not a sandbox") open from the branch in the header
instead of a card. The composer keeps "Runs as you · not a sandbox" beside its
key hints, a shorter form of today's sentence, always in view when work is
sent. The rules card, with its trial labels, waits for a later
library of optional cards; cards are not configurable yet. The sidebar lists
every workspace with its reason, which with the changes and roadmap cards
forms the living view of the project. When a passed check matches the latest
reading, the evidence card carries the assay hallmark; it wears when the
workspace moves on and is absent otherwise. The sidebar, header and card
column float over an engraved rendering of Argent's turned-silver texture,
whose light reports state: a sheen while the workspace in view works, a warm
tint when another needs the person, stillness otherwise. While an agent turn
runs in the workspace, the latest check outcome is shown without green, in the
evidence card and on the header's Checks button alike, until the reading at
turn end; this tightens the
[check status at a glance](#check-status-at-a-glance-in-the-desktop-in-development--25-november-2026).

### Review by exception before checked links — 27 November 2026

Accepted as planned work (built alongside the release since
[29 November 2026](#review-by-exception-built-alongside-the-first-release--29-november-2026)). After the first public release, the first update is
to gather the evidence Argent already records into one list of every
workspace: ready for a decision, needs a person (with the reason) or still
working. A reason opens the changed file it concerns. A comment on a diff line
becomes a drafted next instruction that carries the commit, file and line; only
the person sends it. System notifications are limited to work that needs a
person, and each finished turn ends with Argent's record for that commit and the
next step. Check progress updates on its own; changes and check freshness are
still read only on request, as spec 0013 requires. The familiar layout stays:
the conversation remains in the centre. Checked links and Codex keep their
content and their order after it.

Three boundaries come with it:

1. **No model interprets an agent's message.** Reading "all tests pass" with a
   model would replace one unverified statement with another. Argent is to show
   its own records beside the message, including what it has not recorded, such
   as no test result for the current commit.
2. **Links go to files, not lines.** An agent can change files through shell
   commands, generators or formatters, so attributing a single line to a step
   of the transcript would claim more than Argent observed.
3. **No automatic check runs until checks run in isolation.** An empty
   judging-changes report covers recognised changes to tests, commands and
   dependencies; the approved commands still execute the candidate's code. In
   Edits only, running them without consent would turn that mode into
   execution. Consent to the exact commit stays a separate action.

An experiment follows checked links and Codex: running the base commit's
recognised test files against the candidate's code, reported as a signal beside
the normal result and never as a gate. Both the update and the experiment have
their own acceptance contracts and are kept only if the maintainers keep using
them. See the [work queue](../ROADMAP.md#work-queue), items 10 and 13.

### First-run CLI guidance — 26 November 2026

Implemented in main `9776992`. The desktop service checks the CLI before it accepts a new local submission.
The CLI reports its own sign-in status. Argent retains only the accepted task
and returns fixed instructions for a refusal. An idempotent retry reads the
original receipt even if the developer has since signed out. See the
[readiness criteria](specs/0013-local-mvp.md#desktop-cli-readiness-before-submission).

### Interrupted agent process groups — 26 November 2026

Implemented in main `9776992`. The desktop recovery action checks the process group recorded before task
delivery. A replacement service can close the interrupted run as failed when
the kernel confirms group absence within the original boot and PID namespace.
Missing evidence keeps the workspace blocked. The service sends no termination
signal and records no successful task outcome. See the
[crash recovery criteria](specs/0013-local-mvp.md#agent-process-reconciliation-after-a-service-crash).

### Changes docked beside the conversation (in development) — 25 November 2026

Changes is a panel on the right of the conversation instead of a modal
dialog, so the diff stays in view while you write to the agent. The Changes
button opens and closes it. While it is open, it reads when another
workspace is selected, after reconnecting and once when an agent turn ends,
keeping the selected file and its scroll position; it does not read while the
agent works, and polling, selecting a file or a closed panel never reads.
Each reading remains a live observation, not a test result. On narrow windows
the panel covers the conversation and a click beside it closes it. This
amends items 1 and 2 of the desktop changes acceptance in spec 0013; the
service and the bridge are unchanged. See the
[acceptance criteria](specs/0015-desktop-restyle.md#step-8-changes-docked-beside-the-conversation).

### Check status at a glance in the desktop (in development) — 25 November 2026

The Checks dialog no longer reads only on opening and Refresh. The header's
Checks button shows the latest check: green only when it passed and matches
the current reading, the fault colour when it failed and matches, the running
colour while queued or running, and silver otherwise. It reads when a
workspace opens, after reconnecting and when an agent turn ends. Queued,
running and cancelling work is read again every three seconds, in the badge
and in the open dialog, until it ends; while work is active the service
reports the result as stale without reviewing the files, so these readings
stay cheap. A finished check gets one complete reading. Freshness remains a
point-in-time observation: there is no filesystem watcher and no timer
re-reviews a finished result, so an edit after the last reading shows only on
the next one. Only Run checks queues work. This amends item 6 of the local
check contract in spec 0013; the service is unchanged. A walkthrough had
found that check progress and freshness required manual refreshes. See the
[acceptance criteria](specs/0015-desktop-restyle.md#step-7-check-status-at-a-glance).

### Agent replies as Markdown in the desktop (in development) — 25 November 2026

What Claude Code says at the end of a turn is shown as Markdown, the format
it writes in: headings, lists, emphasis, inline and fenced code, quotes, rules
and tables. A small parser in the renderer, without a dependency, chooses
which of Argent's own elements hold the text; every character of the reply
still reaches the page through `textContent`, so HTML in a reply stays
literal. Links and images never navigate or load: their address is shown as
text beside the label. Long paragraphs keep their text without inline
formatting. The live step list and the raw record still show the text as
recorded. See the
[acceptance criteria](specs/0015-desktop-restyle.md#step-6-agent-replies-as-markdown).

### Readable diffs in the desktop changes panel (in development) — 24 November 2026

The service keeps its accepted whole-file replacement hunks: they stay
bounded, dependency-free and unchanged. The desktop changes panel now shows
which lines changed by comparing the two complete copies each hunk already
contains, with three lines of context and longer unchanged runs folded behind
a control that restores them in place. Every line the service returned
remains reachable. The comparison is bounded: a small gap is compared
exactly, a large one is split at lines that occur once on each side, and a
large gap without such a line stays removed and re-added with a visible
note. Line counts follow the readable diff. This changes display only; no
service contract, consent review, evidence record or security boundary
changes. A walkthrough had found a one-line addition inside two full copies
of a file. See the
[acceptance criteria](specs/0015-desktop-restyle.md#step-3-changes-viewer).

### A separate GitHub-only publisher — 22 November 2026

Accepted for L1.5. Local inspection and checks keep their transport-denied Git
helper. Only the local desktop service can enable the publisher. Its review
binds the destination name, both refs and commit IDs, the title and the
complete evidence body. Remote access begins with explicit confirmation.
GitHub's repository ID is first observed at that point and checked throughout
the operation. Create-only ref publication prevents replacing an existing
remote branch. GitHub can independently move the base or rename a repository
between calls. The service checks both refs and the draft before recording a URL.
The [authenticated walkthrough](specs/0013-local-mvp.md#authenticated-draft-publication)
verified the reviewed draft and its durable receipt at `caf87bd`. See the
[publication contract](specs/0013-local-mvp.md#github-publication-boundary).

### Draft pull request evidence preview (in development) — 22 November 2026

The [preview contract](specs/0013-local-mvp.md#draft-evidence-preview)
binds the Markdown body to the reviewed base, commit and tree. Its digest
identifies the committed change manifest. An end-of-run worktree digest can
also cover uncommitted files. A matching check identifies the consent and review
that produced it. Model information, where available, comes from the CLI's
initialization event for that session. These fields describe the run whose
completion Argent observed. Commit authorship remains a separate fact.
Opening the preview requires no GitHub access.

### Commit the reviewed Git index (in development) — 22 November 2026

Within L1.5 the [staged-commit flow](specs/0013-local-mvp.md#commit-staged-changes)
uses the exact staged tree and a user-entered identity and message. The
workspace changes panel compares working files to the workspace base and
cannot identify the staged tree. The staged review instead uses hash-verified
objects and compares with the current parent. A separate ref update requires
that parent and preserves its last known outcome across a restart.

### Local archive ownership (in development) — 22 November 2026

The [archive contract](specs/0013-local-mvp.md#local-archive-acceptance)
requires the branch to survive removal. The local service reserves a directory
when creating a workspace and binds its filesystem identity to the repository
and linked Git registration. Older rows lack this evidence. Learning an
identity at deletion time would allow a replacement directory to qualify.

The archive intent is a durable event. It and the stopped workspace state
commit together before removal. A later event records confirmation after Git
removes the registration and the branch still points to the observed commit.
A missing confirmation leaves the workspace blocked for inspection. Real
publication and a human-merged pull request have separate exit criteria.

### Local check exit evidence — 20 November 2026

The [manual desktop walkthrough](specs/0013-local-mvp.md#l14-manual-walkthrough)
at `157e0e5` meets the L1.4 exit criteria. Check results belong to the exact
commit reviewed. The separate run action has its own consent and outcome.
The walkthrough records open usability questions for design review.

### Native application icon — 18 November 2026

In development against main `cd27e1d`: apply the existing silver A identity to
the macOS application icon, using its black-background artwork. Commit the PNG
source and an editable native icon layout. Derive the ICNS from its committed
rounded, padded macOS export during packaging with macOS system tools. Set the
development Dock icon from the same source so development and installed builds
have the same mark. Packaged launches retain the native bundle icon and macOS
masking rather than overriding it with the raw PNG. This adds no dependency or execution capability; the
website and in-window transparent marks are unchanged. See the
[desktop icon contract](specs/0004-desktop-prototype.md#native-application-icon-in-development).

Appearance refinement in development, based on main `1fa3816`: keep the silver A
and native masking. A shared transparent foreground allows the system to apply
light, dark, clear and tinted materials. Ship the compiled catalog with the
classic ICNS so building the app does not require Icon Composer. Only the
unpackaged Dock image follows Electron’s light/dark appearance directly.

### Run commands in a fresh checkout with separate consent — 17 November 2026

Accepted within L1.4: the deferred `run` command executes against the exact
reviewed commit in a fresh owned checkout, with approved setup first when
configured. It requires separate setup/run consent. Existing setup/test consent
never authorizes it and a run-command result never becomes test evidence.
The editable workspace is not its execution directory.

The integration is in development against main `a32048b`. Reuse the existing
bounded execution, manifest verification, exclusion, cancellation and uncertain
cleanup contracts. The initial command has the same thirty-minute limit and
counts/digests-only output record as checks; it supplies no interactive terminal,
port discovery or live-editing server. The
[acceptance contract](specs/0013-local-mvp.md#desktop-run-action-in-development)
records action isolation, backward compatibility, validation and remaining
walkthrough limits. Milestone order and the unsandboxed local security model
are unchanged; L1.4 is not marked complete.
Development implementation `d43001d`, with test-fixture correction `1713336`,
is covered by the [validation record](specs/0013-local-mvp.md#desktop-run-action-validation),
including the initial failed suite and unchanged-main comparison.

### Judging-changes report before the draft pull request — 16 November 2026

Accepted product decision. It adds one item to the order of work before the
first public release, which the entries below had left unchanged, and it moves
one planned capability forward.

**The gap.** L1.4 reads its commands from the workspace's base commit, so a
commit cannot change which commands Argent runs. It can change what they do:
the scripts those commands call, the tests themselves and the dependencies
`setup` installs all come from the candidate commit. A passed result says the
named commands passed on a known commit. It does not say whether that commit
changed what produced the pass. The complete text review shows every changed
line and does not single these out.

**The decision.** Argent will report, for the exact commit, whether it changed
what judges it, in three groups: its tests (deleted, renamed, added, modified
or newly skipped); what the approved commands run (`argent.json`, script
definitions, check configuration, workflow definitions); and its dependencies
(packages added, removed or changed, new install scripts, a package from a
URL, Git reference or local path, changed package-source settings). Argent
computes it from the committed difference with its own Git commands, without
running repository code or using the network. The report appears in the candidate
review before consent. Its count appears beside the result. The draft
pull request includes the report in its evidence record. [Spec 0018](specs/0018-judging-changes-report.md) is
the contract.

**Where it sits.** It becomes work-queue item 4: after L1.4 shows its first
passed, failed or stale result, and before the draft pull request (L1.5). The
later items move down by one, so checked links are item 10 and Codex with the
model picker item 11; their order and conditions are otherwise unchanged. The
first implementation covers npm, JavaScript and TypeScript, which this
repository uses; anything else is shown as not checkable. A detailed
acceptance contract and a dedicated security review come before any code,
because the report parses untrusted repository content before consent.

**What it revises.** The 10 November entry listed "reporting when the tests
that judge a change were removed or skipped" as work after the release, under
evidence that travels. That part moves here and widens to scripts,
configuration and dependencies. The rest of that roadmap row stays after the
release: an evidence record that can be checked again without the app, and a
second agent's review recorded as a review.

**How it is described.** As a check Argent runs itself and, through consent, a
gate. It is not a prevention control, not a security scan and not a claim that
an agent cheated: adding a dependency or rewriting a test is often the task.
This keeps the 14 November wording that a check is not presented as a way to
catch a dishonest agent. A group Argent cannot read is shown as not checkable,
never as unchanged. Local execution is still not a sandbox, and the report
sees only what was committed.

The [candidate test-path contract](specs/0018-judging-changes-report.md#candidate-test-paths-in-development)
records the first increment in development and its pre-implementation security
review against `02480d0` on 20 November 2026. Test-path evidence at
`00ef222` and the subsequent [command configuration and workflow path contract](specs/0018-judging-changes-report.md#command-configuration-and-workflow-paths-in-development)
are recorded in spec 0018. The [result-count contract](specs/0018-judging-changes-report.md#result-count-in-development)
ties the count to the same consent and freshness as the check. The real-task trial and retention decision are recorded below. The [npm script contract](specs/0018-judging-changes-report.md#npm-script-definitions-in-development)
records the parsing limits and the unsummarised-file fallback. The
[skip-marker contract](specs/0018-judging-changes-report.md#newly-introduced-test-skip-markers-in-development)
defines which textual declarations the report compares. The [npm lockfile
contract](specs/0018-judging-changes-report.md#npm-lockfile-package-versions-in-development)
compares installations by their location in each committed lockfile. Its
[install-script contract](specs/0018-judging-changes-report.md#newly-declared-install-scripts-in-development)
uses the declaration in npm's lock metadata. The [resolved-source contract](specs/0018-judging-changes-report.md#resolved-package-sources-in-development)
shows category changes without copying the package address into the report.
The [native report fixture](specs/0018-judging-changes-report.md#native-report-across-all-three-groups-in-development)
ties entries in all three groups to the displayed result count. Cumulative
review at `fe3acf2` identified the [exact-rename validation requirement](specs/0018-judging-changes-report.md#exact-rename-validation-at-the-desktop-bridge-in-development)
for a moved finding. The [review deadline contract](specs/0018-judging-changes-report.md#deadline-during-report-construction-in-development)
covers the final synchronous report computation before consent. The
[local source path contract](specs/0018-judging-changes-report.md#windows-package-source-paths-in-development)
also covers Windows path spellings in committed lockfiles. The [GitHub
shorthand contract](specs/0018-judging-changes-report.md#github-package-source-shorthand-in-development)
identifies bare owner and repository references. The
[committed npm settings contract](specs/0018-judging-changes-report.md#committed-npm-registry-settings-in-development)
covers registry assignments in pinned project configuration. The report
compares values privately and displays setting names and change kinds.
The [real-task trial](specs/0018-judging-changes-report.md#real-task-trial)
at `936ac39` on 21 November 2026 recorded zero findings for a documentation
edit and one modified test path for a renderer regression. Keep the report in
the local MVP. The L1.5 evidence record carries it into the GitHub draft.

**Not decided.** Further package managers and languages, whether a repository
may declare its own test paths, and whether a later version compares how many
tests ran on the base commit. No vulnerability scanner or integration with one
is planned here.

### Human-triggered desktop merge: design pending — 15 November 2026

Accepted as a design requirement: a person should be able to explicitly merge
a pull request from Argent. The interaction and workflow are not decided.
Design review must connect review, check evidence, PR creation, merge and archive
without implying that one action authorizes another. Automatic merging remains
out of scope.

The [design todo](specs/0013-local-mvp.md#human-triggered-merge-design-todo)
records the open UX, confirmation, merge-strategy and recovery questions.
Scheduling remains open; the numbered work queue and L1.5 exit criteria are
unchanged. (Scheduled 5 December 2026 as work-queue item 16, before the first
release; see [the first release and the order after it](#the-first-release-and-the-order-after-it--5-december-2026).) This records intended design work only, with no implementation or
validation evidence for an in-app merge control.

The [interaction proposal](specs/0013-local-mvp.md#proposed-interaction-for-design-review)
compares an explicit squash confirmation with a GitHub handoff and gives
acceptance cases for both review and recovery. The choice of flow, merge
method and delivery milestone remains open.

### What sets Argent apart, and checked links before Codex — 14 November 2026

Accepted product decisions. They revise one point of the entry
[below](#enforceable-rules-checked-links-and-reasons-that-stand-alone--14-november-2026):
Codex is no longer the first update. The order of work up to the first public
release is unchanged, and remote host, managed cloud and the mobile companion
keep their places.

**What sets Argent apart.** Running several agents in separate worktrees is
common and is not the reason for Argent. Three things are, in the order they
are built:

1. **Checks Argent runs itself** (L1.4): each workspace shows a result for its
   exact commit before a pull request exists. Its everyday value is knowing the
   state of every workspace without reading each transcript. It is not
   presented as a way to catch a dishonest agent: a passed check says the named
   commands passed on a known commit, nothing more.
2. **Checked links between workspaces** (L2): the approved tests on a trial
   merge of two parallel workspaces. This problem exists only with several
   workspaces and grows with each one added.
3. **One set of project rules for every agent**: approved by a person and read
   from a state the agent cannot change, whichever agent runs.

**Checked links are the first update; Codex follows.** A second agent adds
breadth. A check that parallel work still fits together adds evidence, which is
what the product is for, and it does not depend on which agent wrote the
changes. L2 therefore becomes work-queue item 9 and Codex with the model picker
item 10. L2 still needs its own spec and security review and stays an
experiment with a recorded outcome. (Revised 27 November 2026: review by exception
becomes the first update and checked links follow it; see the entry above.
Revised 5 December 2026: [Codex comes before checked links](#the-first-release-and-the-order-after-it--5-december-2026).)

**The next L1.4 change is a working result.** Twelve pieces of item 3 are
implemented and only configuration review is reachable from the desktop. The
remaining work is one slice from approval to a result the developer can see:
consent, `setup` and `test` in the verification checkout, and the result shown
as passed, failed or stale. No further piece that nothing can reach comes
first. The security model is unchanged.

**Smaller accepted items**, listed in the
[roadmap](../ROADMAP.md#alongside-the-queue):

- This repository carries its own `argent.json` (`npm ci`, then
  `npm run check`), so the rule that every change passes the repository check
  becomes a check Argent can run on Argent, not only guidance in AGENTS.md.
- For an npm project with a lockfile and test script but no base `argent.json`,
  Argent suggests `npm ci` and `npm test` for direct approval. Accepted 20 November 2026: record the
  exact suggestion with its own versioned identity and keep candidate consent
  and execution separate. This avoids requiring a setup commit to try checks.
  The [suggested commands contract](specs/0019-suggested-commands.md) defines
  source precedence and approval reuse. The [offline desktop walkthrough](specs/0019-suggested-commands.md#native-desktop-verification)
  at `ffbe209` verified approval, separate consent, execution and freshness.
- The simulated cloud lifecycle, custody and GitHub pilot code will be set
  aside from the local service's startup path and the default check until M1
  resumes. Planned as its own change; offline history export moves with it
  (settled 8 December 2026). No milestone is removed.
- The [shorter README](../README.md#reproduce-an-exact-commit-check) gives the
  desktop steps for reproducing item 3's passing-to-stale result. The
  [development reference](local-development.md) holds the standalone setup and
  API, CLI tools and packaging instructions. The documentation review at
  `0ab21ac` on 20 November 2026 checked the control labels, commands and
  previous README anchors against the implementation and recorded walkthrough.

### Complete text review before candidate consent — 14 November 2026

Accepted for the first candidate-consent implementation, in development against
main `afc57be`. Consent requires a complete text display of every changed file.
Binary and invalid-UTF-8 changes and reviews exceeding the existing limits are
refused, with no identity-only exception. This includes binary deletion, rename
and mode changes; unchanged binary files do not block a text-only change set.
This resolves the open consent policy in the pinned-review and scale decisions
below. It favors a single explicit review contract over an exception flow; a
change containing an image cannot receive trusted test consent in this version.

Persist only a compact binding to the actor, workspace, approved configuration,
review and exact commit, with an atomic audit event and idempotent historical
receipt. A fresh lookup repeats the review and is still not permission to
execute. No UI, queue or worker consumes consent yet. The
[acceptance contract](specs/0013-local-mvp.md#internal-candidate-consent-acceptance-in-development)
defines coverage and remaining execution boundaries. No milestone is complete
and no local security boundary is weakened.

Development implementation `2920f29` passed the repository check and independent
security review on 14 November 2026. The
[validation evidence](specs/0013-local-mvp.md#internal-candidate-consent-validation)
records the fixtures, corrected IPC assertion and remaining integration limits.

Service and desktop candidate-review integration is in development against main
`4d12fe2`, 15 November 2026, under the
[acceptance contract](specs/0013-local-mvp.md#desktop-candidate-review-and-consent-acceptance-in-development).
It applies this accepted complete-text policy without changing execution
permissions. A fresh review supplies both the full display and the lookup for
matching consent; a POST receipt remains history. A separate dialog keeps the
configuration approval and exact-commit acknowledgement distinct. This is the
first reachable part of the remaining result flow; executable ownership,
setup/test dispatch and passed/failed/stale evidence remain the next integration.

Development implementation `6dd4968` passed the recorded local validation and
independent security review on 15 November 2026. The
[validation evidence](specs/0013-local-mvp.md#desktop-candidate-review-and-consent-validation)
separates the full repository/native runs from focused checks of the final
validator corrections and records the remaining execution limits.

### Enforceable rules, checked links and reasons that stand alone — 14 November 2026

Three product decisions, taken after a review of where the project stands. None
changes the order of work up to the first public release, and Codex stays the
first update after it. (Revised the same day: checked links are the first
update and Codex follows; see the entry above.)

**The goal, stated in full.** Argent aims to be the easiest open-source
environment for running several coding agents under consistent, enforceable
project rules, with evidence of completion that Argent collects itself. This
extends the proof-first decision of 10 November and does not replace it:
evidence stays the centre. The addition is that the rules a result is judged by
belong to the project, apply to every agent alike and are named by what
enforces them:

- **guidance** the agent is given, which nothing enforces;
- a **check** Argent runs afterwards, against an exact commit;
- a **gate** that blocks a defined step until a check passes;
- a **prevention control** that stops an action before it happens.

L1.4 delivers the first check and the first gate: approved commands read from
the base commit, a result for the exact commit, and a stale result after any
later change. Further rule types are planned after the release, with no
availability implied. Argent provides no prevention control: local execution is
not a sandbox, and a check after the fact cannot undo a command that already
ran. Public copy uses bounded status words (recorded, checks passed, needs
review, blocked, stale, not checkable) and never "fully verified", "safe" or
"guaranteed". A review by a model stays labelled as a review.

**Reasons that stand alone.** Argent exists for open source, for the developer's
freedom to choose agents, rules and machines, and for evidence. None of these
depends on what happens to any other product; the 10 November rule that the
release is not timed to another product and promises no replacement or
migration is unchanged. Argent is built first for its maintainers' daily work
on this repository. Whether they keep using a capability is the test of it, so
no outside research step gates the work queue, and each experiment ends with a
recorded outcome: kept, changed or removed.

**Checked links between workspaces (L2), after Codex.** (Order revised the same
day: L2 is the first update and Codex follows; see the entry above.) Separate worktrees keep
parallel changes apart; they do not make them fit together, and today a
developer finds out at merge time. A developer links two workspaces of the same
repository, and the link carries two checks that Argent runs and no agent does:

- **Overlap.** Both workspaces changed the same paths. A warning from the
  changed-file lists Argent already reads; it is live display data, not test
  evidence.
- **Fit.** Argent merges the two exact commits in a fresh checkout it owns and
  runs the approved `setup` and `test` commands there. A merge conflict is a
  failed result. The result is recorded for both commits and the approved
  configuration, and is stale as soon as either workspace's commit changes.

A link grants nothing: no shared files, no permissions and no messages between
agents. Agents exchanging messages through Argent stays out of scope, with
swarms. The trial merge exists only in that checkout; it changes neither branch
and is never pushed, so the rule against automatic merges and the human's
authority over integration are unchanged. L2 reuses the verification checkout,
the bounded runner and the approved configuration from L1.4, which is why it is
sequenced after them. It is the first step of what M2b calls dependent tasks;
ordering, handoff and repair stay in M2b. It needs its own spec and a security
review before any code, because it is the first time Argent creates a merge. It
is a bet: it stays only if the maintainers keep using it on real parallel work.

Shared rule sets are direction only. Nothing is built or scheduled, their
format and trust model are open, and an imported rule set must never run
without the developer reviewing and approving it. See the
[vision](../VISION.md) and the [roadmap](../ROADMAP.md).

### Configuration approval service boundary — 12 November 2026

Integration in development, based on main `1d3c949`, within the accepted L1.4
configuration approval contract. Expose configuration inspection and historical
approval receipts before connecting desktop controls or execution. Read the
descriptor and its matching approval together so the response cannot combine
different source observations. Supply a fixed local actor from the private
single-user service; its identity survives service restart and token rotation,
and requests cannot choose it. This is local attribution, not a new account or
multi-user authorization model. Project internal actor data out of responses.

Reuse the existing transactional receipt semantics: a duplicate request reads
history, while new approval and current inspection revalidate the base. Neither
allows execution. See the
[acceptance contract](specs/0013-local-mvp.md#configuration-approval-service-acceptance-in-development)
for routes, failure cases and validation scope. The candidate-consent policy is resolved by the complete-text decision above;
L1.4 remains incomplete.

Development implementation `9b6ddef` passed the complete repository check and
independent security review on 12 November 2026. The
[validation evidence](specs/0013-local-mvp.md#configuration-approval-service-validation)
records automated coverage and the untested desktop and real-execution limits.

### Desktop configuration approval boundary — 14 November 2026

Integration in development, based on main `8540e07`, within the accepted L1.4
configuration approval contract. Connect the desktop to the existing service
routes with a Commands dialog and two narrow bridge methods. The renderer sends
only the candidate identity of the configuration it displayed and a request
key; the service reads the base again, so what was reviewed is what is
approved. Show every argument in full as quoted text with all characters
outside printable ASCII escaped, because a review that hides a character is not
a review. Read on demand only, and show approval from a fresh reading rather
than from a receipt, which stays history.

The approval request originates in the sandboxed renderer, as the per-run
full-access choice does; a native confirmation is not added. See the
[acceptance contract](specs/0013-local-mvp.md#desktop-configuration-approval-acceptance-in-development)
and its
[validation](specs/0013-local-mvp.md#desktop-configuration-approval-validation).
Approval runs nothing. The complete-text decision above now resolves the candidate-consent policy;
L1.4 remains incomplete.

### Website test browser ownership — 12 November 2026

Test-harness correction in development, based on main `53d3753` and CI evidence
at `4aebc04`. Keep website test concurrency at one worker, but separate the
interactive, reveal and SEO groups into projects so each owns a fresh Chromium
process. Preserve test selection, assertions, deadlines and software-rendering
settings. Two context-startup failures after the animation suites motivate this
isolation; the precise Chromium stall remains unconfirmed. See the
[regression contract](specs/0014-ci-test-determinism.md#website-browser-process-isolation-in-development).
No product, runtime security or milestone decision changes.

Follow-up recorded 15 November 2026 against main `4d12fe2`: CI at `44144a4`
again failed during context creation, this time within the interactive group,
and the combined atom test timed out on both hosted runs. A test-harness
refinement is in development: the affected atom and section-order tests own
separate browser lifetimes,
and offscreen stopping and live reduced motion have separate atom tests.
Concurrency, deadlines, rendering settings and behavioral assertions remain
unchanged. The exact hosted browser failure is still unconfirmed; see the
[acceptance and validation limits](specs/0014-ci-test-determinism.md#landing-suite-browser-lifetimes-in-development).

### Reveal masks preserve layout — 12 November 2026

Usability correction in development, based on main `53d3753`. Temporary text
masks must not change heading or section geometry when removed. Replace padding
and collapsing negative margins with a paint-only clip that preserves the
existing vertical glyph clearance. Preserve punctuation/space kerning while
splitting words, with ordinary spaces retaining line-breaking ownership. Keep
the entrance sequence and restore the
original accessible nodes. This changes no product claim, capability, milestone
or accepted architecture. See the regression contract (spec 0016, now kept with the website's source)
for measured baseline jumps, acceptance and validation limits.

### Review and checkout security correction — 12 November 2026

Preserve the accepted local security model by registering worktrees before
population, disabling filters in the linked worktree's configuration context,
and passing filter keys separately from values. Pin review object reads to
the stored repository and hash commits and recursive trees, because a redirect
of the agent-writable `.git` file can otherwise substitute forged subtrees.
Keep failed cleanup visible, including on cancellation; a moved checkout is
not successfully removed. See the
[acceptance and evidence](specs/0013-local-mvp.md#review-and-checkout-security-correction).
Correction `2f243e1` passed the complete repository check on 12 November 2026;
six new regressions fail on the pre-correction implementation. These changes
add no execution entry point and do not complete L1.4.

### Clean-commit bounds apart from display limits — 12 November 2026

Implemented at `2ed334f687b7887e3d86931be4a8e67bf6eae862`, with validation
recorded on 12 November 2026, revising the observation's 1,000-file limit. That limit came from the
changes panel, where a person reads the result. Proving that a folder equals
a commit has no reader, so the limit excluded ordinary repositories from
trusted checks and protected nothing.

Hash content as it is read instead of holding it, and bound the check by time:
50,000 files, 2 GiB in total, 32 MiB per Git listing and a two-minute
deadline, measured at about a quarter of that deadline at the bounds. Keep the
changes panel's limits as they are. Keep the review's limits on changed
content, because a person must read it, and count only changed paths against
them. See the
[acceptance contract](specs/0013-local-mvp.md#clean-commit-scale-acceptance)
and [implementation evidence](specs/0013-local-mvp.md#clean-commit-scale-evidence).
The complete repository check passed with 572 tests. This supersedes the
note below that the limit remained to be revisited. The bounds are
engineering values to adjust by evidence. The complete-text consent decision above retains refusal for a change too
large to display; identity-only acceptance is not supported.
Nothing is connected and L1.4 remains incomplete.

### Shape of a trusted check and its checkout — 12 November 2026

Accepted by the maintainers on 12 November 2026, within the L1.4 contract:

- **A detached linked worktree, not a file export.** A trusted check runs in a
  fresh checkout that Argent creates and verifies. A plain export of the
  commit's files has no Git metadata, so commands that call Git would fail,
  including this repository's own tests. The cost is a shared Git directory:
  a command can change the repository's refs and configuration, as it already
  can when run in a terminal.
- **Setup, then test, in the same fresh checkout.** A fresh checkout has no
  installed dependencies. A test request runs the approved `setup` command,
  when configured, and then `test`, and records both. This is slower than
  reusing a checkout and is chosen for correctness; caching is a later choice.
- **The `run` action is deferred** until setup and test results work. The
  configuration schema still accepts it.

The checkout is implemented at `217ad9d1bb50be7e0f54d7eaeaf374daa5268d56`, with
validation recorded on 12 November 2026. Derive the repository and branch from
the store and accept only a commit on the workspace's own branch. Create the
folder exclusively under a separate private folder, let trusted Git populate
it, and apply the observation's clean-commit check to it before returning.
Hold ownership in the live process only: removal needs the object that
creation returned and the same folder by device and inode, and goes through
Git's removal of that one worktree. A crash therefore leaves a checkout
behind instead of risking a deletion from a stored path; durable ownership
belongs with the job wiring. See the
[acceptance contract](specs/0013-local-mvp.md#internal-verification-checkout-acceptance)
and [implementation evidence](specs/0013-local-mvp.md#internal-verification-checkout-evidence).
The complete repository check passed with 572 tests. Nothing is connected and
L1.4 remains incomplete. The observation's 1,000-file limit also bounds the
checkout and remains to be revisited.

Integration in development on 16 November 2026 against main `9be85dc`, under the
[desktop result acceptance contract](specs/0013-local-mvp.md#desktop-setup-and-test-results-in-development).
Executable check details share the existing run ownership but remain distinct
from dormant records. Revalidation happens after claiming; the pre-command
manifest and checkout identity are compared before and after each phase. Keep
stream digests and counts without raw output retention, and label that diagnostic
limit in the desktop. Explicit opening/refresh computes freshness; no watcher or
automatic rerun is introduced. These are implementation choices within the
accepted checkout, consent and uncertainty requirements, not new product or
security decisions. The [validation record](specs/0013-local-mvp.md#desktop-setup-and-test-validation)
tracks evidence and remaining limits. Development implementation `7cebe40`
passed the repository check, native fixture walkthrough and independent security
review on 16 November 2026. The whole L1.4 milestone remains in development;
raw-output retention, automatic refresh and crash recovery are not established.

### Unconnected bounded command runner — 12 November 2026

Implemented at `e4260cc61b42983f5092006af737cc36fbf56263`, with validation recorded
on 12 November 2026, within the accepted L1.4 requirement that configured
commands run with the agent's process rules, bounded output and deadlines.
Build the process primitive before the checkout and consent that will use it,
and leave it without a caller: every later design needs one argument array run
under these rules, while how a fresh checkout is made and how setup relates to
a test were still open when it was built.

Reuse the process-group supervisor, the agent's environment allowlist and its
executable search. Allow a relative executable only inside the working
directory after links are resolved. Hash and count all output but retain only
a tail, and stop a flood at a total limit, so memory stays bounded for the
whole runtime. Report a deadline or output limit as an outcome and a
cancellation as no result. Label the result as untested and as no evidence. See
the [acceptance contract](specs/0013-local-mvp.md#internal-bounded-command-runner-acceptance)
and [implementation evidence](specs/0013-local-mvp.md#internal-bounded-runner-evidence).
The complete repository check passed with 562 tests. This changes no accepted
product or security decision, connects nothing and does not complete L1.4.

### Public capability descriptions — 12 November 2026

Copy corrections based on main `91ce17e` preserve the accepted evidence-first
direction and milestone order. A local run records worktree state; trusted tests
remain L1.4. Branches belong to workspaces and follow-ups reuse them. The existing
history exporter rejects local workspaces, so current export claims describe
simulation history only. An environment allowlist is not a guarantee against
credential access by an unsandboxed agent. Planned verification illustrations
carry their status within the card and use no invented test totals or repair
findings. See the acceptance criteria (spec 0016, now kept with the website's source).
No execution behavior, accepted security requirement or milestone changes.

### Navigation links retire on close — 12 November 2026

Usability correction in development, based on main `dfed611`. A rapid reopen
can reuse a menu whose staggered exit left every link invisible and offscreen.
Remove the interactive list as soon as navigation closes; each open creates
a fresh list with the existing entrance animation. Keep only the decorative
scrim's exit fade. Closed links must not remain keyboard or accessibility
targets. This changes no product claim, capability or milestone. See the
regression contract (spec 0016, now kept with the website's source)
for reproduction, acceptance and validation limits.

### Website sharing artwork — 12 November 2026

Presentation update in development, based on main `1d3c949`: use a static capture
of the approved landing-page hero for Open Graph and X, with the existing
large-image card metadata. This preserves the headline, availability limits and
product decisions. The image needs recapturing after hero changes; publication
and actual platform previews remain separate validation. See the
acceptance contract (spec 0017, now kept with the website's source).

### Website search identity — 12 November 2026

Technical SEO work in development, based on main `ab41d4e`. Use the live
`https://argent.build` origin for canonical, sitemap, sharing and schema
identities; never infer it from a preview hostname. Generate crawl files and
social imagery with the website's existing Next.js APIs. Keep preview builds
out of the index through readable `noindex` metadata. Structured data describes
only visible capabilities and supplies no invented ratings, offers or download
URLs. Preserve the approved headline, product positioning and milestone order.
See spec 0017 (now kept with the website's source) for acceptance, evidence and deployment
limits. Production and preview SEO regressions, the full website browser suite,
website typecheck/build and the repository check pass on 12 November 2026.
Hosting redirects, publication and Search Console verification remain separate
from code validation.

### Pinned candidate review before consent — 11 November 2026

Implemented at `042a169f7267adf1b4d2806ba802de04b81d3b83`, with validation recorded
on 11 November 2026, within the accepted L1.4 requirement to compare command and
test changes with the trusted base and surface them for human review. Keep the
review separate from consent and execution. Build it on a fresh exact-commit
observation and read the change set from Git objects pinned by the base and the
observed commit, never from the worktree or index. Verify each blob against its
listed size and object ID: Git served a forged loose object without error in
the regression fixture.

Do not classify files as test machinery. A frozen command can run any file the
candidate changed, so a heuristic would suggest an assurance Argent cannot
give. The complete change set is the review; only the fixed configuration path
is marked, because commands come from the approved base regardless of the
candidate's copy. Binary content keeps an identity and is labelled as not
displayed instead of counting as reviewed. Overflow fails the whole review:
the complete-text consent decision above also forbids identity-only acceptance.

Share the rename and whole-file hunk logic with the live changes inspector
without changing its contract. See the
[acceptance contract](specs/0013-local-mvp.md#internal-pinned-candidate-review-acceptance)
and [implementation evidence](specs/0013-local-mvp.md#internal-pinned-review-evidence).
The complete repository check passed with 554 tests. This changes no accepted
product or security decision and does not complete L1.4: consent, a fresh owned
checkout, bounded execution and exact-commit results remain planned.

### Exact-commit observation before reviewed execution — 11 November 2026

Implemented at `b7c426b26e4ab126a292aee8d7e58b49ac9c7235`, with validation recorded
on 11 November 2026, within the accepted L1.4 security contract.
Keep exact-commit observation separate from consent and execution. Reuse the
bounded no-follow file reader to require raw index and tracked bytes/modes to
match the observed HEAD. Bind the workspace/base and the operator's freshly
matched configuration approval, and recheck previously read file identities at
the end. This is a point-in-time observation with ignored content excluded,
not a complete review diff, binary review policy, approval receipt or runnable
plan. Git executable mode follows owner execute consistently in candidate
inspection, live changes and untracked worktree manifests; group-only execute
must not hide a mode change. Existing dormant jobs remain forbidden to execute. See the
[acceptance contract](specs/0013-local-mvp.md#internal-exact-commit-candidate-observation-acceptance).

The Git audit found that `protocol.allow=never` is only a default and can be
superseded by [per-protocol configuration](https://git-scm.com/docs/git-config#Documentation/git-config.txt-protocolallow).
Use an empty `GIT_ALLOW_PROTOCOL` allowlist to deny all transports independently
of repository overrides, plus `GIT_NO_LAZY_FETCH=1` on versions supporting it.
Local owned helper fixtures reproduced the override and its refusal on Git
2.42.0 and 2.54.0 without network access. Optional index refresh remains disabled.
This preserves the existing no-helper/no-network boundary, raises no minimum
Git version and changes no product or accepted security requirement.
The complete repository check passed with 531 tests; focused candidate/changes
and local-worktree regressions also passed. See the
[implementation evidence](specs/0013-local-mvp.md#internal-candidate-observation-evidence).
These fixtures establish bounded inspection behavior, not human review or
trusted command execution; L1.4 remains incomplete.

### Dormant command ownership — 11 November 2026

Implemented at `f70dbf3240daa14e4a8240ba5aaf16694015e3dc`, with validation recorded
on 11 November 2026, within the
accepted L1.4 ownership and security contract. Keep internal command ownership in
the existing runs table so agent and command work share one workspace exclusion,
idempotency namespace and fenced lease transition. Store immutable approved
configuration detail separately. Explicitly label its version-1 payload dormant,
with execution forbidden; it lacks the reviewed execution plan needed by a
future runner. Duplicate requests return historical ownership, not renewed
permission.

Use a database CHECK requiring an explicit command claim version when entering
running or cancelling states. This prevents old claim SQL from dispatching
command rows through agent adapters, including statements prepared before
migration. Do not repurpose an unrelated schema component or claim graceful
downgrade: an older worker may fail closed with an error. New agent projections
and portable history also need explicit kind guards. Preserve cross-kind
uncertainty, cancellation acknowledgement and exact-expiry fencing. Completed
command results and agent evidence remain forbidden in this slice. See the
[acceptance contract](specs/0013-local-mvp.md#dormant-command-job-ownership-acceptance).
Focused integration tests and the full repository check passed. A separate probe
loaded the prior Store and Worker code alongside the new store: agent claims
still worked, while SQLite refused the older worker's command claim before
workspace preparation or adapter dispatch. It left the queued record and events
unchanged. This establishes claim refusal, not complete downgrade compatibility.
No accepted product decision, milestone scope or local security requirement
changes; command execution, candidate review and test evidence remain planned.

### Internal durable command approvals — 11 November 2026

Implemented at `268ed61759d50285d5a89d3319542caff6027ac4`, with validation recorded
on 11 November 2026, within the existing L1.4
requirement for reviewed per-repository commands. Share the existing SQLite
connection and keep approval snapshots, attributed events and idempotency
receipts separate from execution runs. Fresh service-owned configuration reads
supply authority; callers supply only the expected candidate identity. Scope
reuse to the approving operator and the existing repository/content/policy
identity, allowing unchanged configuration at sibling workspaces and newer bases.

Completed duplicate requests read their historical receipt, even when source
files are unavailable. A separate lookup must reread and compare the current
candidate before reporting a reusable approval. Neither a receipt nor this
point-in-time match starts work or fences later filesystem changes. Keep local
approvals outside the existing portable-history format; restoration must never
install execution authority. See the
[acceptance contract](specs/0013-local-mvp.md#internal-durable-command-approval-acceptance)
for transaction, corruption, concurrency and migration checks. Focused approval
tests and the complete repository check passed. Every snapshot read verifies a
stored checksum, including historical receipts; this detects corruption and
does not authenticate data against the local host owner. This changes no accepted
security or
product decision, and does not complete L1.4. Future execution still requires
independent ownership and review of command-defining and test changes.

### Base-bound command configuration groundwork — 11 November 2026

Implemented at `914323d962b031f4e44e9c0047c626c5800e6643`, with validation
recorded on 11 November 2026, within the accepted L1.4 contract. Read
only root `argent.json` at the workspace's recorded base, validate a bounded
versioned argv schema and return immutable source metadata. Bind the future
review candidate to exact bytes, interpretation policy and canonical repository
common-directory identity, including device and inode; omit workspace and base
IDs so unchanged configuration can share one repository approval later.

The candidate is not a grant and stores no approval. Real-Git regression
coverage is specified in the
[reader acceptance contract](specs/0013-local-mvp.md#internal-command-configuration-reader-acceptance);
the [implementation evidence](specs/0013-local-mvp.md#internal-reader-implementation-evidence)
records passing checks, two full-suite failures, passing unchanged-main focused
and full comparisons, and a controlled reproduction of the short test lease's
sensitivity. The [fixture correction](specs/0014-ci-test-determinism.md#local-worktree-process-fixture-lease-correction)
preserves production expiry rules; the original failures' precise cause remains
unconfirmed. This does not establish command
execution or the L1.4 exit, which remains in development. Approval persistence is
covered by the internal durable approval implementation above; execution and
test evidence remain planned. The accepted requirement to review
command-defining and test changes against the trusted base is unchanged: a
frozen command can still invoke a candidate-modified script. Local execution
remains unsandboxed and cannot resist arbitrary host-owner tampering.

### Proof first, one agent at release, and your own remote host — 10 November 2026

Three product decisions, taken together after a review of the project.

**What Argent is for.** Several free tools already run coding agents side by
side in separate branches. Argent's reason to exist is narrower: an agent's work
comes with evidence Argent collected itself, and nothing counts as verified
until a check Argent ran says so for the exact commit. Public copy leads with
that, and describes parallel workspaces and several agents as how it works. It
is a bet, not a finding: revisit it if people using Argent do not value the
evidence. Until L1.4 lands no check is ever run, so every surface keeps saying
that a finished run is recorded, not tested.

**The first public release ships with Claude Code only** (revised 8 December 2026:
[Codex comes before the release](#the-order-before-the-release-and-its-go-ahead--8-december-2026)). Codex and the per-run
model picker (L1.6) become the first update after the release instead of a
condition of it. This supersedes the release gate in "Agent and model choice in
the local MVP" below and the "two working official integrations" gate in
"Familiar workspace shell and personal release scope"; the design of agent and
model choice is unchanged. Before the release the work queue adds three gates:
a recorded run with the real CLI before anything else, process reconciliation
after a crash, and first-run guidance when the CLI is missing, too old or not
signed in.

**A remote host the developer owns comes before a managed cloud.** "Close the
laptop and the work continues" is first delivered by running the same API and
worker on a machine the developer owns, with the desktop connecting over an
authenticated, encrypted channel. A managed cloud (M1) follows as an optional
service on the same core. The rule that a remote or managed control-plane host
never executes repository code stays as written until the remote-host spec
defines, and a security review accepts, the developer-owned case. The local
service is still never exposed beyond loopback.

Also accepted as planned work after the release, with no availability implied:
starting a workspace from an existing local branch, history export from the
desktop app, an evidence record on a pull request that can be checked again
without the Argent app, reporting when the tests that judge a change were
removed or skipped, a read-only review by a second agent recorded as a review
and never as proof, and an export-and-restore drill repeated with each release.
The first release is not timed to another product's shutdown and promises no
replacement or migration. See the [roadmap](../ROADMAP.md).

### Deterministic timing tests and complete service teardown — 8 November 2026

Use controlled time for isolated heartbeat, deadline and event-volume assertions;
retain real-process crash and lock-contention tests. Desktop test teardown must
wait for process exit before deleting its data, since HTTP closure precedes
SQLite closure. CI failures at `a986b08`, `2aef7d9`, `2bdde47`, `7ef28ac` and
`93a2df9` motivate these test-only changes. Preserve production lease/deadline
checks and workflow failure notifications. Acceptance and validation limits are
in [spec 0014](specs/0014-ci-test-determinism.md). Implemented in main `74c90c2`.

Native smoke follow-up in development, recorded 17 November 2026 at `806d8b1`:
separate the workspace and command-consent walkthroughs into fresh, sequential
app/service lifetimes with the existing per-process and predicate deadlines. A
controlled screenshot delay reproduces cumulative exhaustion of the shared
outer deadline; it does not establish the original hosted slowdown. Preserve
all assertions and report suite/stage timing. Acceptance and validation limits
are in the [native smoke follow-up](specs/0014-ci-test-determinism.md#native-desktop-smoke-suite-lifetimes-in-development).
No production execution or consent rule changes.

### Local MVP first, Claude Code first — 7 November 2026

The project had real cloud provisioning on the critical path while every run was
still simulated, so no real agent loop had been tried. The roadmap now delivers a
local MVP first ([spec 0013](specs/0013-local-mvp.md)): each workspace is a Git
branch in its own worktree of a local repository, and the agent runs through its
official CLI under the developer's own sign-in. Cloud workspaces (M1) follow on
the same engine; their simulations and gates are unchanged.

Local mode deliberately runs the agent as the developer, which is not isolation.
The rule against executing repository code now applies to remote and managed
control-plane hosts; local mode instead follows the spec 0013 security model: no
shell, validated paths, hook-free Argent Git commands, an allowlisted agent
environment without provider API keys, conservative default permissions and
bounded, cancellable runs. Claude Code replaces Codex as the first agent because
the maintainers use it daily and its CLI exposes structured streaming, resumable
sessions and permission modes; Codex is the second integration.

### Retain the current core for bounded M1a — 6 November 2026

The current core already proves transactional state/events, atomic claims,
conservative uncertain-outcome handling and desktop/service separation. The
[pinned T3 source review](research/t3-adoption-spike.md) found different retry,
retention and durability policies and substantial adoption coupling, and no
runtime advantage. Replacing the core now would add migration risk before the
provider contracts are exercised. Keep new lifecycle machinery narrow and test it
against fake-provider failure windows before real integrations.

### Familiar workspace shell and personal release scope — 6 November 2026

The desktop follows familiar multi-agent tool placement: workspaces on the left,
the session and composer in the centre, inspection and terminal on the right.
Breadth targets are Claude Code and Codex, then Cursor and OpenCode, all shown as
explicitly unavailable previews today. Two working official integrations and
verified subscription routes for each advertised environment are the proposed
personal-release gate. Migration means selected files and readable context first;
live-session resume needs separate provider/version proof. Mobile means a narrow
authenticated companion and a native iOS track on the independent service, never
public exposure of the local prototype. See the [roadmap](../ROADMAP.md) and
[spec 0008](specs/0008-desktop-workspace-shell.md).

### Lucide icon system — 6 November 2026

Lucide Static 1.70.0 was downloaded from the official npm registry and its
SHA-512 integrity verified. A curated 45-SVG subset is vendored unmodified with
its full ISC and Feather-derived MIT notices in `ui/icons/`, and packaging
includes the notices. Icons use CSS masks with shared sizing and current colour,
without a font, CDN or runtime package. See [spec 0009](specs/0009-desktop-ux-polish.md).

The same pass exposed a shutdown race: stopping an active simulated worker could
leave the stop HTTP socket answering keep-alive polls while `server.close` waited.
The stop response now closes that connection explicitly; a regression covers it,
and interrupted work remains `needs_attention` with no replay.

### Encrypted simulation custody — 6 November 2026

Keep opaque credential references and encrypted synthetic tokens inside the
existing single-host SQLite boundary. An explicitly injected, dedicated 256-bit
key stays outside SQLite; AES-256-GCM binds each ciphertext to its operation and
authorization identities. Capture precedes token acceptance or use, and an
acknowledged revocation or independently confirmed resolution removes the active
encrypted payload transactionally. This is for restart testing, not a choice of
production secret management. See
[spec 0007](specs/0007-cloud-workspace-lifecycle.md#fourth-implementation-slice-encrypted-simulated-credential-custody).

### Audited simulation cleanup — 6 November 2026

Allow one explicit cleanup reservation per uncertain repository bootstrap.
Persist intent before revoke, channel-clear or partial-checkout discard, stop on
uncertainty, and never reclaim or replay an attempt after a deadline or restart:
manual recovery is preferred over guessing whether a cleanup happened. A separate
fresh inspection must bind the cleanup ID and current event cursor and confirm
that every cleanup effect has settled before the workspace unlocks. See
[spec 0007](specs/0007-cloud-workspace-lifecycle.md#fifth-slice-acceptance-audited-simulated-recovery-cleanup).

### Read-only GitHub preflight before live bootstrap — 7 November 2026

Implement the GitHub protocol checks as a separate, unwired read-only component
rather than a live-capable adapter disguised as the simulation contract. A trusted
auth service supplies the operator/GitHub binding and credentials; the preflight
returns labelled metadata, never a durable grant. Origin and API version are
pinned, requests are bounded, and raw responses and errors are stripped. Opaque
stateless installation tokens up to 4,096 bytes are accepted without interpreting
their claims. Continue only through the
[live pilot gates](specs/0010-live-repository-pilot-gates.md).

### Memory-only device sign-in pilot — 7 November 2026

Prove user authentication and the read-only repository path through an explicit
local command before exposing it to the desktop or service API, using GitHub's
official App device flow and a single read-only test installation. Tokens live
only in memory and refresh credentials are discarded. See
[spec 0011](specs/0011-github-device-pilot.md).

### Offline history before importers — 7 November 2026

Implement [spec 0012](specs/0012-portable-history.md) as an independent
continuity slice while the live cloud gates remain open. Use an explicit read-only
source snapshot and a separate immutable history store, not restored execution
rows. Imported active or uncertain states stay `needs_attention`, and imported
verification stays historical and untrusted. Importing from other tools requires
consented sample data first.

### Agent and model choice in the local MVP — 7 November 2026

The local MVP includes both Claude Code and Codex, and the desktop lets each
workspace choose its agent and each run choose a model that agent offers under the
developer's own sign-in (Claude models through Claude Code, GPT models through
Codex). Argent passes the choice to the agent's official model option and records
it; it never calls, routes or proxies models, and never falls back to another
agent or to paid API usage. See
[spec 0013](specs/0013-local-mvp.md#agent-and-model-choice).

### The desktop shows only what works — 7 November 2026

The desktop app no longer reserves space for planned tools. The inspector, the
terminal preview, the mobile and migration pages and the provider tabs are
removed until they are real; the right panel returns with the changes view
(L1.3). This supersedes the right-hand inspection placement in
[spec 0008](specs/0008-desktop-workspace-shell.md). A workspace is shown as one
conversation, because follow-ups already resume the same Claude Code session.
The composer sends directly: edits only by default, full access confirmed once
per workspace and reset after every send. Green is reserved for verified
results, so a Claude Code run, which is recorded but not tested, ends in silver.
See [spec 0015](specs/0015-desktop-restyle.md).

### Name

The project is named **Argent**. Other software also uses the name; no exclusive
brand, domain or trademark is claimed. See
[spec 0003](specs/0003-project-identity.md).

### Local execution ownership and hardening — 9 November 2026

Accepted safety requirements, implemented in main `29a058f`. A durable lease fences database writes, not a detached agent's writes
to a worktree. Real interrupted runs must remain blocked unless independent
process reconciliation proves quiescence; a resolution note is insufficient.
A live process supervisor owns the whole process group through normal exit,
cancellation and early reader failure. Unconfirmed cleanup remains uncertain.
See [spec 0013](specs/0013-local-mvp.md#local-execution-hardening)
for acceptance criteria and remaining recovery limits.

Cancellation follow-up implemented in main `88ea2e9`, 10 November 2026: native fixtures at
main `527babe` exposed transient process-group `EPERM` during exit. Bounded
retries require a fresh successful signal/probe or confirmed absence; permission
denial alone never proves termination. Persistent failures retain the accepted
uncertainty policy, and existing blocked runs are not relabelled. See the
[regression acceptance criteria](specs/0013-local-mvp.md#cancellation-regression-acceptance).
The [development walkthrough](specs/0013-local-mvp.md#development-walkthrough-evidence)
records real cancellation and parallel-workspace results with that correction;
the implementation recorded at `87011a2` is integrated in main `88ea2e9`.
Integration review confirmed identical supervisor code and regression tests,
closing work-queue item 1 using the recorded walkthrough evidence. L1.3 is next.
This does not change the accepted recovery policy or milestone order, and does
not establish the complete L1 exit.

Keep the modular monolith, single-host SQLite and official CLI adapters. Extract
process supervision, safe Git and evidence hashing into small shared modules;
do not replace the durable engine to address local execution defects. Submodules
remain unsupported until recursive safe inspection is designed. CLI events are
untrusted input with schema and byte limits. Desktop concurrency is bounded by
worker slots and the existing atomic claim invariant.

The delivery contract adds website build/browser checks and native development
and packaged smoke checks to CI. Packaging dependency overrides are narrow and
temporary: remove them when the upstream dependency ranges include patched
releases, with package compatibility and advisory checks repeated. See
[spec 0004](specs/0004-desktop-prototype.md#delivery-regression-gates).

Packaging follow-up, 27 November 2026. The unsigned ZIP at `c4e6eb8` could
include obsolete development output and omitted the runtime notices kept beside
the app. Compiling into a fresh directory leaves the development `dist/` tree
intact. The installed bundle needs its own copies of the runtime notices. See the
[archive comparison](specs/0004-desktop-prototype.md#delivery-evidence).

Packaging follow-up, 1 January 2027. Packaging signs the finished app ad hoc,
because macOS refused notifications from a bundle with a signature that did not
cover it. This names no developer and authorizes no release. See the
[evidence](specs/0004-desktop-prototype.md#package-signature-and-notifications).

### Claude Code failure summaries — 10 November 2026

Usability correction in development, based on main `527babe`; the accepted
execution and security contracts are unchanged. A CLI result subtype is untrusted
protocol metadata, not a user-facing outcome: `success` can accompany an error
flag and nonzero exit. Keep the provider explanation in the bounded transcript
and use "Claude Code failed (exit N)." as Argent's summary. Do not infer recovery
actions, change permissions or automatically retry from provider text. The
[regression acceptance criteria](specs/0013-local-mvp.md#failure-summary-regression-in-development)
require fake-CLI and renderer coverage; real walkthrough evidence remains a
separate pending gate.

### Bounded local changes inspection — 11 November 2026

Service implemented in main `8715f58`, within the
accepted L1.3 scope. A read-only service operation compares the recorded base
with safely read current bytes, without delegating working-tree reads to Git
conversions. Whole-file replacement hunks and exact-content rename detection
keep the first implementation bounded and dependency-free. Oversized inputs
fail the complete request; live display data is never stored as verification.
The [service acceptance contract](specs/0013-local-mvp.md#read-only-changes-service-acceptance)
records limits and automated regression coverage. Desktop integration is
implemented at `37ea7804b1c024e6324b766951ab98329c7037b0`: an on-demand dialog
preserves the existing shell and prevents repository scans on transcript polling. A generation guard
discards stale reads; quoted filenames, visible control characters and literal
text preserve the untrusted-display boundary. The bridge validates one UUID and
the bounded response, with a dedicated twenty-second request timeout.
The [implementation evidence](specs/0013-local-mvp.md#l13-implementation-evidence)
records passing repository checks and native acceptance on 11 November 2026.
Trusted checks remain L1.4; no product, milestone or local security decision changes.

### Desktop startup ownership correction — 11 November 2026

Implemented at `d2ef4e562a9f809524026af228eb8a2c8a39844e`, validated on 11 November
2026, preserving the accepted detached-service and explicit-stop contract. A connection returned by another launcher does not
release responsibility for a newly spawned contender. Retain the actual process
handle until its own authenticated daemon is selected, or terminate it and
observe exit before returning another owner. Never signal a PID supplied by a
connection file. Preserve the existing SQLite ownership lock, with bounded
launcher cleanup and explicit failure when termination cannot be confirmed; do not automatically
spawn a replacement on failure. Window close still leaves the selected daemon
running. The [regression contract](specs/0004-desktop-prototype.md#startup-ownership-regression-acceptance)
records the controlled baseline defect and required lifecycle/native checks.
Both new real-process regressions fail on unchanged main and pass with the fix;
the complete repository check passes 541 tests and native smoke preserves service
survival after desktop exit. See the
[validation evidence](specs/0004-desktop-prototype.md#startup-ownership-validation).
No product, milestone, execution-permission or recovery-policy decision changes.

### Agent event limits fit images — 29 December 2026

The first limits, 1 MiB for one event and 64 MiB for one run, stopped real Claude
Code runs when the agent read a screenshot: the CLI puts two copies of the image in
one event, and two observed events were 1.2 and 1.3 MiB. The limits are now
32 MiB and 512 MiB. They still bound memory (one event is held at a time) and a
runaway process, and the stream is still untrusted input validated before use.
Skipping an oversized event was rejected: it could hide a permission request or
the final result. The [contract](specs/0013-local-mvp.md) and tests cover both limits.

### An oversized tool result is skipped, not fatal — 31 December 2026

This replaces two parts of the 29 December limits. An event over 32 MiB no longer
stops the run when it starts with a type that only carries content: `user` from
Claude Code, `item.*` from Codex. Argent drops it as it arrives and says so in the
chat. The earlier objection to skipping, that it could hide a permission request
or the final result, still holds for every other type, so those stop the run as
before. The 512 MiB total is removed: it did not protect memory, it could only end
long legitimate runs, and the run's deadline already stops a runaway process. An
error inside a skipped result is not shown. The [contract](specs/0013-local-mvp.md)
and tests cover both paths.
