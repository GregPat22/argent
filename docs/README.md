# Argent documentation

Build the macOS prototype with the [quick start](../README.md#quick-start).
The [work queue](../ROADMAP.md#work-queue) lists the next release and the
evidence needed to finish each milestone.

- [Local MVP walkthrough](specs/0013-local-mvp.md#exit-evidence-for-l1) — local
  Claude Code, exact-commit checks and a draft merged on GitHub.
- [Codex and model choice](specs/0013-local-mvp.md#l16-codex-and-model-choice) —
  in development, with CLI requirements, permission limits and signed-in trials.
- [Claude Code chat controls](specs/0013-local-mvp.md#claude-code-chat-controls) —
  requested model and effort, CLI defaults and the limits of fixture validation.
- [Command requests in chat](specs/0013-local-mvp.md#claude-code-permission-requests-in-development)
  and the [permission picker](specs/0015-desktop-restyle.md#message-permissions-in-development)
  — Full access for one message, in development.
- [Dashboard and model choice](specs/0015-desktop-restyle.md#dashboard-and-model-choice-acceptance-in-development) —
  one keyboard-accessible model and effort control for both agents, in development.
- [Review by exception](specs/0020-cockpit.md#real-work-trial-5-december-2026) — workspace
  attention, diff-line drafts, desktop notifications and [trial defect verification](specs/0020-cockpit.md#trial-defect-verification).
- [Development reference](local-development.md) — local API, packaging,
  simulation-history export and the read-only GitHub pilot.

## Product and decisions

| Document                                                       | What it contains                                                                                     |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| [Vision](../VISION.md)                                         | The goal, the beliefs behind it, the desktop-first product and the order of work.                    |
| [Roadmap](../ROADMAP.md)                                       | Milestone sequencing and the evidence each milestone needs.                                          |
| [Architecture](../ARCHITECTURE.md)                             | Process boundaries, state machine, recovery, verification and security.                              |
| [Decision register](DECISIONS.md)                              | Accepted requirements, provisional choices, reasons and open decisions.                              |
| [Technical due diligence](research/technical-due-diligence.md) | Dated comparisons of foundations, infrastructure and agent interfaces. Recheck before adopting them. |
| [T3 Code source evaluation](research/t3-adoption-spike.md)     | Source-only evaluation of an alternative foundation at a pinned revision.                            |
| [Agent allowance](research/agent-allowance.md)                 | What Claude Code and Codex report about usage limits before a message is sent, and a proposal.       |

## Acceptance contracts

Each behavior change starts from one of these specs. Status is as of the latest
recorded revision.

| Spec                                                                                      | Status                                                                              |
| ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| [0001 Durable local run](specs/0001-durable-local-run.md)                                 | Implemented (M0), simulated execution.                                              |
| [0002 Cloud MVP to a tested PR](specs/0002-cloud-mvp.md)                                  | Planned real-provider release contract.                                             |
| [0003 Project identity](specs/0003-project-identity.md)                                   | Name, license rationale, metadata and namespace check.                              |
| [0004 Desktop prototype](specs/0004-desktop-prototype.md)                                 | Implemented local macOS prototype (P1).                                             |
| [0006 Portable continuity](specs/0006-portable-continuity.md)                             | Managed-release requirements; the first offline slice is implemented in 0012.       |
| [0007 Repository access and workspace lifecycle](specs/0007-cloud-workspace-lifecycle.md) | Lifecycle, bootstrap, custody and cleanup simulations implemented; live gates open. |
| [0008 Desktop workspace shell](specs/0008-desktop-workspace-shell.md)                     | Layout superseded by 0015; execution and integration limits still apply.            |
| [0009 Desktop UX and icons](specs/0009-desktop-ux-polish.md)                              | Visual system superseded by 0015; accessibility rules still apply.                  |
| [0010 Live repository pilot gates](specs/0010-live-repository-pilot-gates.md)             | The credential, authorization and isolation gates before live repository access.    |
| [0011 GitHub device sign-in pilot](specs/0011-github-device-pilot.md)                     | Implemented opt-in read-only pilot, not connected to the desktop.                   |
| [0012 Portable history](specs/0012-portable-history.md)                                   | Implemented offline export and read-only restore, with commands.                    |
| [0013 Local MVP](specs/0013-local-mvp.md)                                                 | L1 exit evidence complete. Covers CLI readiness and same-boot agent recovery.       |
| [0014 CI test determinism](specs/0014-ci-test-determinism.md)                             | Timing, browser isolation, service teardown, parallel test files and a late poll.   |
| [0015 Desktop restyle](specs/0015-desktop-restyle.md)                                     | Implemented: one conversation per workspace, direct composer, hallmark record.      |
| 0016 Website restyle, 0017 Website SEO                                                    | Maintained with the website's source, outside this repository.                      |
| [0018 Judging-changes report](specs/0018-judging-changes-report.md)                       | Implemented and retained after the real-task trial.                                 |
| [0019 Suggested commands](specs/0019-suggested-commands.md)                               | Direct approval of suggested npm commands and the verified desktop flow.            |
| [0020 The cockpit](specs/0020-cockpit.md)                                                 | Review by exception. Compact activity and the project map are in development.       |
| [0021 Local workspace lifecycle](specs/0021-local-workspace-lifecycle.md)                 | Naming, Archive, Restore and the security review of Restore.                        |

## Proposals

- [0022 Editing a roadmap](specs/0022-roadmap-editing.md) and its
  [interactive example](prototypes/roadmap-editor.html) explore local edits,
  conflict resolution and the distinction between plans and verification.

## Milestone reports

- [M0 completion](milestones/0000-completion.md): the durable engine's test and
  review evidence, with limits.
- [P1 completion](milestones/0001-completion.md): the local desktop prototype's
  native and package evidence.

## Build and contribute

The [native application icon contract](specs/0004-desktop-prototype.md#native-application-icon-in-development)
tracks the silver A on black for macOS bundles and development Dock icons.

- [README quick start](../README.md#quick-start) and [local development reference](local-development.md).
- [Testing and debugging](testing.md): the baseline, focused runs, showing a test
  catches its mistake, debugging a failure and checking the desktop app.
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
