# Engineering instructions

These rules apply to every contributor: people and AI coding agents of any kind
(Codex, Claude, Cursor, Copilot, Gemini and others). `CLAUDE.md`, `GEMINI.md` and
`.github/copilot-instructions.md` only point here; this file is the single source
of truth. If a rule here conflicts with an agent's default habits, this file wins.

Before making changes, read README.md, ARCHITECTURE.md, ROADMAP.md, the relevant
`docs/specs/` file and docs/DECISIONS.md. What to work on next, in order, is the
[work queue](ROADMAP.md#work-queue); what you must not decide alone is
[section 9](#9-when-to-stop-and-ask). Before completing substantial work,
update the relevant specification, decision entry and documentation with the
evidence, limits and next steps.

Start with [the current task](ROADMAP.md#start-here) and the first open
queue row. Compare its completion criteria with the evidence on this build.
If they disagree, identify the gap before proposing changes. Design only the
current step in detail. After verifying it, record what changed, what remains
unknown and whether the next priority still makes sense. Keep proposals
separate from accepted decisions. Section 9 applies to real runs, changes of
scope or order and marking work complete.

## 1. This repository is public: what may be committed

Everything committed here is published, and Git history is permanent: deleting a
file later does not unpublish it. Check before you commit, not after.

Never commit:

- **Internal process:** prompts written to agents, narration of who asked for or
  approved something, work logs, handoffs, session or chat transcripts.
- **Business material:** market research, AI-generated research reports and
  commercial planning. Cited, dated technical comparisons are fine (section 3).
- **Third-party personal data:** names, handles or quotes of real people taken from
  research or social media. Cite official sources instead.
- **Live account identifiers:** GitHub user, App, installation and repository IDs,
  OAuth client IDs, key fingerprints, private repository names, local OS user IDs.
  Use placeholders (`{installation}`, `your-test-repo`) in docs and examples.
- **Credentials of any kind**, even expired or "test" ones that look real, and
  token-bearing dependency URLs.
- **Local machine details:** absolute home paths (`/Users/…`), local log paths
  (`.context/…`), personal email addresses, machine-specific tool setup.
- **Branding provenance notes** naming the tool that generated an asset. The
  project is simply "Argent".

Leave internal material out and tell the maintainers; never put it here
"temporarily". Commits use the GitHub noreply email
address, never a personal one.

## 2. Every claim must match the code

- Write in the present tense only what works on `main` today. Everything else is
  labelled planned, in development or illustrative. On `main`, the desktop app
  runs **Claude Code in local worktrees** (not a sandbox), shows changes, runs
  approved exact-commit checks and opens GitHub draft pull requests. **Codex**
  runs there too and stays labelled **in development** until work-queue item 12
  is done; always state its Edits only limit. GitHub-URL workspaces and all
  cloud work are **simulated**. Never describe other agents, cloud workspaces,
  mobile access or merging from Argent as working until they land there.
- Describe `main`, not a branch. Never write "this branch contains…", "current
  branch…" or link to a branch in a public document.
- Do not hard-code numbers that go stale (test counts, versions, dates of "latest
  status") in the website or README. Prefer a description that stays true.
- When a capability, priority or order changes, update **all** surfaces in the
  same change: README, ROADMAP.md, VISION.md, docs/DECISIONS.md, docs/README.md,
  the relevant spec, the website hero, roadmap, FAQ and open-source sections, the
  GitHub repository description and the `package.json` description. The
  website's source is maintained separately from this repository; if you
  cannot update it, tell the maintainer which of its sections must change.
- Keep shared facts identical everywhere. Today: the goal is the easiest
  open-source environment for running several coding agents under consistent,
  enforceable project rules, with evidence of completion Argent collects
  itself; rules are named by what enforces them (guidance, check, gate,
  prevention control) and Argent offers no prevention control; review by
  exception ships with the first release and was kept after its trial; before
  the release come Codex and its models,
  readable workspace names and removal, shipping from Argent up to a merge of
  the exact checked commit, and setting the simulated cloud work aside, and the
  release starts on the maintainers' go-ahead; checked links between workspaces (L2) are a planned experiment
  after Codex, and a link grants no access and carries no messages between
  agents; the first release is the local MVP (L1), real agents in isolated Git
  worktrees on the developer's computer, before any remote or cloud workspace;
  it ships with Claude Code through its official CLI and with Codex and its
  models, then come checked links, then Cursor and OpenCode; the local composer accepts per-turn Claude Code model and effort requests; work that continues with the laptop closed comes first on
  a remote host the developer owns, then in an optional managed cloud; what sets
  Argent apart is evidence it collects itself (checks it runs itself, checked
  links between workspaces, one set of project rules for every agent), and
  L1.4 checks run against the reviewed exact commit and report freshness on open or Refresh; the judging-changes
  report (spec 0018) lists recognised changes to what judges a commit (its
  tests, what the approved commands run, or its dependencies), and it is a
  check and a consent gate, never a prevention control, a security scan or a
  claim that an agent cheated;
  each workspace chooses its agent and each run a model that agent offers, and
  Argent never routes or proxies models; in local mode the agent uses
  its own official sign-in and never receives provider API-key variables; local
  execution is not a sandbox; a spend budget is not a hard spending cap.
- Never invent customer evidence, metrics, pricing, download links, availability
  or live capabilities, in code, docs or website copy.

## 3. Other products and third parties

- Argent's code, icons and assets are original or properly licensed. Do not
  describe Argent as a clone or copy of another product, and do not document
  inspecting another product's app in order to reproduce it.
- Naming another product is fine for factual interoperability (for example a
  planned importer from another tool) and for cited, dated technical comparisons.
- Do not republish third-party reports or social-media material; summarize the
  verified facts with links to primary sources.

## 4. Documentation hygiene

- Specs and reports record evidence by commit SHA and date, not by branch name or
  local log file. Keep evidence summaries; keep raw logs out of Git.
- Every relative link and anchor must resolve. When you move or rename a file,
  update every link to it in the same change.
- Use neutral wording: "the maintainers", "the product requirement", not personal
  narration. Link every new spec or report from docs/README.md.
- Run Prettier; `npm run check` fails on unformatted files.

## 5. Architecture and engineering rules

- This is a headless cloud-oriented control plane. Clients never own execution.
- The primary product is a downloadable desktop app, distributed from a website.
  Do not replace the desktop installation/launch experience with a browser-only app.
  Keep desktop packaging separate from the headless engine and workspace execution.
- Keep API, durable store, worker and provider adapters separate within one package.
- Every behavior change needs written acceptance criteria, focused implementation,
  appropriate automated tests and review of the actual diff.
- Use strict TypeScript, parameterized SQL and explicit state transitions.
- Persist a transition and its event in the same transaction. Claim work atomically.
- Client reconnect only reads state. Never replay an uncertain external side effect.
- A provider session ID is not durable process or filesystem state.
- Treat agent statements and output as untrusted. Verification evidence is independent.
- Label simulation everywhere; never call simulated work a tested pull request.
- A remote or managed control-plane host never executes repository code. Local
  mode (spec 0013) runs the agent on the developer's own computer, as the
  developer: label it as not a sandbox, and follow its security model (no shell,
  validated paths, hook-free Argent Git commands, allowlisted agent environment).
- Never log secrets, pass provider API keys or host tokens into agents or expose
  the local service beyond loopback. Hosted adapters require scoped credentials
  and isolation.
- Never silently merge, deploy, purchase or provision billable resources.
- Do not fork or replace this foundation without maintainer approval.

M0 uses SQLite on one host. PostgreSQL is required before multiple control-plane
hosts or a managed multi-tenant service. Do not put SQLite on a network filesystem.

## 6. Git and GitHub workflow

- Never push directly to `main`, and never force-push or rewrite its history.
- Work on a short topic branch, open a pull request, wait for CI, then
  squash-merge with the title `v0.0.1 type(scope): subject (#N)`, for example
  `v0.0.1 fix(website): correct the roadmap copy (#18)`. Conventional types:
  `feat`, `fix`, `docs`, `test`, `refactor`, `chore`.
- PR titles and descriptions are public too: section 1 applies to them.
- After merging, delete the branch on GitHub and fast-forward the local `main`.
  Do not leave stale branches on the public remote.

## 7. Local state and destructive actions

- Before editing, check `git status` and `git worktree list`. Another person or
  agent may be working in another worktree, possibly with a dev server running.
  Never edit, reset or switch a worktree you were not asked to use.
- Never discard work you have not inspected. Before deleting a branch, confirm it
  is merged into `main` or preserved elsewhere. Before moving a worktree to new
  code, confirm it has no uncommitted changes; prefer creating a new branch over
  `reset --hard`.
- Never use a bare `git stash` / `git stash pop`: the stash is shared by every
  worktree. Prefer a temporary commit.

## 8. Verify and report honestly

- Run `npm run check` before reporting completion. The website's source is
  maintained separately and runs its own checks. Test and debug following
  [docs/testing.md](docs/testing.md).
- If a test fails, run it on unchanged `main` before concluding whether your change
  caused it, and report the result either way. Never delete or weaken a test to
  get a pass.
- Report what actually ran, what passed, what failed and what was not checked.

## 9. When to stop and ask

Routine technical choices are yours: names, internal structure, test design,
small refactors inside the task, fixing a defect you found in the code you are
changing. Make them, and say what you chose and why in the pull request.

Stop and ask the maintainers before you:

- change what Argent is, who it is for, or how it is described (positioning,
  the hero and headline claims, the name);
- change the order or scope of milestones, add or drop a capability, or mark
  something done whose exit evidence in ROADMAP.md is not met;
- change a decision recorded as accepted in docs/DECISIONS.md, or resolve one
  listed there as open;
- weaken or work around the local security model in spec 0013, expose the
  service beyond loopback, or let a hosted component execute repository code;
- replace the foundation (engine, store, desktop shell) or add a runtime
  dependency to the engine;
- spend money or create accounts or billable resources; sign, publish, deploy
  or release anything; change repository settings;
- run a real agent against a real account, contact anyone, or post anywhere;
- delete, rewrite or discard work you did not create.

When you ask, give the decision needed, the options, your recommendation and
what you will do meanwhile. Then continue with whatever does not depend on the
answer. A proposal is not a decision: until the maintainers accept it, the
documents keep describing the approved plan, and the proposal is labelled as a
proposal wherever it is written down.

A task is finished when its "done when" in the [work queue](ROADMAP.md#work-queue)
is met, the tests for it exist and pass, section 8 has been followed, and every
surface in section 2 agrees with the result. "It compiles" and "the fake passes"
are not "it works": say which of the two you have shown.

## Before you push

1. `git diff --cached` contains nothing from section 1 (`npm test` also runs an
   automated public-content check, but it cannot catch everything).
2. Claims match `main`, and every surface listed in section 2 agrees.
3. Links resolve, Prettier passes, `npm run check` passes.
4. The PR title follows section 6, and its description is fit to publish.
