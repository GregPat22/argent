import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { archiveLocalWorkspace } from "../src/local-archive.js";
import { restoreLocalWorkspace } from "../src/local-restore.js";
import { createLocalWorkspace } from "../src/local-worktree.js";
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
  const result = await archiveLocalWorkspace(f.store, f.worktrees, w.id, false);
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
  const restored = await restoreLocalWorkspace(f.store, f.worktrees, w.id);
  assert.equal(restored.archiveStatus, undefined);
  assert.equal(restored.restoreNeedsAttention, undefined);
  assert.equal(restored.state, "running");
  assert.equal(restored.local!.archivedTip, undefined);
  assert.equal(restored.local!.worktreePath, worktreePath);
  assert.equal(sh(worktreePath, "symbolic-ref", "--short", "HEAD"), branch);
  assert.equal(sh(worktreePath, "rev-parse", "HEAD"), tip);
  assert.equal(sh(f.repo, "rev-parse", branch), tip);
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
  const again = await archiveLocalWorkspace(f.store, f.worktrees, w.id, false);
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
  const refusals: [string, () => void, () => void, RegExp][] = [];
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
  refusals.push(
    [
      "moved branch",
      () =>
        sh(
          f.repo,
          "update-ref",
          `refs/heads/${branch}`,
          sh(f.repo, "rev-parse", "main"),
        ),
      () => sh(f.repo, "update-ref", `refs/heads/${branch}`, tip),
      /moved since it was archived/,
    ],
    [
      "deleted branch",
      () => sh(f.repo, "branch", "-D", branch),
      () => sh(f.repo, "branch", branch, tip),
      /no longer exists/,
    ],
    [
      "branch checked out elsewhere",
      () => sh(f.repo, "worktree", "add", "--quiet", other, branch),
      () => sh(f.repo, "worktree", "remove", "--force", other),
      /checked out in another folder/,
    ],
    [
      "occupied folder",
      () => mkdirSync(worktreePath),
      () => rmSync(worktreePath, { recursive: true }),
      /folder already exists/,
    ],
    [
      "moved repository",
      () => renameSync(f.repo, f.repo + "-moved"),
      () => renameSync(f.repo + "-moved", f.repo),
      /missing, moved or no longer a Git repository/,
    ],
  );
  for (const [name, change, undo, message] of refusals) {
    change();
    await assert.rejects(attempt(), message, name);
    unchanged();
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
