import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { delimiter, dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import {
  archiveLocalWorkspace,
  KEEP_EVERYTHING,
} from "../src/local-archive.js";
import { git as trustedGit } from "../src/git.js";
import { restoreLocalWorkspace } from "../src/local-restore.js";
import { createLocalWorkspace } from "../src/local-worktree.js";
import { worktreeIdentity } from "../src/local-worktree-identity.js";
import { Store } from "../src/store.js";

function sh(cwd: string, ...args: string[]): string {
  return execFileSync(
    "git",
    [
      "-c",
      "user.name=Argent Test",
      "-c",
      "user.email=test@example.invalid",
      ...args,
    ],
    { cwd, encoding: "utf8" },
  ).trim();
}

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "argent-restore-")));
  const database = join(root, "db.sqlite");
  const store = new Store(database);
  t.after(() => {
    store.close();
    rmSync(root, { recursive: true, force: true });
  });
  const repo = join(root, "repo");
  mkdirSync(repo);
  sh(repo, "init", "--quiet", "--initial-branch=main");
  writeFileSync(join(repo, "README.md"), "# test\n");
  sh(repo, "add", "README.md");
  sh(repo, "commit", "--quiet", "-m", "initial");
  const worktrees = join(root, "data", "worktrees");
  return { root, database, store, repo: realpathSync(repo), worktrees };
}

/** A workspace with one commit of its own, archived with its branch kept. */
async function archived(f: ReturnType<typeof fixture>) {
  const w = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  const { worktreePath, branch } = w.local!;
  writeFileSync(join(worktreePath, "README.md"), "work in progress\n");
  sh(worktreePath, "commit", "-qam", "workspace change");
  const tip = sh(worktreePath, "rev-parse", "HEAD");
  // A finished run is part of the history the entry keeps.
  const run = f.store.createRun(w.id, "Before archive", `before-${w.id}`);
  f.store.cancel(run.id);
  const result = await archiveLocalWorkspace(
    f.store,
    f.worktrees,
    w.id,
    KEEP_EVERYTHING,
  );
  assert.equal(result.local!.archivedTip, tip);
  assert.equal(existsSync(worktreePath), false);
  return { w, worktreePath, branch, tip, run };
}

const restoreEvents = (f: ReturnType<typeof fixture>) => {
  const db = new DatabaseSync(f.database);
  try {
    return db
      .prepare(
        "SELECT round, status FROM local_restore_events ORDER BY sequence",
      )
      .all()
      .map((row) => `${row.round as number}:${row.status as string}`);
  } finally {
    db.close();
  }
};

test("restore brings back the worktree on its kept branch, and the entry can be archived and restored again", async (t) => {
  const f = fixture(t);
  const { w, worktreePath, branch, tip, run } = await archived(f);
  // A kept branch that Git has since packed is still found, and a tag of
  // the same name does not stand in for it.
  sh(f.repo, "pack-refs", "--all");
  sh(f.repo, "tag", branch, "main");
  const restored = await restoreLocalWorkspace(f.store, f.worktrees, w.id);
  assert.equal(restored.archiveStatus, undefined);
  assert.equal(restored.restoreNeedsAttention, undefined);
  assert.equal(restored.state, "running");
  assert.equal(restored.local!.archivedTip, undefined);
  assert.equal(restored.local!.worktreePath, worktreePath);
  assert.equal(
    sh(worktreePath, "symbolic-ref", "HEAD"),
    `refs/heads/${branch}`,
  );
  assert.equal(sh(worktreePath, "rev-parse", "HEAD"), tip);
  assert.equal(sh(f.repo, "rev-parse", `refs/heads/${branch}`), tip);
  assert.equal(
    readFileSync(join(worktreePath, "README.md"), "utf8"),
    "work in progress\n",
  );
  assert.equal(sh(worktreePath, "status", "--porcelain"), "");
  assert.deepEqual(
    f.store.listRuns(w.id).items.map((r) => r.id),
    [run.id],
  );
  // A retry after the confirmed restore returns the same entry.
  assert.deepEqual(
    await restoreLocalWorkspace(f.store, f.worktrees, w.id),
    restored,
  );
  assert.deepEqual(restoreEvents(f), ["0:needs_attention", "0:restored"]);
  // A turn can be accepted again.
  const next = f.store.createRun(w.id, "After restore", "after-restore");
  f.store.cancel(next.id);
  // The restored worktree is the one archive now recognises as Argent's own.
  writeFileSync(join(worktreePath, "notes.txt"), "second round\n");
  sh(worktreePath, "add", "notes.txt");
  sh(worktreePath, "commit", "-qm", "second round");
  const second = sh(worktreePath, "rev-parse", "HEAD");
  const again = await archiveLocalWorkspace(
    f.store,
    f.worktrees,
    w.id,
    KEEP_EVERYTHING,
  );
  assert.equal(again.archiveStatus, "archived");
  assert.equal(again.local!.archivedTip, second);
  // The state survives a restart, and the second restore uses the new tip.
  const reopened = new Store(f.database);
  try {
    const back = await restoreLocalWorkspace(reopened, f.worktrees, w.id);
    assert.equal(back.state, "running");
    assert.equal(sh(worktreePath, "rev-parse", "HEAD"), second);
    assert.equal(
      readFileSync(join(worktreePath, "notes.txt"), "utf8"),
      "second round\n",
    );
  } finally {
    reopened.close();
  }
  assert.deepEqual(restoreEvents(f), [
    "0:needs_attention",
    "0:restored",
    "1:needs_attention",
    "1:restored",
  ]);
  const db = new DatabaseSync(f.database);
  t.after(() => db.close());
  assert.deepEqual(
    db
      .prepare(
        "SELECT round, status FROM local_archive_history WHERE workspace_id = ? ORDER BY round, status",
      )
      .all(w.id)
      .map((row) => `${row.round as number}:${row.status as string}`),
    ["0:archived", "0:needs_attention", "1:archived", "1:needs_attention"],
  );
});

test("restore refuses, changing nothing, when the branch, repository or folder no longer match the archive", async (t) => {
  const f = fixture(t);
  const refusals: [string, () => void, () => void, RegExp, (() => void)?][] =
    [];
  const { w, worktreePath, branch, tip } = await archived(f);
  const attempt = () => restoreLocalWorkspace(f.store, f.worktrees, w.id);
  const unchanged = () => {
    const current = f.store.getWorkspace(w.id);
    assert.equal(current.archiveStatus, "archived");
    assert.equal(current.restoreNeedsAttention, undefined);
    assert.equal(current.state, "stopped");
    assert.deepEqual(restoreEvents(f), []);
  };
  const other = join(f.root, "other-checkout");
  const main = sh(f.repo, "rev-parse", "main");
  refusals.push(
    [
      "replaced branch",
      () => sh(f.repo, "update-ref", `refs/heads/${branch}`, main),
      () => sh(f.repo, "update-ref", `refs/heads/${branch}`, tip),
      /moved since it was archived/,
      // The replacement survives, and so does the archived commit.
      () => {
        assert.equal(sh(f.repo, "rev-parse", branch), main);
        assert.equal(sh(f.repo, "cat-file", "-t", tip), "commit");
      },
    ],
    [
      // Even when the reference it points to is at the recorded tip.
      "symbolic branch",
      () => {
        sh(f.repo, "branch", "kept-copy", tip);
        sh(
          f.repo,
          "symbolic-ref",
          `refs/heads/${branch}`,
          "refs/heads/kept-copy",
        );
      },
      () => {
        sh(f.repo, "update-ref", "--no-deref", `refs/heads/${branch}`, tip);
        sh(f.repo, "branch", "-D", "kept-copy");
      },
      /is now a symbolic reference/,
      () =>
        assert.equal(
          sh(f.repo, "symbolic-ref", `refs/heads/${branch}`),
          "refs/heads/kept-copy",
        ),
    ],
    [
      "deleted branch",
      () => sh(f.repo, "branch", "-D", branch),
      () => sh(f.repo, "branch", branch, tip),
      // The command it gives brings back exactly what was archived.
      new RegExp(
        `no longer exists in .*git branch ${branch} ${tip.slice(0, 7)}"`,
      ),
    ],
    [
      "branch checked out elsewhere",
      () => {
        sh(f.repo, "worktree", "add", "--quiet", other, branch);
        // Listed after it, so the message must name the right folder.
        sh(f.repo, "worktree", "add", "-q", "--detach", `${other}-z`, "main");
      },
      () => {
        sh(f.repo, "worktree", "remove", "--force", other);
        sh(f.repo, "worktree", "remove", "--force", `${other}-z`);
      },
      new RegExp(`checked out in another folder: ${other}\\. Switch`),
    ],
    [
      // Git lists the other worktree as detached, but refuses the branch.
      "branch being rebased elsewhere",
      () => {
        sh(f.repo, "worktree", "add", "--quiet", other, branch);
        // The rebase stops at its failing step and stays in progress.
        assert.throws(() =>
          sh(
            other,
            "-c",
            "sequence.editor=:",
            "rebase",
            "-q",
            "-i",
            "--exec",
            "false",
            "HEAD~1",
          ),
        );
        assert.equal(
          sh(other, "worktree", "list", "--porcelain").includes(
            `branch refs/heads/${branch}`,
          ),
          false,
        );
      },
      () => {
        sh(other, "rebase", "--abort");
        sh(f.repo, "worktree", "remove", "--force", other);
      },
      /checked out in another folder/,
    ],
    [
      "branch being bisected elsewhere",
      () => {
        sh(f.repo, "worktree", "add", "--quiet", other, branch);
        sh(other, "bisect", "start");
        sh(other, "checkout", "-q", "--detach", "HEAD");
      },
      () => {
        sh(other, "bisect", "reset");
        sh(f.repo, "worktree", "remove", "--force", other);
      },
      /checked out in another folder/,
    ],
    ...(
      [
        ["rebase-merge/head-name", branch],
        ["BISECT_START", `refs/heads/${branch}`],
      ] as const
    ).map(([file, content]): [string, () => void, () => void, RegExp] => [
      // Forms Git never writes but still honours.
      `hand-written ${file} naming ${content}`,
      () => {
        sh(f.repo, "worktree", "add", "--quiet", "--detach", other, tip);
        const admin = sh(other, "rev-parse", "--absolute-git-dir");
        mkdirSync(join(admin, "rebase-merge"), { recursive: true });
        writeFileSync(join(admin, file), `${content}\n`);
        // Git counts a bisect only while its log exists.
        if (file === "BISECT_START")
          writeFileSync(join(admin, "BISECT_LOG"), "git bisect start\n");
      },
      () => sh(f.repo, "worktree", "remove", "--force", other),
      /checked out in another folder/,
    ]),
    ...(
      [
        ["a pipe", (path: string) => execFileSync("mkfifo", [path])],
        [
          "a link to an endless file",
          (path: string) => symlinkSync("/dev/zero", path),
        ],
        ["a folder", (path: string) => mkdirSync(path)],
      ] as const
    ).map(([kind, make]): [string, () => void, () => void, RegExp] => [
      // An agent can write the shared Git folder: Restore must neither
      // wait on nor read without bound what it finds there.
      `${kind} in place of Git's rebase state`,
      () => {
        mkdirSync(join(f.repo, ".git", "rebase-merge"));
        make(join(f.repo, ".git", "rebase-merge", "head-name"));
      },
      () => rmSync(join(f.repo, ".git", "rebase-merge"), { recursive: true }),
      /rebase or bisect state in this repository could not be read/,
    ]),
    [
      "a file where Git keeps its worktree folders",
      () => writeFileSync(join(f.repo, ".git", "worktrees"), "not a folder\n"),
      () => rmSync(join(f.repo, ".git", "worktrees")),
      /rebase or bisect state in this repository could not be read/,
    ],
    [
      // Such a record still names the branch; the reason given is the record.
      "registration on the branch left at the folder",
      () => {
        sh(f.repo, "worktree", "add", "--quiet", worktreePath, branch);
        rmSync(worktreePath, { recursive: true });
      },
      () => sh(f.repo, "worktree", "prune"),
      new RegExp(`registered at ${worktreePath}\\. .*git worktree prune`),
    ],
    [
      "registration left at the folder",
      () => {
        sh(
          f.repo,
          "worktree",
          "add",
          "--quiet",
          "--detach",
          worktreePath,
          "main",
        );
        rmSync(worktreePath, { recursive: true });
      },
      () => sh(f.repo, "worktree", "prune"),
      new RegExp(`registered at ${worktreePath}\\. .*git worktree prune`),
    ],
    [
      "occupied folder",
      () => mkdirSync(worktreePath),
      () => rmSync(worktreePath, { recursive: true }),
      new RegExp(`folder already exists at ${worktreePath}, .*Move or rename`),
    ],
    [
      "moved repository",
      () => renameSync(f.repo, f.repo + "-moved"),
      () => renameSync(f.repo + "-moved", f.repo),
      /missing, moved or no longer a Git repository/,
    ],
    [
      "no longer a Git repository",
      () => renameSync(join(f.repo, ".git"), join(f.root, "repo-git-aside")),
      () => renameSync(join(f.root, "repo-git-aside"), join(f.repo, ".git")),
      /missing, moved or no longer a Git repository/,
    ],
  );
  for (const [name, change, undo, message, survives] of refusals) {
    change();
    await assert.rejects(attempt(), message, name);
    unchanged();
    survives?.();
    if (name !== "occupied folder")
      assert.equal(existsSync(worktreePath), false, name);
    undo();
  }
  // After every refusal is undone, the same entry restores normally.
  assert.equal((await attempt()).state, "running");
});

test("an archive without a recorded tip, or one still needing attention, is not restored", async (t) => {
  const f = fixture(t);
  const { w, worktreePath } = await archived(f);
  const db = new DatabaseSync(f.database);
  t.after(() => db.close());
  db.prepare(
    "UPDATE local_archive_events SET branch_tip = NULL WHERE workspace_id = ?",
  ).run(w.id);
  await assert.rejects(
    restoreLocalWorkspace(f.store, f.worktrees, w.id),
    /archived before Argent recorded its branch tip/,
  );
  db.prepare(
    "DELETE FROM local_archive_events WHERE workspace_id = ? AND status = 'archived'",
  ).run(w.id);
  assert.equal(f.store.getWorkspace(w.id).archiveStatus, "needs_attention");
  await assert.rejects(
    restoreLocalWorkspace(f.store, f.worktrees, w.id),
    /archive still needs attention/,
  );
  assert.equal(existsSync(worktreePath), false);
  assert.deepEqual(restoreEvents(f), []);
  // A workspace that was never archived is returned as it is.
  const live = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  assert.deepEqual(
    await restoreLocalWorkspace(f.store, f.worktrees, live.id),
    live,
  );
});

test("an unconfirmed restore needs attention, keeps the entry stopped and is never repeated", async (t) => {
  const f = fixture(t);
  const { w } = await archived(f);
  const finish = f.store.finishRestore.bind(f.store);
  f.store.finishRestore = () => {
    throw new Error("service lost before the outcome was recorded");
  };
  await assert.rejects(
    restoreLocalWorkspace(f.store, f.worktrees, w.id),
    /Restore outcome needs attention/,
  );
  f.store.finishRestore = finish;
  const reopened = new Store(f.database);
  try {
    const current = reopened.getWorkspace(w.id);
    assert.equal(current.restoreNeedsAttention, true);
    assert.equal(current.state, "stopped");
    assert.throws(
      () => reopened.setWorkspaceState(w.id, "running"),
      /Archive|Restore/,
    );
    assert.throws(
      () => reopened.createRun(w.id, "A task", "after-uncertain-restore"),
      /stopped/,
    );
    await assert.rejects(
      restoreLocalWorkspace(reopened, f.worktrees, w.id),
      /Restore already requested/,
    );
    assert.deepEqual(restoreEvents(f), ["0:needs_attention"]);
  } finally {
    reopened.close();
  }
});

test("two restores requested at once restore the entry once", async (t) => {
  const f = fixture(t);
  // The store admits one restore intent per archive, whatever the timing of
  // the checks before it.
  const fenced = await archived(f);
  f.store.beginRestore(fenced.w.id, fenced.tip);
  assert.throws(
    () => f.store.beginRestore(fenced.w.id, fenced.tip),
    /Restore already requested/,
  );
  const { w, worktreePath, tip } = await archived(f);
  const results = await Promise.allSettled([
    restoreLocalWorkspace(f.store, f.worktrees, w.id),
    restoreLocalWorkspace(f.store, f.worktrees, w.id),
  ]);
  const fulfilled = results.filter((r) => r.status === "fulfilled");
  assert.equal(fulfilled.length, 1, JSON.stringify(results));
  // The other request was refused before it changed anything; it never
  // marks the restore that succeeded as needing attention.
  const current = f.store.getWorkspace(w.id);
  assert.equal(current.state, "running");
  assert.equal(current.archiveStatus, undefined);
  assert.equal(current.restoreNeedsAttention, undefined);
  assert.deepEqual(restoreEvents(f), [
    "0:needs_attention",
    "0:needs_attention",
    "0:restored",
  ]);
  assert.equal(sh(worktreePath, "rev-parse", "HEAD"), tip);
  assert.equal(
    sh(f.repo, "worktree", "list", "--porcelain")
      .split("\n")
      .filter((line) => line === `worktree ${worktreePath}`).length,
    1,
  );
});

test("restore runs no repository hook, filter or fsmonitor while it fills the files", async (t) => {
  const f = fixture(t);
  const w = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  const { worktreePath } = w.local!;
  // The kept branch itself asks for the filter on every file.
  writeFileSync(join(worktreePath, ".gitattributes"), "* filter=hostile\n");
  writeFileSync(join(worktreePath, "work.txt"), "raw content\n");
  sh(worktreePath, "add", ".");
  sh(worktreePath, "commit", "-qm", "filtered files");
  const tip = sh(worktreePath, "rev-parse", "HEAD");
  await archiveLocalWorkspace(f.store, f.worktrees, w.id, KEEP_EVERYTHING);
  const marker = join(f.root, "executed");
  const command = join(f.root, "hostile-command");
  writeFileSync(
    command,
    `#!${process.execPath}\nrequire('node:fs').appendFileSync(${JSON.stringify(marker)}, process.argv.slice(2).join(' ') + '\\n'); process.exit(1);\n`,
    { mode: 0o755 },
  );
  const keys = [
    "filter.hostile.clean",
    "filter.hostile.smudge",
    "filter.hostile.process",
    "core.fsmonitor",
  ];
  const hooks = [
    "post-checkout",
    "post-index-change",
    "reference-transaction",
  ].map((hook) => join(f.repo, ".git", "hooks", hook));
  // Hostile settings are present only while Argent works: the fixture's own
  // Git calls are not hook-free.
  for (const key of keys) sh(f.repo, "config", key, command);
  sh(f.repo, "config", "filter.hostile.required", "true");
  mkdirSync(join(f.repo, ".git", "hooks"), { recursive: true });
  for (const hook of hooks)
    writeFileSync(hook, `#!/bin/sh\n${command} "$0"\n`, { mode: 0o755 });
  let restored;
  try {
    restored = await restoreLocalWorkspace(f.store, f.worktrees, w.id);
  } finally {
    for (const key of keys) sh(f.repo, "config", "--unset", key);
    sh(f.repo, "config", "--unset", "filter.hostile.required");
    for (const hook of hooks) rmSync(hook);
  }
  assert.equal(
    existsSync(marker),
    false,
    existsSync(marker) ? readFileSync(marker, "utf8") : "",
  );
  assert.equal(restored.state, "running");
  assert.equal(sh(worktreePath, "rev-parse", "HEAD"), tip);
  assert.equal(
    readFileSync(join(worktreePath, "work.txt"), "utf8"),
    "raw content\n",
  );
});

test("a restore whose Git step fails before the worktree is registered needs attention and is never repeated", async (t) => {
  const f = fixture(t);
  const { w, worktreePath, branch, tip } = await archived(f);
  // Git cannot create the worktree's administrative folder, after the
  // restore intent and the empty folder exist.
  const admin = join(f.repo, ".git", "worktrees");
  mkdirSync(admin, { recursive: true });
  chmodSync(admin, 0o500);
  await assert.rejects(
    restoreLocalWorkspace(f.store, f.worktrees, w.id),
    /Restore outcome needs attention/,
  );
  chmodSync(admin, 0o700);
  const reopened = new Store(f.database);
  try {
    const current = reopened.getWorkspace(w.id);
    assert.equal(current.restoreNeedsAttention, true);
    assert.equal(current.state, "stopped");
    // Removing the cause does not let a request or a restart repeat it.
    await assert.rejects(
      restoreLocalWorkspace(reopened, f.worktrees, w.id),
      /Restore already requested/,
    );
  } finally {
    reopened.close();
  }
  assert.deepEqual(restoreEvents(f), ["0:needs_attention"]);
  // The branch never moved, and only the empty folder Argent made remains.
  assert.equal(sh(f.repo, "rev-parse", branch), tip);
  assert.deepEqual(readdirSync(worktreePath), []);
});

test("a workspace created before names existed is restored on its original branch", async (t) => {
  const f = fixture(t);
  mkdirSync(f.worktrees, { recursive: true });
  const root = realpathSync(f.worktrees);
  const id = randomUUID();
  const local = {
    repositoryPath: f.repo,
    branch: `argent/${id.slice(0, 8)}`,
    baseSha: sh(f.repo, "rev-parse", "HEAD"),
    worktreePath: join(root, id),
  };
  sh(
    f.repo,
    "worktree",
    "add",
    "--quiet",
    "-b",
    local.branch,
    local.worktreePath,
  );
  f.store.createLocalWorkspace(
    id,
    local,
    randomUUID(),
    Date.now(),
    await worktreeIdentity(root, id, local),
  );
  writeFileSync(join(local.worktreePath, "README.md"), "older work\n");
  sh(local.worktreePath, "commit", "-qam", "older work");
  const tip = sh(local.worktreePath, "rev-parse", "HEAD");
  const archived = await archiveLocalWorkspace(
    f.store,
    f.worktrees,
    id,
    KEEP_EVERYTHING,
  );
  assert.equal(archived.local!.archivedTip, tip);
  const restored = await restoreLocalWorkspace(f.store, f.worktrees, id);
  assert.equal(restored.state, "running");
  assert.equal(restored.symbol, undefined);
  assert.equal(restored.local!.branch, local.branch);
  assert.equal(
    sh(local.worktreePath, "symbolic-ref", "--short", "HEAD"),
    local.branch,
  );
  assert.equal(sh(local.worktreePath, "rev-parse", "HEAD"), tip);
  assert.equal(
    readFileSync(join(local.worktreePath, "README.md"), "utf8"),
    "older work\n",
  );
  // The recorded identity is the restored worktree's: archive accepts it.
  assert.equal(
    (await archiveLocalWorkspace(f.store, f.worktrees, id, KEEP_EVERYTHING))
      .archiveStatus,
    "archived",
  );
});

/** A Git on this machine that runs hooks named in configuration, if any. */
function configHookGit(root: string): string | undefined {
  const candidates = [
    ...(process.env.PATH ?? "").split(delimiter).filter(Boolean),
    "/usr/bin",
  ].map((directory) => join(directory, "git"));
  for (const [index, executable] of candidates.entries()) {
    if (!existsSync(executable)) continue;
    const repo = join(root, `probe-${index}`);
    const marker = join(root, `probe-${index}-ran`);
    const run = (...args: string[]) =>
      execFileSync(executable, args, {
        cwd: repo,
        env: {
          PATH: "/usr/bin:/bin",
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_CONFIG_GLOBAL: "/dev/null",
        },
        stdio: "ignore",
      });
    try {
      mkdirSync(repo);
      run("init", "--quiet");
      run(
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@example.invalid",
        "commit",
        "--quiet",
        "--allow-empty",
        "-m",
        "probe",
      );
      run("config", "hook.probe.command", `touch '${marker}'`);
      run("config", "hook.probe.event", "reference-transaction");
      run("branch", "probe");
    } catch {
      continue;
    }
    if (existsSync(marker)) return executable;
  }
  return undefined;
}

test("trusted Git runs no hook named in repository configuration", async (t) => {
  const f = fixture(t);
  const executable = configHookGit(f.root);
  if (!executable) {
    t.skip("no Git on this machine runs hooks named in configuration");
    return;
  }
  // Argent's Git and the fixture's both resolve this Git for the test.
  const path = process.env.PATH;
  process.env.PATH = `${dirname(executable)}${delimiter}${path ?? ""}`;
  t.after(() => {
    process.env.PATH = path;
  });
  const marker = join(f.root, "config-hook-ran");
  const events = [
    "reference-transaction",
    "post-checkout",
    "post-index-change",
    "pre-commit",
  ];
  // Present only while Argent works: the fixture's own Git is not hook-free.
  const hostile = (present: boolean) => {
    // An unnamed hook (hook.command, hook.event) and named ones.
    if (present) {
      sh(f.repo, "config", "hook.command", `touch '${marker}'`);
      sh(f.repo, "config", "hook.event", "reference-transaction");
    } else {
      sh(f.repo, "config", "--unset", "hook.command");
      sh(f.repo, "config", "--unset", "hook.event");
    }
    for (const [index, event] of events.entries()) {
      const name = `hook.Hostile.${index}`;
      if (present) {
        sh(f.repo, "config", `${name}.command`, `touch '${marker}'`);
        sh(f.repo, "config", `${name}.event`, event);
      } else sh(f.repo, "config", "--remove-section", name);
    }
  };
  hostile(true);
  const w = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  hostile(false);
  const { worktreePath } = w.local!;
  writeFileSync(join(worktreePath, "README.md"), "hooked\n");
  sh(worktreePath, "commit", "-qam", "change");
  hostile(true);
  try {
    await archiveLocalWorkspace(f.store, f.worktrees, w.id, KEEP_EVERYTHING);
    const restored = await restoreLocalWorkspace(f.store, f.worktrees, w.id);
    assert.equal(restored.state, "running");
  } finally {
    hostile(false);
  }
  assert.equal(existsSync(marker), false);
});

test("a request closed before the intent changes nothing and is reported as interrupted", async (t) => {
  const f = fixture(t);
  const { w, worktreePath } = await archived(f);
  await assert.rejects(
    restoreLocalWorkspace(f.store, f.worktrees, w.id, AbortSignal.abort()),
    (error: Error) => error.name === "AbortError",
  );
  const current = f.store.getWorkspace(w.id);
  assert.equal(current.archiveStatus, "archived");
  assert.equal(current.restoreNeedsAttention, undefined);
  assert.deepEqual(restoreEvents(f), []);
  assert.equal(existsSync(worktreePath), false);
});

test("a bisect file that Git ignores does not block Restore", async (t) => {
  const f = fixture(t);
  const { w, branch, tip } = await archived(f);
  // Without its log, Git does not count the bisect, and neither does Restore.
  writeFileSync(join(f.repo, ".git", "BISECT_START"), `${branch}\n`);
  const restored = await restoreLocalWorkspace(f.store, f.worktrees, w.id);
  assert.equal(restored.state, "running");
  assert.equal(sh(f.repo, "rev-parse", `refs/heads/${branch}`), tip);
});

test("trusted Git reads hook configuration where the command does, not only where it starts", async (t) => {
  const f = fixture(t);
  const executable = configHookGit(f.root);
  if (!executable) {
    t.skip("no Git on this machine runs hooks named in configuration");
    return;
  }
  const path = process.env.PATH;
  process.env.PATH = `${dirname(executable)}${delimiter}${path ?? ""}`;
  t.after(() => {
    process.env.PATH = path;
  });
  // A hook only in the main worktree's own configuration, reached from a
  // linked worktree through --git-dir, as Argent's commit does.
  const linked = join(f.root, "linked");
  sh(f.repo, "worktree", "add", "--quiet", "--detach", linked);
  sh(f.repo, "config", "extensions.worktreeConfig", "true");
  const marker = join(f.root, "worktree-hook-ran");
  sh(f.repo, "config", "--worktree", "hook.local.command", `touch '${marker}'`);
  sh(
    f.repo,
    "config",
    "--worktree",
    "hook.local.event",
    "reference-transaction",
  );
  try {
    await trustedGit(linked, [
      `--git-dir=${join(f.repo, ".git")}`,
      "update-ref",
      "refs/heads/probe",
      "HEAD",
    ]);
  } finally {
    sh(f.repo, "config", "--worktree", "--remove-section", "hook.local");
  }
  assert.equal(existsSync(marker), false);
});
