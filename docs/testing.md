# Testing and debugging

How people and coding agents test a change to Argent and find the cause of a
failure. [AGENTS.md](../AGENTS.md#8-verify-and-report-honestly) sets the rules;
this guide gives the commands and what each result means. Each section ends in
something you can observe, so you know whether the step worked.

## 1. Start from a known baseline

Before changing anything, record the commit (`git rev-parse HEAD`), Node, npm
and Git versions, and run what CI runs:

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run check
```

`npm run check` checks formatting, compiles with strict types (the first type
error stops it before any test runs) and runs every test file, four at once,
each in its own process. The end of its output reports `# tests`, `# pass`,
`# fail` and `# skipped`. A baseline is usable when `fail` and `skipped` are 0.

If the baseline fails, run the same commands on unchanged `main` in a separate
worktree before you conclude anything. `listen EPERM` means the environment
forbids loopback listening; it is not a product defect.

## 2. Run the smallest relevant test

Tests run from the compiled `dist/` directory, so rebuild after every source or
test edit:

```sh
npm run build
node --test --test-concurrency=1 dist/tests/local-checks.test.js
node --test --test-concurrency=1 --test-name-pattern="nonzero setup" dist/tests/local-checks.test.js
```

`npx tsc` is enough to rebuild when only TypeScript changed. Start from the
files for the workflow you are changing:

| Workflow                                               | Test files in `tests/`                                                                          |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| Submit, claim, cancel, reconnect and recover           | `store`, `worker`, `contention`, `process`, `local-recovery`                                    |
| Review commands, consent and run an exact-commit check | `local-command-candidate`, `local-command-consent`, `local-checks`, `renderer-checks`           |
| Commit, publish a draft and archive                    | `local-commit`, `local-publication`, `local-worktree`, `renderer-archive`                       |
| Names, rename, Archive and Restore                     | `workspace-names`, `local-restore`, `local-lifecycle-crash`, `renderer-archive`                 |
| Agent permissions, versions and sign-in                | `claude-permissions`, `codex`                                                                   |
| Follow the right workspace in the desktop              | `renderer-refresh`, `renderer-attention`, `desktop-summaries` and the desktop smoke (section 5) |

## 3. Show that a test catches the mistake it is for

A passing test only matters if it fails when the behavior breaks. For an
important rule (freshness, no replay, files kept on archive), break the rule
on purpose and watch the test fail:

1. Check the source file has no uncommitted changes: `git diff --quiet -- <file>`.
2. Make one small wrong change of the kind a real defect would make, for
   example report a check as current when its freshness cannot be read.
3. Rebuild with `npx tsc` and run the focused tests from section 2.
4. Restore the file with `git checkout -- <file>` and confirm `git status` is
   clean. Never commit the wrong change.

If a test fails on the assertion for that rule, the rule is covered. If every
test still passes, find out why before moving on. Either another guard enforces
the same rule (name it, by file and line), or an assertion is missing: add a
test that fails on the wrong change and passes on the original code. The
[recorded sensitivity check](specs/0014-ci-test-determinism.md#test-sensitivity-check-12-december-2026)
shows both outcomes.

## 4. Debug from the first wrong observation

When a test fails, save the test name, commit, command, expected and actual
values before retrying anything. Then:

1. Reproduce the smallest case with `--test-name-pattern`.
2. Run the same case on unchanged `main` to learn whether your change caused it.
3. Follow the data until the first place it is wrong: renderer, desktop bridge
   or HTTP route, store transaction, worker, child process or Git, and back to
   the view. For example, if the desktop shows a pass after an edit, compare
   the Git state, the fresh check response and the rendered workspace, in that
   order.
4. For a timeout, record the last stage reached, the lease or deadline and
   whether the child process exited. Order events with a controlled clock or an
   explicit fixture signal, as [spec 0014](specs/0014-ci-test-determinism.md)
   does; keep real processes for crash, contention and cleanup tests.

A single passing retry does not resolve an intermittent failure. A fix is
shown when a regression test fails before it and passes after it, the
surrounding test file passes and `npm run check` passes.

## 5. Check the desktop app and the packaged app

On macOS, after the install in section 1:

```sh
node node_modules/electron/install.js
npm run desktop:smoke
npm run desktop:smoke -- commands
```

The smoke test drives the real Electron app through the suites `welcome`,
`workspace`, `commands`, `suggestions` and `permissions`, printing one JSON line per suite
with `"passed":true`. The last `stage` line printed is where a failing suite
stopped. It uses fake agent CLIs, so it does not show that a real
signed-in CLI works.

Keep the Mac awake, unlocked and the display on throughout the run. Leave
focus with the walkthrough. `welcome` sends Tab to the focused window and
checks the visible focus ring. `workspace` deliberately hides the window and
checks both Chromium's visibility state and the renderer's pause marker.
Sleep can also consume the 15-second wall-clock wait for either condition.

A locked start or a lock, suspend or resume reported by Electron during the
walkthrough fails the suite with `Desktop smoke inconclusive`. Display sleep
alone can go unreported. The conditional reminder on timeout is not evidence
of sleep. If the screen went off, keep the first failure and rerun that suite
awake (for example `node dist/scripts/desktop-smoke.js welcome` after a build).
For an awake timeout, compare window focus with the active control and
`focusVisible`, or compare `hidden` with `pauseMarker`. A hidden window is
expected at the pause check. A stalled renderer may never return these details.

To test the packaged app, follow the `desktop` job in
[the CI workflow](../.github/workflows/ci.yml): `npm run desktop:package`,
verify the archive's checksum, contents and notices, extract it and run the
smoke test again with `ARGENT_PACKAGED_EXECUTABLE` set to the extracted
`Argent.app/Contents/MacOS/Argent`.

On GitHub, the `desktop` job sometimes gets no Mac: it ends as cancelled after
about 15 minutes with no steps, which says nothing about the change. The
[rerun workflow](../.github/workflows/rerun-unstarted.yml) reruns only such a
job, for up to 20 attempts, and never one that started and failed. Attempts
alternate between macOS 26 and macOS 15, so name the attempt's system when it
matters.

## 6. Report what happened

Give the commit, each command, its exit status, test counts and duration, any
failure with its first failing assertion, and what was not checked. Keep local
results, hosted CI, human review and real-account evidence separate. Keep raw
logs out of Git.
