# Argent documentation

Start with the [README](../README.md) for what works today, then the
[vision](../VISION.md) for the goal, the [architecture](../ARCHITECTURE.md) and
the [roadmap](../ROADMAP.md). The desktop app
runs Claude Code in local worktrees. The [local MVP](specs/0013-local-mvp.md)
is available from source. A signed macOS release is planned.
The [chat controls](specs/0013-local-mvp.md#claude-code-chat-controls-in-development)
and [diff comments and notifications](specs/0020-cockpit.md#diff-feedback-and-desktop-notifications-in-development)
are in development.

The offline [history CLI](specs/0012-portable-history.md) exports and restores
simulation history only. Export of real Claude Code transcripts and Git changes
remains planned. Public capability descriptions follow the
[website copy contract](specs/0016-website-restyle.md#capability-copy-acceptance--12-november-2026):
one branch per workspace, a Git record for each agent run, a separate result
for approved checks and explicit labels for illustrative verification.

The [local hardening contract](specs/0013-local-mvp.md#local-execution-hardening)
and [delivery regression gates](specs/0004-desktop-prototype.md#delivery-regression-gates)
record the implemented safety and validation work, including the limits of
process recovery, repository inspection and native packaging evidence. The
[development walkthrough](specs/0013-local-mvp.md#development-walkthrough-evidence)
records real-CLI permission, cancellation and parallel-workspace evidence. The
cancellation correction is integrated in main `707ae8b`, completing work-queue
item 1. L1.3 now supplies a read-only changes panel; its
[implementation evidence](specs/0013-local-mvp.md#l13-implementation-evidence)
records service/renderer regression tests and the native desktop flow at
`37ea780`. The [manual L1.4 walkthrough](specs/0013-local-mvp.md#l14-manual-walkthrough)
at `e4518a4` verifies exact-commit checks and separate run consent.
The [roadmap](../ROADMAP.md#l14-progress) lists the implementation history.
Open the Checks dialog or refresh it to read the latest result and freshness.

The [L1.4 review corrections](specs/0013-local-mvp.md#l14-review-corrections)
keep one unreadable check from stopping the service, record a confirmed stop as
evidence without unblocking the workspace, and state the process-group and
service-crash limits of both integrations.
The [L1.4 desktop walkthrough](specs/0013-local-mvp.md#l14-desktop-walkthrough-evidence)
records passed, stale, failed and cancelled results for this repository's own
commands with a real agent, the separate run action, and the defects found.
The [service build check](specs/0013-local-mvp.md#service-build-check) keeps
the desktop from using a still-running service of a different Argent build and
leaves stopping it to the developer.

The [judging-changes report](specs/0018-judging-changes-report.md) is implemented
for local npm and JavaScript/TypeScript projects. The candidate review covers recognised test paths and
skip markers, check configuration, npm scripts and lockfile changes. The check
result carries the count for the reviewed commit. The [real-task trial](specs/0018-judging-changes-report.md#real-task-trial)
records the two candidate reviews and the decision to keep the report.

The [local L1.5 walkthrough](specs/0013-local-mvp.md#local-l15-verification)
records development evidence for staged commits, the draft evidence preview
and archive. The [GitHub publication contract](specs/0013-local-mvp.md#github-publication-boundary)
covers explicit confirmation, create-only push, draft creation and URL recording.
The [offline publication evidence](specs/0013-local-mvp.md#offline-github-publication-evidence)
records the desktop, Git receiver and CLI checks. The [authenticated walkthrough](specs/0013-local-mvp.md#authenticated-draft-publication)
records the draft read back from GitHub and the URL retained across a restart.
The [L1 exit evidence](specs/0013-local-mvp.md#exit-evidence-for-l1) covers
recovery, CLI readiness and parallel workspaces. Argent checked `05b126b` and
opened [pull request #76](https://github.com/GregPat22/argent/pull/76).
After a further commit, a maintainer merged the pull request as `cfceae8`.

The [desktop merge proposal](specs/0013-local-mvp.md#proposed-interaction-for-design-review)
follows one published draft through review, confirmation and archive. The
interaction, merge method and delivery milestone await a design decision.

The [desktop startup ownership correction](specs/0004-desktop-prototype.md#startup-ownership-regression-acceptance)
is implemented at `d2ef4e5`, with
[validation evidence](specs/0004-desktop-prototype.md#startup-ownership-validation).
It addresses a losing launcher that
could restart the service after an explicit stop, while preserving detached
operation after the desktop closes.

Working on Argent? The [roadmap's work queue](../ROADMAP.md#work-queue) lists
what to do next, in order, with what each step depends on and what counts as
done. [AGENTS.md](../AGENTS.md#9-when-to-stop-and-ask) says which decisions
belong to the maintainers.

## Product and decisions

| Document                                                       | What it contains                                                                                     |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| [Vision](../VISION.md)                                         | The goal, the beliefs behind it, the desktop-first product and the order of work.                    |
| [Roadmap](../ROADMAP.md)                                       | Milestone sequencing and the evidence each milestone needs.                                          |
| [Architecture](../ARCHITECTURE.md)                             | Process boundaries, state machine, recovery, verification and security.                              |
| [Decision register](DECISIONS.md)                              | Accepted requirements, provisional choices, reasons and open decisions.                              |
| [Technical due diligence](research/technical-due-diligence.md) | Dated comparisons of foundations, infrastructure and agent interfaces. Recheck before adopting them. |
| [T3 Code source evaluation](research/t3-adoption-spike.md)     | Source-only evaluation of an alternative foundation at a pinned revision.                            |

## Acceptance contracts

Each behavior change starts from one of these specs. Status is as of the latest
recorded revision.

| Spec                                                                                      | Status                                                                                                                         |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| [0001 Durable local run](specs/0001-durable-local-run.md)                                 | Implemented (M0), simulated execution.                                                                                         |
| [0002 Cloud MVP to a tested PR](specs/0002-cloud-mvp.md)                                  | Planned real-provider release contract.                                                                                        |
| [0003 Project identity](specs/0003-project-identity.md)                                   | Name, license rationale, metadata and namespace check.                                                                         |
| [0004 Desktop prototype](specs/0004-desktop-prototype.md)                                 | Implemented local macOS prototype (P1).                                                                                        |
| [0006 Portable continuity](specs/0006-portable-continuity.md)                             | Managed-release requirements; the first offline slice is implemented in 0012.                                                  |
| [0007 Repository access and workspace lifecycle](specs/0007-cloud-workspace-lifecycle.md) | Lifecycle, bootstrap, custody and cleanup simulations implemented; live gates open.                                            |
| [0008 Desktop workspace shell](specs/0008-desktop-workspace-shell.md)                     | Layout superseded by 0015; execution and integration limits still apply.                                                       |
| [0009 Desktop UX and icons](specs/0009-desktop-ux-polish.md)                              | Visual system superseded by 0015; accessibility rules still apply.                                                             |
| [0010 Live repository pilot gates](specs/0010-live-repository-pilot-gates.md)             | The credential, authorization and isolation gates before live repository access.                                               |
| [0011 GitHub device sign-in pilot](specs/0011-github-device-pilot.md)                     | Implemented opt-in read-only pilot, not connected to the desktop.                                                              |
| [0012 Portable history](specs/0012-portable-history.md)                                   | Implemented offline export and read-only restore, with commands.                                                               |
| [0013 Local MVP](specs/0013-local-mvp.md)                                                 | L1 exit evidence complete. Covers CLI readiness and same-boot agent recovery.                                                  |
| [0015 Desktop restyle](specs/0015-desktop-restyle.md)                                     | Implemented: one conversation per workspace, direct composer, hallmark record.                                                 |
| [0016 Website restyle](specs/0016-website-restyle.md)                                     | Implemented: proof-first section order, status line, action pill, struck hallmarks.                                            |
| [0018 Judging-changes report](specs/0018-judging-changes-report.md)                       | Implemented and retained after the real-task trial.                                                                            |
| [0019 Suggested commands](specs/0019-suggested-commands.md)                               | Direct approval of suggested npm commands and the verified desktop flow.                                                       |
| [0020 The cockpit](specs/0020-cockpit.md)                                                 | Interface of review by exception (item 10): foundation, cards, Needs you, progress and roadmap built; diff-line comments next. |

[0017 Website SEO](specs/0017-website-seo.md) defines search metadata, crawl files,
structured data, social previews and deployment validation. The implementation
is integrated at `864188a`; live deployment needs its own checks.

Spec 0005 (the landing-page draft) is maintained privately with the website's
design history.

[0014 CI test determinism](specs/0014-ci-test-determinism.md) records the
timing and service-teardown regression criteria and evidence.

## Milestone reports

- [M0 completion](milestones/0000-completion.md): the durable engine's test and
  review evidence, with limits.
- [P1 completion](milestones/0001-completion.md): the local desktop prototype's
  native and package evidence.

## Build and contribute

The [native application icon contract](specs/0004-desktop-prototype.md#native-application-icon-in-development)
tracks the silver A on black for macOS bundles and development Dock icons.

- [README quick start](../README.md#quick-start) and [local development reference](local-development.md).
- [Contributing](../CONTRIBUTING.md): how to scope, implement, verify and review work.
- [Engineering instructions](../AGENTS.md): mandatory repository rules, for people
  and coding agents.
- [Security policy](../SECURITY.md) and the [MIT license](../LICENSE).

## Keeping the docs reliable

The implementation, focused tests and fresh results establish current behavior.
Specs define acceptance and the roadmap records intent; a historical completion
report does not certify later revisions. Fix the docs when those sources disagree,
and link every new spec or completion report from this index. A provider
recommendation is not permission to provision it. Keep secrets, private notes,
transcripts, customer data, local databases and generated artifacts out of Git.
