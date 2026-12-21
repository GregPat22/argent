# Argent

**An open-source desktop app for Claude Code in local Git worktrees.** Follow
live sessions, inspect changes and run approved checks against an exact commit.
Open a GitHub draft pull request with the evidence you reviewed.
You decide what gets merged.

**Early prototype for Apple Silicon Macs, available from source.** Signed downloads are planned.
Local agents run as you. A worktree separates changes and provides no sandbox.
GitHub-URL workspaces and cloud execution are simulated.

## What works today

- **Run Claude Code.** Choose a local repository. Each local workspace gets its own
  branch and worktree. Use your CLI sign-in, choose a model and effort for a
  turn or keep the CLI defaults. Follow the transcript, send a follow-up or
  cancel. Edits-only is the default permission mode. Argent strips provider
  API-key variables from the agent environment.
- **Review a change.** Open **Changes** for the files and a bounded diff against
  the base. Select a line to draft feedback in the composer. You decide when to send it.
- **Check a commit.** Review the base commit’s commands and any recognised changes
  to tests, scripts, configuration or dependencies. After consent, Argent runs
  setup and test in a fresh checkout. Open **Checks** or choose **Refresh** to
  see whether the result still matches. The separate run action has its own consent.
- **Decide what needs you.** The sidebar and cards show each workspace’s status,
  check evidence and draft receipt. The open desktop can notify you of a new
  reason to act. A Roadmap card shows a file you select from the base commit.
- **Publish a draft.** Review and commit staged changes, then confirm the
  destination and evidence to open a draft through your GitHub CLI sign-in.
  Archiving a clean workspace keeps its branch and history. Reopening the app
  reconnects to the local service and its records.

## Quick start

The desktop development build runs on Apple Silicon Macs. Use Git and the
Node.js and npm versions listed in [Contributing](CONTRIBUTING.md). For real
agent tasks, install the official Claude Code CLI and sign in. If the CLI is
missing, outdated or signed out, the desktop explains how to fix it and keeps
your draft editable.

```sh
git clone https://github.com/GregPat22/argent.git
cd argent
npm ci
npm run desktop
```

### Reproduce an exact-commit check

1. Choose the cloned Argent repository in the desktop and create a local
   workspace. Start with a clean commit.
2. Open **Commands**. Review the base commit's `argent.json`, which specifies
   `npm ci` and `npm run check`, and choose **Approve these commands**.
3. Select **Review commit for checks**, inspect the judging-changes report and full diff, choose
   **Record consent for this commit**, then **Run checks**.
4. Open **Checks** and choose **Refresh** to see the result. After a pass,
   edit a tracked file in that workspace and refresh again. The earlier
   result is now **stale**.

If the base commit has no `argent.json`, but has a root `package-lock.json` and a
`package.json` with a test script, **Commands** offers `npm ci` and `npm test`.
Approve the suggestion, then follow steps 3 and 4. See [suggested commands](docs/specs/0019-suggested-commands.md).

The [desktop walkthrough](docs/specs/0013-local-mvp.md#l14-manual-walkthrough)
records this passing-to-stale transition, a failing check and cancellation.
For standalone API setup, the headless demo, simulation-history export, the
read-only GitHub pilot and desktop packaging, see the
[local development reference](docs/local-development.md).

## Principles

The goal is the easiest open-source environment for running several coding
agents under consistent, enforceable project rules, with evidence of completion
Argent collects itself. A passing check names its commands and exact commit.
Rules are labelled as guidance, checks, gates or prevention controls according
to what enforces them. Local execution provides no prevention control. See the [vision](VISION.md).

## Where it is going

**In development.** The [desktop interaction revision](docs/specs/0020-cockpit.md#desktop-interaction-revision-in-development)
puts the latest agent comment above an expandable log. **Roadmap → Explore
project map** shows the written plan and local worktrees. **Settings → Archived**
holds saved conversations and the option to restore a worktree.

[Codex and model choice](docs/specs/0013-local-mvp.md#l16-codex-and-model-choice) is
on `main` to try: choose Claude Code or Codex for each new workspace, and a
model and effort for each message. The CLI decides which models your sign-in
can use. In Edits only, Codex can apply patches but cannot read files. See the
[supported versions and setup](docs/local-development.md#trying-codex-in-development).

New workspaces are named after chemical elements and can be renamed. An archived
workspace can be [restored on its kept branch](docs/specs/0021-local-workspace-lifecycle.md).

Also in development, [Claude Code command requests](docs/specs/0013-local-mvp.md#claude-code-permission-requests-in-development)
let you deny a command or grant Full access for the rest of the message in
chat. Claude Code's own rules still let it run read-only and basic file
commands in the worktree without asking. To allow commands up front, choose **Permissions → Full access for one
message** beside the model. This allows any command as you, including outside
the worktree. The next message defaults to **Edits only**.

The [L1 walkthrough](docs/specs/0013-local-mvp.md#exit-evidence-for-l1)
records a pull request opened through Argent and merged by a maintainer.
Review by exception is in the app and stays after its
[real-work trial](docs/specs/0020-cockpit.md#real-work-trial-5-december-2026).
The [follow-up](docs/specs/0020-cockpit.md#trial-defect-verification) records the fixes and their verification.
Before the signed macOS download come finishing Codex and its models, readable
workspace names and removal, shipping from Argent through commit, pull request
and a merge of the exact commit Argent checked, then clean-up, and setting the
simulated cloud work aside. The checked-links experiment
follows the release. A link grants no access and carries no messages between agents.
Cursor and OpenCode come later.
Laptop-independent work starts on a host you own, followed by optional managed
cloud. See the [work queue](ROADMAP.md#work-queue). Follow the project at
[argent.build](https://argent.build/) or [@Argent_build on X](https://x.com/Argent_build).

## Development

The [documentation index](docs/README.md) lists the specifications and accepted decisions.

| Reference                                                                                                                        | What it covers                                       |
| -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| <a name="how-it-works"></a>[Architecture](ARCHITECTURE.md)                                                                       | Desktop, service, worker and store                   |
| <a name="configuration"></a>[Configuration](docs/local-development.md#configuration)                                             | Desktop data and standalone service setup            |
| <a name="local-api"></a>[Local API](docs/local-development.md#local-api)                                                         | Loopback endpoints and authentication                |
| <a name="offline-history-export-and-restore"></a>[Offline history](docs/local-development.md#offline-history-export-and-restore) | Export and restore simulation history                |
| <a name="read-only-github-pilot"></a>[GitHub pilot](docs/local-development.md#read-only-github-pilot)                            | Opt-in, read-only sign-in                            |
| <a name="project-layout"></a>[Development reference](docs/local-development.md#development)                                      | Commands, native smoke, packaging and project layout |

## Contributing, security and license

Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request; work starts
from a written spec with acceptance criteria. Coding agents should follow
[AGENTS.md](AGENTS.md). Report vulnerabilities privately as described in
[SECURITY.md](SECURITY.md), not in public issues.

Argent is original code released under the [MIT license](LICENSE). The bundled
Lucide icons keep their own license notices in [ui/icons](ui/icons/README.md).
