import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  watch,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { test, type TestContext } from "node:test";
import { LocalWorkspace, ScriptedAgent } from "../src/adapters.js";
import { agentEnvironment, ClaudeCodeAgent } from "../src/claude-code.js";
import { DomainError, type WorktreeEvidence } from "../src/domain.js";
import {
  archiveLocalWorkspace,
  KEEP_EVERYTHING,
  reviewLocalArchive,
  type ArchiveClass,
} from "../src/local-archive.js";
import { archiveDiscardingAll, UNREVIEWED_DISCARD } from "./archive-fixture.js";
import { makeServer } from "../src/http.js";
import {
  createLocalWorkspace,
  LocalWorktreeWorkspace,
} from "../src/local-worktree.js";
import { Store } from "../src/store.js";
import { Worker } from "../src/worker.js";
import { untrackedManifest } from "../src/worktree-evidence.js";
import { git as trustedGit } from "../src/git.js";
import { readLocalCommandConfig } from "../src/local-command-config.js";
import { inspectWorkspaceChanges } from "../src/workspace-changes.js";

const TOKEN = "local-worktree-test-token-0123456789abcdef";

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
    { cwd, stdio: ["ignore", "pipe", "pipe"] },
  )
    .toString()
    .trim();
}

function repository(root: string, name = "repo"): string {
  const path = join(root, name);
  mkdirSync(path);
  sh(path, "init", "--quiet", "--initial-branch=main");
  writeFileSync(join(path, "README.md"), "# test\n");
  sh(path, "add", "README.md");
  sh(path, "commit", "--quiet", "-m", "initial");
  return realpathSync(path);
}

const failureFixtures = {
  "usage-limit": {
    code: 1,
    result: {
      subtype: "success",
      is_error: true,
      result: "Usage limit reached. Try again after the limit resets.",
    },
  },
  "nonzero-success": {
    code: 1,
    result: {
      subtype: "success",
      is_error: false,
      result: "Claimed success despite a failed process.",
    },
  },
  "error-result": {
    code: 0,
    result: {
      subtype: "success",
      is_error: true,
      result: "The provider could not complete this request.",
    },
  },
  "untrusted-subtype": {
    code: 0,
    result: {
      subtype: "<img src=x onerror=alert(1)>success",
      is_error: false,
      result: "<script>alert('provider output')</script>",
    },
  },
  "missing-result": {
    code: 0,
    result: null,
    stderr: "Provider connection failed.",
  },
};
type FakeMode =
  | "success"
  | "screenshot"
  | "huge-result"
  | "fail"
  | "hang"
  | "resistant"
  | keyof typeof failureFixtures;

/**
 * Writes a fake `claude` CLI. It records its argv, stdin, cwd and environment
 * next to itself, then behaves according to `mode`.
 */
function fakeClaude(root: string, mode: FakeMode): string {
  const path = join(root, `claude-${mode}`);
  const record = join(root, `record-${mode}.json`);
  const pidFile = join(root, `grandchild-${mode}.pid`);
  writeFileSync(
    path,
    `#!${process.execPath}
if (process.argv.includes('--version')) { console.log('2.1.259 (Claude Code)'); process.exit(0); }
const fs = require("node:fs");
const { spawn } = require("node:child_process");
let input = "";
process.stdin.on("data", (c) => (input += c));
process.stdin.on("end", () => {
  const args = process.argv.slice(2);
  const index = args.indexOf("--session-id") + 1 || args.indexOf("--resume") + 1;
  const session = args[index];
  const records = fs.existsSync(${JSON.stringify(record)}) ? JSON.parse(fs.readFileSync(${JSON.stringify(record)}, "utf8")) : [];
  records.push({ pid: process.pid, args, input, cwd: process.cwd(), env: process.env });
  fs.writeFileSync(${JSON.stringify(record)}, JSON.stringify(records));
  const out = (event) => process.stdout.write(JSON.stringify(event) + "\\n");
  out({ type: "system", subtype: "hook_started", session_id: session });
  out({ type: "system", subtype: "init", session_id: session, model: "fake-model" });
  if (["hang", "resistant"].includes(${JSON.stringify(mode)})) {
    const child = ${JSON.stringify(mode)} === "hang"
      ? spawn("sleep", ["30"], { stdio: "ignore" })
      : spawn(process.execPath, ["-e", "process.on('SIGTERM', () => {}); setInterval(() => require('node:fs').appendFileSync('child-writes', 'x'), 20)"], { stdio: "ignore" });
    fs.writeFileSync(${JSON.stringify(pidFile)}, String(child.pid));
    out({ type: "assistant", message: { content: [{ type: "text", text: "Working for a long time" }] } });
    setInterval(() => {}, 1000);
    return;
  }
  out({ type: "assistant", message: { content: [
    { type: "text", text: "I will add a file." },
    { type: "tool_use", id: "toolu_1", name: "Write", input: { file_path: process.cwd() + "/hello.txt" } },
  ] } });
  out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_1", is_error: true, content: "denied once" }] } });
  if (${JSON.stringify(mode)} === "screenshot") {
    // The CLI repeats an image it read: once for the model, once as metadata.
    const data = "A".repeat(700_000);
    out({
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: "toolu_2", content: [{ type: "image", source: { type: "base64", media_type: "image/png", data } }] }] },
      tool_use_result: { type: "image", file: { base64: data } },
    });
  }
  if (${JSON.stringify(mode)} === "huge-result")
    out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_2", content: "A".repeat(33 << 20) }] } });
  const failure = ${JSON.stringify(failureFixtures)}[${JSON.stringify(mode)}];
  if (failure) {
    if (failure.result) out({ type: "result", ...failure.result });
    if (failure.stderr) process.stderr.write(failure.stderr + "\\n");
    process.exitCode = failure.code;
    return;
  }
  if (${JSON.stringify(mode)} === "fail") {
    out({ type: "result", subtype: "error_during_execution", is_error: true, result: "Something broke" });
    process.exit(1);
  }
  fs.writeFileSync("hello.txt", "hi\\n");
  out({ type: "result", subtype: "success", is_error: false, num_turns: 2, duration_ms: 1500, result: "done" });
});
`,
  );
  chmodSync(path, 0o755);
  return path;
}

function records(root: string, mode: string) {
  return JSON.parse(
    readFileSync(join(root, `record-${mode}.json`), "utf8"),
  ) as {
    pid: number;
    args: string[];
    input: string;
    cwd: string;
    env: Record<string, string>;
  }[];
}

function fixture(t: TestContext, mode: FakeMode = "success", data = "data") {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "argent-local-")));
  const store = new Store(join(root, "db.sqlite"));
  t.after(() => {
    store.close();
    rmSync(root, { recursive: true, force: true });
  });
  const repo = repository(root);
  const worktrees = join(root, data, "worktrees");
  const claude = fakeClaude(root, mode);
  const worker = new Worker(
    store,
    new LocalWorkspace(join(root, "sim")),
    new ScriptedAgent(1),
    // These are real-process contract tests, not short-lease timing tests.
    undefined,
    {
      workspace: new LocalWorktreeWorkspace(store, worktrees),
      agent: new ClaudeCodeAgent(store, {
        executable: claude,
        killGraceMs: 200,
        env: {
          ...process.env,
          ANTHROPIC_API_KEY: "sk-ant-should-never-reach-the-agent",
          GITHUB_TOKEN: "ghp_should_never_reach_the_agent",
        },
      }),
    },
  );
  return { root, store, repo, worktrees, worker, claude };
}

test("a local workspace is a new branch in a private worktree at HEAD", async (t) => {
  const f = fixture(t);
  const head = sh(f.repo, "rev-parse", "HEAD");
  const workspace = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  assert.equal(workspace.provider, "local-worktree");
  assert.equal(workspace.repository, f.repo);
  assert.match(workspace.local!.branch, /^argent\/[a-z]+$/);
  assert.equal(workspace.local!.baseSha, head);
  assert.equal(workspace.local!.baseRef, "refs/heads/main");
  assert.equal(workspace.local!.archivedTip, undefined);
  assert.equal(
    workspace.local!.worktreePath,
    join(realpathSync(f.worktrees), workspace.id),
  );
  assert.equal(
    sh(workspace.local!.worktreePath, "symbolic-ref", "--short", "HEAD"),
    workspace.local!.branch,
  );
  // The developer's own checkout is untouched.
  assert.equal(sh(f.repo, "symbolic-ref", "--short", "HEAD"), "main");
  assert.deepEqual(f.store.getWorkspace(workspace.id), workspace);
  assert.equal(f.store.listWorkspaces().items[0]!.id, workspace.id);
});

test("archive removes the registered worktree and retains its branch, history and receipt after restart", async (t) => {
  const f = fixture(t);
  const w = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  const sibling = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  const { worktreePath, branch } = w.local!;
  writeFileSync(join(worktreePath, "README.md"), "retained in branch\n");
  sh(worktreePath, "commit", "-qam", "workspace change");
  const head = sh(worktreePath, "rev-parse", "HEAD");
  const run = f.store.createRun(w.id, "A local task", "archive-history");
  f.store.cancel(run.id);
  const result = await archiveLocalWorkspace(
    f.store,
    f.worktrees,
    w.id,
    KEEP_EVERYTHING,
  );
  assert.equal(result.archiveStatus, "archived");
  assert.equal(result.state, "stopped");
  assert.equal(result.local!.archivedTip, head);
  assert.equal(result.local!.baseRef, "refs/heads/main");
  assert.equal(existsSync(worktreePath), false);
  assert.equal(existsSync(sibling.local!.worktreePath), true);
  assert.equal(sh(f.repo, "rev-parse", branch), head);
  assert.equal(sh(f.repo, "show", branch + ":README.md"), "retained in branch");
  const reopened = new Store(join(f.root, "db.sqlite"));
  try {
    assert.equal(reopened.listRuns(w.id).items[0]?.id, run.id);
    assert.deepEqual(reopened.getWorkspace(w.id), result);
    assert.throws(() => reopened.setWorkspaceState(w.id, "running"), /Archive/);
    assert.throws(
      () => reopened.createRun(w.id, "A new task", "after-archive"),
      /stopped/,
    );
    assert.throws(
      () => reopened.lifecycle.request(w.id, "create", "after-archive"),
      /archive/,
    );
    // A retry can return history even if the old location is occupied again.
    mkdirSync(worktreePath);
    assert.deepEqual(
      await archiveLocalWorkspace(
        reopened,
        f.worktrees,
        w.id,
        UNREVIEWED_DISCARD,
      ),
      result,
    );
    assert.equal(existsSync(worktreePath), true);
  } finally {
    reopened.close();
  }
});

test("the base branch is recorded only when it is a direct local branch at the base commit", async (t) => {
  const f = fixture(t);
  const head = sh(f.repo, "rev-parse", "HEAD");
  sh(f.repo, "checkout", "-q", "--detach");
  const detached = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  assert.equal(detached.local!.baseSha, head);
  assert.equal(detached.local!.baseRef, undefined);
  sh(f.repo, "checkout", "-q", "-b", "feature/base");
  const named = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  assert.equal(named.local!.baseRef, "refs/heads/feature/base");
  // A branch ref that is itself symbolic is never followed or recorded.
  sh(f.repo, "symbolic-ref", "refs/heads/alias", "refs/heads/feature/base");
  sh(f.repo, "symbolic-ref", "HEAD", "refs/heads/alias");
  const aliased = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  assert.equal(aliased.local!.baseRef, undefined);
  sh(f.repo, "symbolic-ref", "HEAD", "refs/heads/main");
  // The record survives a restart and is refused if it is not a branch ref.
  const reopened = new Store(join(f.root, "db.sqlite"));
  t.after(() => reopened.close());
  assert.equal(
    reopened.getWorkspace(named.id).local!.baseRef,
    "refs/heads/feature/base",
  );
  const db = new DatabaseSync(join(f.root, "db.sqlite"));
  t.after(() => db.close());
  for (const bad of [
    "refs/tags/v1",
    "HEAD",
    "refs/heads/a..b",
    "refs/heads/",
  ]) {
    db.prepare(
      "UPDATE local_worktrees SET base_ref = ? WHERE workspace_id = ?",
    ).run(bad, named.id);
    assert.throws(() => reopened.getWorkspace(named.id), /base record/, bad);
  }
});

test("an archive records its tip with the intent, so a restart can still read it", async (t) => {
  const f = fixture(t);
  const w = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  assert.throws(
    () =>
      f.store.beginArchive(
        w.id,
        f.store.archiveIdentity(w.id),
        f.store.archiveWriterGeneration(w.id),
        false,
        "not a commit",
      ),
    /archive record/,
  );
  f.store.beginArchive(
    w.id,
    f.store.archiveIdentity(w.id),
    f.store.archiveWriterGeneration(w.id),
    false,
    w.local!.baseSha,
  );
  const db = new DatabaseSync(join(f.root, "db.sqlite"));
  t.after(() => db.close());
  assert.equal(
    db
      .prepare(
        "SELECT branch_tip FROM local_archive_events WHERE workspace_id = ? AND status = 'needs_attention'",
      )
      .get(w.id)!.branch_tip,
    w.local!.baseSha,
  );
  // Not yet confirmed: no archived tip is shown.
  assert.equal(f.store.getWorkspace(w.id).local!.archivedTip, undefined);
  assert.equal(
    f.store.finishArchive(w.id).local!.archivedTip,
    w.local!.baseSha,
  );
});

test("archive preserves staged, unstaged, untracked and ignored files by default; explicit discard retains the commit", async (t) => {
  const f = fixture(t);
  const w = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  const { worktreePath: dir, branch } = w.local!;
  const file = join(dir, "README.md");
  const check = async () => {
    await assert.rejects(
      archiveLocalWorkspace(f.store, f.worktrees, w.id, KEEP_EVERYTHING),
      /uncommitted|ignored/,
    );
    assert.equal(f.store.getWorkspace(w.id).archiveStatus, undefined);
    assert.equal(existsSync(dir), true);
  };
  writeFileSync(file, "staged\n");
  sh(dir, "add", "README.md");
  await check();
  sh(dir, "reset", "-q", "HEAD", "--", "README.md");
  await check();
  sh(dir, "restore", "README.md");
  writeFileSync(join(dir, "local.txt"), "untracked");
  await check();
  unlinkSync(join(dir, "local.txt"));
  writeFileSync(join(dir, ".gitignore"), "scratch\n");
  sh(dir, "add", ".gitignore");
  sh(dir, "commit", "-qm", "ignore scratch file");
  writeFileSync(join(dir, "scratch"), "ignored");
  await check();
  const head = sh(dir, "rev-parse", "HEAD");
  await archiveDiscardingAll(f.store, f.worktrees, w.id);
  assert.equal(sh(f.repo, "rev-parse", branch), head);
  assert.equal(existsSync(dir), false);
});

/** A committed worktree whose .gitignore covers what a real project ignores. */
async function ignoring(t: TestContext) {
  const f = fixture(t);
  const w = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  const dir = w.local!.worktreePath;
  writeFileSync(
    join(dir, ".gitignore"),
    "node_modules/\n.env.local\nbuild/\n*.log\n",
  );
  sh(dir, "add", ".gitignore");
  sh(dir, "commit", "-qm", "ignore local files");
  const write = (path: string, text = "x") => {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  return {
    ...f,
    w,
    dir,
    write,
    review: () => reviewLocalArchive(f.store, f.worktrees, w.id),
    archive: (discard: ArchiveClass[], reviewIdentity: string | null) =>
      archiveLocalWorkspace(f.store, f.worktrees, w.id, {
        discard,
        reviewIdentity,
      }),
  };
}

test("an archive review separates uncommitted work, ignored files and folders tools recreate", async (t) => {
  const f = await ignoring(t);
  const clean = await f.review();
  assert.deepEqual(
    [clean.changes, clean.ignored, clean.rebuildable],
    [0, 0, 0].map((total) => ({ total, items: [] })),
  );
  f.write("node_modules/a/index.js");
  f.write("node_modules/b/index.js");
  f.write("packages/app/node_modules/c.js");
  f.write(".env.local", "KEY=1");
  f.write("build/out.js");
  f.write("logs/today.log");
  // Named like a cache, but nothing ignores it: it may be work.
  f.write("tools/__pycache__/notes.txt");
  f.write("new/deep/file.txt");
  writeFileSync(join(f.dir, "README.md"), "edited\n");
  mkdirSync(join(f.dir, "empty"));
  const review = await f.review();
  assert.deepEqual(review.rebuildable, {
    total: 2,
    items: [
      { path: "node_modules/", files: 2 },
      { path: "packages/app/node_modules/", files: 1 },
    ],
  });
  assert.deepEqual(review.ignored.items, [
    { path: ".env.local", files: 1 },
    { path: "build/", files: 1 },
    { path: "logs/today.log", files: 1 },
  ]);
  assert.deepEqual(review.changes.items, [
    { path: "README.md", files: 1 },
    { path: "empty/", files: 0 },
    { path: "new/", files: 1 },
    { path: "tools/", files: 1 },
  ]);
  assert.equal(existsSync(join(f.dir, ".env.local")), true);
  assert.equal(f.store.getWorkspace(f.w.id).archiveStatus, undefined);
});

test("agreeing to delete node_modules never deletes .env.local or uncommitted work", async (t) => {
  const f = await ignoring(t);
  f.write("node_modules/a.js");
  f.write(".env.local", "KEY=1");
  const first = await f.review();
  const kept = async (choice: Promise<unknown>, reason: RegExp) => {
    await assert.rejects(choice, reason);
    assert.equal(existsSync(join(f.dir, ".env.local")), true);
    assert.equal(existsSync(join(f.dir, "node_modules/a.js")), true);
    assert.equal(f.store.getWorkspace(f.w.id).archiveStatus, undefined);
  };
  await kept(f.archive([], null), /uncommitted or ignored/);
  await kept(f.archive(["rebuildable"], first.identity), /Nothing was removed/);
  // An edit after the list was shown needs a new look, even at the same path.
  f.write(".env.local", "KEY=changed");
  await kept(
    f.archive(["ignored", "rebuildable"], first.identity),
    /changed after they were listed/,
  );
  const second = await f.review();
  f.write("late.txt");
  await kept(
    f.archive(["ignored", "rebuildable"], second.identity),
    /uncommitted|changed after/,
  );
  await kept(
    f.archive(["changes", "ignored", "rebuildable"], second.identity),
    /changed after they were listed/,
  );
  unlinkSync(join(f.dir, "late.txt"));
  // A cache that a tool rewrites meanwhile does not ask again.
  f.write("node_modules/b.js");
  const { identity } = await f.review();
  f.write("node_modules/c.js");
  const done = await f.archive(["ignored", "rebuildable"], identity);
  assert.equal(done.archiveStatus, "archived");
  assert.equal(existsSync(f.dir), false);
});

/** Ways a tracked file can differ from its commit while Git's status is silent. */
const HIDING: Record<string, (dir: string) => void> = {
  "--assume-unchanged": (dir) =>
    void sh(dir, "update-index", "--assume-unchanged", "README.md"),
  "--skip-worktree": (dir) =>
    void sh(dir, "update-index", "--skip-worktree", "README.md"),
};

for (const [name, hide] of Object.entries(HIDING))
  test(`an edit hidden with ${name} is listed by name and never deleted unseen`, async (t) => {
    const f = await ignoring(t);
    const file = join(f.dir, "README.md");
    hide(f.dir);
    // Listed alone, and still listed once an ordinary change is beside it.
    writeFileSync(file, "hidden edit\n");
    assert.equal(sh(f.dir, "status", "--porcelain"), "");
    const hidden = { path: "README.md", files: 1, hidden: true };
    assert.deepEqual((await f.review()).changes, { total: 1, items: [hidden] });
    await assert.rejects(f.archive([], null), /uncommitted or ignored/);
    f.write("second.txt");
    const both = await f.review();
    assert.deepEqual(both.changes.items, [
      hidden,
      { path: "second.txt", files: 1 },
    ]);
    // Editing it again after the list was shown needs a new look.
    writeFileSync(file, "a later hidden edit\n");
    await assert.rejects(
      f.archive(["changes"], both.identity),
      /changed after they were listed/,
    );
    // So does the first edit, made only after a review that found it clean.
    writeFileSync(file, sh(f.dir, "show", "HEAD:README.md") + "\n");
    const clean = await f.review();
    assert.deepEqual(clean.changes.items, [{ path: "second.txt", files: 1 }]);
    writeFileSync(file, "work after the review\n");
    await assert.rejects(
      f.archive(["changes"], clean.identity),
      /changed after they were listed/,
    );
    assert.equal(readFileSync(file, "utf8"), "work after the review\n");
    assert.equal(f.store.getWorkspace(f.w.id).archiveStatus, undefined);
    // Agreeing to exactly what is listed still works.
    const { identity } = await f.review();
    const done = await f.archive(["changes"], identity);
    assert.equal(done.archiveStatus, "archived");
  });

test("a mode change and a missing file that Git's status leaves out are listed", async (t) => {
  const f = await ignoring(t);
  sh(f.dir, "config", "core.fileMode", "false");
  chmodSync(join(f.dir, "README.md"), 0o755);
  sh(f.dir, "update-index", "--skip-worktree", ".gitignore");
  unlinkSync(join(f.dir, ".gitignore"));
  assert.equal(sh(f.dir, "status", "--porcelain"), "");
  assert.deepEqual((await f.review()).changes.items, [
    { path: ".gitignore", files: 0, hidden: true },
    { path: "README.md", files: 1, hidden: true },
  ]);
});

test("a settings file inside node_modules is its own item, also when it arrives after the review", async (t) => {
  const f = await ignoring(t);
  const settings = join(f.dir, "node_modules/.env.local");
  f.write("node_modules/pkg/index.js");
  f.write("node_modules/pkg/.env.example");
  // Dependencies alone, with the template a package ships, stay one tick.
  const plain = await f.review();
  assert.equal(plain.ignored.total, 0);
  assert.deepEqual(plain.rebuildable.items, [
    { path: "node_modules/", files: 2 },
  ]);
  f.write("node_modules/.env.local", "KEY=only copy");
  await assert.rejects(
    f.archive(["rebuildable"], plain.identity),
    /changed after they were listed/,
  );
  assert.equal(readFileSync(settings, "utf8"), "KEY=only copy");
  const mixed = await f.review();
  assert.deepEqual(mixed.ignored.items, [
    { path: "node_modules/.env.local", files: 1 },
  ]);
  assert.deepEqual(mixed.rebuildable.items, [
    { path: "node_modules/", files: 2 },
  ]);
  await assert.rejects(
    f.archive(["rebuildable"], mixed.identity),
    /Nothing was removed/,
  );
  const done = await f.archive(["ignored", "rebuildable"], mixed.identity);
  assert.equal(done.archiveStatus, "archived");
});

test("a regular file with a dependency folder's name counts as an ignored file", async (t) => {
  const f = await ignoring(t);
  writeFileSync(join(f.dir, ".gitignore"), "node_modules\n");
  sh(f.dir, "commit", "-qam", "ignore the name");
  f.write("node_modules", "notes kept here");
  const review = await f.review();
  assert.equal(review.rebuildable.total, 0);
  assert.deepEqual(review.ignored.items, [{ path: "node_modules", files: 1 }]);
});

test("archive refuses a locked, replaced, nested or historically unrecorded worktree even with discard", async (t) => {
  const f = fixture(t);
  const w = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  const dir = w.local!.worktreePath;
  // The person had already looked at this worktree and ticked everything.
  const { identity } = await reviewLocalArchive(f.store, f.worktrees, w.id);
  const choice = { ...UNREVIEWED_DISCARD, reviewIdentity: identity };
  const refuse = async () => {
    await assert.rejects(
      reviewLocalArchive(f.store, f.worktrees, w.id),
      DomainError,
    );
    await assert.rejects(
      archiveLocalWorkspace(f.store, f.worktrees, w.id, choice),
      DomainError,
    );
    assert.equal(existsSync(dir), true);
    assert.equal(f.store.getWorkspace(w.id).archiveStatus, undefined);
  };
  sh(f.repo, "worktree", "lock", dir);
  await refuse();
  sh(f.repo, "worktree", "unlock", dir);
  const other = dir + "-original";
  renameSync(dir, other);
  mkdirSync(dir);
  renameSync(join(other, ".git"), join(dir, ".git"));
  await refuse();
  renameSync(join(dir, ".git"), join(other, ".git"));
  rmSync(dir, { recursive: true });
  renameSync(other, dir);
  const nested = join(dir, "nested");
  mkdirSync(nested);
  sh(nested, "init", "-q");
  await refuse();
  rmSync(nested, { recursive: true });
  mkdirSync(nested);
  sh(nested, "init", "-q", "--bare");
  await refuse();
  rmSync(nested, { recursive: true });
  const db = new DatabaseSync(join(f.root, "db.sqlite"));
  try {
    db.prepare(
      "UPDATE local_worktrees SET creation_identity = NULL WHERE workspace_id = ?",
    ).run(w.id);
  } finally {
    db.close();
  }
  await assert.rejects(
    archiveLocalWorkspace(f.store, f.worktrees, w.id, choice),
    /No creation identity/,
  );
  assert.equal(existsSync(dir), true);
});

test("a workspace whose folders moved says which one, and works again once it is back", async (t) => {
  const f = fixture(t);
  const w = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  const { worktreePath: dir, branch } = w.local!;
  const adapter = new LocalWorktreeWorkspace(f.store, f.worktrees);
  // Every way in, not only Archive: a turn, Changes and the commands.
  const refused = async (reason: RegExp) => {
    for (const read of [
      () => reviewLocalArchive(f.store, f.worktrees, w.id),
      () => archiveLocalWorkspace(f.store, f.worktrees, w.id, KEEP_EVERYTHING),
      () => adapter.prepare(f.store.getWorkspace(w.id)),
      () => inspectWorkspaceChanges(f.store, f.worktrees, w.id),
      () => readLocalCommandConfig(f.store, f.worktrees, w.id),
    ])
      await assert.rejects(read, reason);
    assert.equal(f.store.getWorkspace(w.id).archiveStatus, undefined);
  };
  renameSync(f.repo, f.repo + "-moved");
  await refused(
    /repository folder .*\/repo is missing.*put it back at that path/,
  );
  mkdirSync(f.repo);
  await refused(/repo is no longer a Git repository/);
  rmSync(f.repo, { recursive: true });
  renameSync(f.repo + "-moved", f.repo);
  renameSync(dir, dir + "-moved");
  await refused(new RegExp(`worktree folder is missing.*branch ${branch}`));
  renameSync(dir + "-moved", dir);
  assert.equal(
    (await archiveLocalWorkspace(f.store, f.worktrees, w.id, KEEP_EVERYTHING))
      .archiveStatus,
    "archived",
  );
});

test("an archive refusal names what is in the way and what to do", async (t) => {
  const f = fixture(t, "success", "it's user data");
  const w = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  const dir = w.local!.worktreePath;
  const refused = (reason: RegExp) =>
    assert.rejects(reviewLocalArchive(f.store, f.worktrees, w.id), reason);
  sh(f.repo, "worktree", "lock", dir);
  await refused(/locked\. Unlock it with "git worktree unlock/);
  // The printed command works as it is, in a path with a space and a quote.
  const locked = await reviewLocalArchive(f.store, f.worktrees, w.id).catch(
    (error: Error) => error.message,
  );
  const [, command, where] = /"(git .+)" in (.+), then/.exec(String(locked))!;
  execFileSync("/bin/sh", ["-c", command!], { cwd: where });
  sh(dir, "switch", "-qc", "elsewhere");
  await refused(
    new RegExp(`on elsewhere, expected .*git switch ${w.local!.branch}`),
  );
  sh(dir, "switch", "-q", "--detach");
  await refused(/not on a branch\. Finish any rebase/);
  sh(dir, "switch", "-q", w.local!.branch);
  mkdirSync(join(dir, "vendor", "lib"), { recursive: true });
  sh(join(dir, "vendor", "lib"), "init", "-q");
  await refused(/"vendor\/lib" is another Git repository.*Move it out/);
  rmSync(join(dir, "vendor"), { recursive: true });
  execFileSync("mkfifo", [join(dir, "events")]);
  await refused(/"events" is a socket, pipe or device/);
  unlinkSync(join(dir, "events"));
  await reviewLocalArchive(f.store, f.worktrees, w.id);
});

test("archive fences active work and a writer which finishes during inspection, and never repeats an uncertain removal", async (t) => {
  const f = fixture(t);
  const w = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  const { worktreePath } = w.local!;
  const active = f.store.createRun(w.id, "First task", "before-inspection");
  await assert.rejects(
    archiveLocalWorkspace(f.store, f.worktrees, w.id, UNREVIEWED_DISCARD),
    /active or uncertain/,
  );
  f.store.cancel(active.id);
  const original = f.store.beginArchive.bind(f.store);
  f.store.beginArchive = (...args) => {
    const newRun = f.store.createRun(
      w.id,
      "Overlapping task",
      "during-inspection",
    );
    f.store.cancel(newRun.id);
    original(...args);
  };
  await assert.rejects(
    archiveLocalWorkspace(f.store, f.worktrees, w.id, KEEP_EVERYTHING),
    /changed/,
  );
  assert.equal(f.store.getWorkspace(w.id).archiveStatus, undefined);
  // Simulate losing the service after it committed intent, before Git answered.
  original(
    w.id,
    f.store.archiveIdentity(w.id),
    f.store.archiveWriterGeneration(w.id),
    false,
    w.local!.baseSha,
  );
  const reopened = new Store(join(f.root, "db.sqlite"));
  try {
    assert.equal(reopened.getWorkspace(w.id).archiveStatus, "needs_attention");
    assert.throws(() => reopened.setWorkspaceState(w.id, "running"), /Archive/);
    await assert.rejects(
      archiveLocalWorkspace(reopened, f.worktrees, w.id, UNREVIEWED_DISCARD),
      /Archive already requested/,
    );
    assert.equal(existsSync(worktreePath), true);
  } finally {
    reopened.close();
  }
});

test("repository paths are validated before any Git change", async (t) => {
  const f = fixture(t);
  const rejects = (path: unknown, message: RegExp) =>
    assert.rejects(
      () => createLocalWorkspace(f.store, f.worktrees, path),
      (error: unknown) =>
        error instanceof DomainError &&
        error.status === 400 &&
        message.test(error.message),
    );
  await rejects("relative/repo", /absolute/);
  await rejects(join(f.root, "missing"), /existing directory/);
  await rejects(join(f.repo, ".git"), /top-level|Git working tree/);
  mkdirSync(join(f.repo, "sub"));
  await rejects(join(f.repo, "sub"), /top-level/);
  mkdirSync(join(f.root, "plain"));
  await rejects(join(f.root, "plain"), /Git working tree/);
  const empty = join(f.root, "empty");
  mkdirSync(empty);
  sh(empty, "init", "--quiet");
  await rejects(empty, /no commits/);
  await rejects(`${f.repo}\0`, /string/);
  await rejects(f.root, /contain each other|top-level|Git working tree/);
  assert.equal(f.store.listWorkspaces().items.length, 0);
  assert.equal(sh(f.repo, "branch", "--list", "argent/*"), "");
});

test("Argent's Git commands do not run repository hooks", async (t) => {
  const f = fixture(t);
  const marker = join(f.root, "hook-ran");
  const hook = join(f.repo, ".git", "hooks", "post-checkout");
  writeFileSync(hook, `#!/bin/sh\ntouch ${JSON.stringify(marker)}\n`);
  chmodSync(hook, 0o755);
  await createLocalWorkspace(f.store, f.worktrees, f.repo);
  assert.equal(existsSync(marker), false);
});

test("a failed record removes the worktree and branch it created", async (t) => {
  const f = fixture(t);
  const original = f.store.createLocalWorkspace.bind(f.store);
  f.store.createLocalWorkspace = () => {
    throw new DomainError(500, "simulated database failure");
  };
  await assert.rejects(() =>
    createLocalWorkspace(f.store, f.worktrees, f.repo),
  );
  f.store.createLocalWorkspace = original;
  assert.equal(sh(f.repo, "branch", "--list", "argent/*"), "");
  assert.equal(sh(f.repo, "worktree", "list").split("\n").length, 1);
});

test("failed checkout rolls back its owned branch without deleting existing branches", async (t) => {
  const f = fixture(t);
  sh(f.repo, "branch", "argent/preexisting");
  const executable = execFileSync("which", ["git"], {
    encoding: "utf8",
  }).trim();
  const bin = join(f.root, "bin");
  mkdirSync(bin);
  writeFileSync(
    join(bin, "git"),
    `#!${process.execPath}
const args = process.argv.slice(2);
if (args.includes('worktree') && args.includes('add')) process.exit(1);
const result = require('node:child_process').spawnSync(${JSON.stringify(executable)}, args, { stdio: 'inherit' });
process.exit(result.status ?? 1);
`,
    { mode: 0o755 },
  );
  const oldPath = process.env.PATH;
  process.env.PATH = bin + ":" + oldPath;
  try {
    await assert.rejects(
      createLocalWorkspace(f.store, f.worktrees, f.repo),
      /Git worktree failed/,
    );
  } finally {
    process.env.PATH = oldPath;
  }
  assert.equal(
    sh(f.repo, "branch", "--list", "argent/*"),
    "argent/preexisting",
  );
  assert.equal(sh(f.repo, "worktree", "list").split("\n").length, 1);
  assert.equal(f.store.listWorkspaces().items.length, 0);
});

test("Claude Code runs in the worktree and completion is Argent's own record", async (t) => {
  const f = fixture(t);
  const workspace = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  const run = f.store.createRun(workspace.id, "Add hello.txt", "key-1");
  assert.equal(run.simulation, false);
  assert.equal(run.permissionMode, "edits");
  assert.equal(run.maxRuntimeMs, 1800000);
  assert.equal(await f.worker.tick(), true);
  assert.equal(f.store.getRun(run.id).status, "completed");

  const [call] = records(f.root, "success");
  assert.equal(call!.cwd, workspace.local!.worktreePath);
  assert.equal(call!.input, "Add hello.txt");
  assert.ok(!call!.args.includes("Add hello.txt"), "task never on argv");
  const session = f.store.agentSession(workspace.id);
  assert.deepEqual(call!.args.slice(0, 8), [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--permission-mode",
    "acceptEdits",
    "--permission-prompts",
    "none",
  ]);
  assert.deepEqual(call!.args.slice(8), ["--session-id", session.id]);
  assert.equal(session.started, true);
  assert.equal(call!.env.ANTHROPIC_API_KEY, undefined);
  assert.equal(call!.env.GITHUB_TOKEN, undefined);
  assert.equal(call!.env.HOME, process.env.HOME);

  const events = f.store.events(run.id);
  const logs = events.filter((event) => event.type === "agent.log");
  assert.ok(logs.every((event) => event.data.simulation === false));
  // A tool request and its error result carry the kind of request, as a
  // field (spec 0020, "Progress lines"); other lines carry none.
  assert.deepEqual(
    logs.map((event) => [
      event.data.kind,
      event.data.message,
      event.data.request,
    ]),
    [
      [
        "status",
        "Claude Code started: file edits allowed, other actions needing approval are denied.",
        undefined,
      ],
      ["status", "Session started (fake-model).", undefined],
      ["text", "I will add a file.", undefined],
      ["tool", "Write: hello.txt", "edit"],
      ["tool_error", "Tool error: denied once", "edit"],
      ["status", "Claude Code finished after 2 turns in 2 s.", undefined],
    ],
  );
  const evidence = f.store.evidence(run.id) as WorktreeEvidence;
  assert.equal(evidence.kind, "worktree-record");
  assert.equal(evidence.tested, false);
  assert.equal(evidence.changedFiles, 1);
  assert.equal(evidence.baseSha, workspace.local!.baseSha);
  assert.equal(evidence.headSha, workspace.local!.baseSha);
  assert.equal(evidence.branch, workspace.local!.branch);
  assert.match(evidence.diffSha256, /^[a-f0-9]{64}$/);
  assert.equal(events.at(-1)!.data.outcome, "worktree_recorded");
  assert.equal(events.at(-1)!.data.simulation, false);
  assert.deepEqual(
    f.store.latestAgentContext(
      workspace.id,
      evidence.branch,
      evidence.baseSha,
      evidence.headSha,
    ),
    { permissionMode: "edits", reportedModel: "fake-model" },
  );
  assert.equal(
    f.store.latestAgentContext(
      workspace.id,
      evidence.branch,
      evidence.baseSha,
      "a".repeat(40),
    ),
    null,
  );
  // The developer's checkout never sees the agent's file.
  assert.equal(existsSync(join(f.repo, "hello.txt")), false);
});

test("a screenshot the agent reads does not stop its run", async (t) => {
  const f = fixture(t, "screenshot");
  const workspace = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  const run = f.store.createRun(workspace.id, "Look at the window", "key");
  await f.worker.tick();
  const events = f.store.events(run.id);
  assert.equal(events.at(-1)!.data.reason, undefined);
  assert.equal(f.store.getRun(run.id).status, "completed");
  assert.ok(
    JSON.stringify(events).length < 10_000,
    "the image is not kept in Argent's record",
  );
});

test("a tool result over the limit is skipped, said in the chat, and the run completes", async (t) => {
  const f = fixture(t, "huge-result");
  const workspace = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  const run = f.store.createRun(workspace.id, "Read the manual", "key");
  await f.worker.tick();
  const events = f.store.events(run.id);
  assert.equal(events.at(-1)!.data.reason, undefined);
  assert.equal(f.store.getRun(run.id).status, "completed");
  assert.deepEqual(
    events
      .filter((event) => /skipped a result/.test(String(event.data.message)))
      .map((event) => event.data.kind),
    ["status"],
  );
  assert.ok(existsSync(join(workspace.local!.worktreePath, "hello.txt")));
});

test("follow-up runs resume the conversation; full access is explicit", async (t) => {
  const f = fixture(t);
  const workspace = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  f.store.createRun(workspace.id, "First", "key-1");
  await f.worker.tick();
  const second = f.store.createRun(
    workspace.id,
    "Second",
    "key-2",
    undefined,
    undefined,
    "full",
    { model: "sonnet", effort: "high" },
  );
  const retry = (options: unknown) =>
    f.store.createRun(
      workspace.id,
      "Second",
      "key-2",
      undefined,
      undefined,
      "full",
      options,
    );
  assert.equal(retry({ model: "sonnet", effort: "high" }).id, second.id);
  assert.throws(
    () => retry({ model: "opus", effort: "high" }),
    /different payload/,
  );
  assert.throws(
    () => retry({ model: "sonnet", effort: "low" }),
    /different payload/,
  );
  assert.throws(() => retry({ model: "--version" }), /model name/);
  assert.throws(
    () => retry({ effort: "automatic" }),
    /Unknown reasoning effort/,
  );
  await f.worker.tick();
  assert.equal(f.store.getRun(second.id).status, "completed");
  const calls = records(f.root, "success");
  const session = f.store.agentSession(workspace.id).id;
  assert.deepEqual(calls[1]!.args.slice(-2), ["--resume", session]);
  assert.deepEqual(calls[1]!.args.slice(8, -2), [
    "--model",
    "sonnet",
    "--effort",
    "high",
  ]);
  assert.equal(f.store.getRun(second.id).model, "sonnet");
  assert.equal(f.store.getRun(second.id).effort, "high");
  assert.equal(calls[1]!.args[5], "bypassPermissions");
  assert.equal(
    f.store.events(second.id).find((event) => event.type === "run.queued")!.data
      .permissionMode,
    "full",
  );
});

test("an unsuccessful agent run fails without a verification record", async (t) => {
  const f = fixture(t, "fail");
  const workspace = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  const run = f.store.createRun(workspace.id, "Break", "key");
  await f.worker.tick();
  assert.equal(f.store.getRun(run.id).status, "failed");
  const events = f.store.events(run.id);
  assert.equal(
    events.some((event) => event.type === "verification.recorded"),
    false,
  );
  assert.ok(events.some((event) => event.data.message === "Something broke"));
  assert.match(
    String(events.at(-1)!.data.reason),
    /^Claude Code failed \(exit 1\)\.$/,
  );
});

for (const mode of Object.keys(
  failureFixtures,
) as (keyof typeof failureFixtures)[]) {
  test(`${mode}: failure keeps provider detail and never trusts the result subtype`, async (t) => {
    const f = fixture(t, mode);
    const workspace = await createLocalWorkspace(f.store, f.worktrees, f.repo);
    const run = f.store.createRun(workspace.id, "Task", "failure");
    await f.worker.tick();
    const events = f.store.events(run.id);
    const failure = failureFixtures[mode];
    assert.equal(f.store.getRun(run.id).status, "failed");
    assert.equal(events.at(-1)!.type, "run.failed");
    assert.equal(
      events.at(-1)!.data.reason,
      `Claude Code failed (exit ${failure.code}).`,
    );
    assert.ok(
      events.some(
        (event) =>
          event.type === "agent.log" &&
          event.data.kind === "tool_error" &&
          // The CLI's own failure is not a tool's error: no request kind.
          event.data.request === undefined &&
          event.data.message ===
            (failure.result?.result ??
              failureFixtures["missing-result"].stderr),
      ),
    );
    assert.ok(
      events.some((event) => event.data.message === "I will add a file."),
    );
    assert.equal(
      events.some(
        (event) =>
          event.type === "verification.recorded" ||
          event.type === "run.completed",
      ),
      false,
    );
    assert.equal(await f.worker.tick(), false, "a failed run is not retried");
    assert.equal(records(f.root, mode).length, 1);
    assert.deepEqual(
      f.store.events(run.id),
      events,
      "reads and idle ticks preserve history",
    );

    if (mode === "usage-limit") {
      const session = f.store.agentSession(workspace.id);
      assert.equal(session.started, true);
      const second = f.store.createRun(
        workspace.id,
        "Explicit follow-up",
        "follow-up",
        undefined,
        undefined,
        "full",
      );
      await f.worker.tick();
      assert.equal(f.store.getRun(second.id).status, "failed");
      const calls = records(f.root, mode);
      assert.deepEqual(calls[0]!.args.slice(-2), ["--session-id", session.id]);
      assert.deepEqual(calls[1]!.args.slice(-2), ["--resume", session.id]);
      assert.equal(calls[0]!.args[5], "acceptEdits");
      assert.equal(calls[1]!.args[5], "bypassPermissions");
      assert.equal(calls[1]!.args[7], "none");
      assert.equal(f.store.getRun(second.id).permissionMode, "full");
      assert.deepEqual(
        f.store.events(run.id),
        events,
        "follow-up keeps the failed turn intact",
      );
    }
  });
}

test("cancel stops the agent's whole process group", async (t) => {
  const f = fixture(t, "hang");
  const workspace = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  const run = f.store.createRun(workspace.id, "Hang", "key");
  const tick = f.worker.tick();
  const pidFile = join(f.root, "grandchild-hang.pid");
  for (let i = 0; i < 100 && !existsSync(pidFile); i++) await delay(50);
  const grandchild = Number(readFileSync(pidFile, "utf8"));
  f.store.cancel(run.id);
  await tick;
  assert.equal(f.store.getRun(run.id).status, "cancelled");
  await delay(300);
  assert.throws(() => process.kill(grandchild, 0), "grandchild was killed");
});

test("without configured local adapters a real run fails safely", async (t) => {
  const f = fixture(t);
  const workspace = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  const run = f.store.createRun(workspace.id, "Task", "key");
  const worker = new Worker(
    f.store,
    new LocalWorkspace(join(f.root, "sim")),
    new ScriptedAgent(1),
  );
  await worker.tick();
  assert.equal(f.store.getRun(run.id).status, "failed");
  assert.equal(
    f.store.events(run.id).at(-1)!.data.reason,
    "local_execution_not_configured",
  );
  assert.equal(existsSync(join(f.root, "record-success.json")), false);
});

test("run limits and permission modes depend on the workspace kind", async (t) => {
  const f = fixture(t);
  const simulated = f.store.createWorkspace(
    "https://github.com/example/project",
  );
  assert.throws(
    () =>
      f.store.createRun(
        simulated.id,
        "Task",
        "a",
        undefined,
        undefined,
        "full",
      ),
    /no permission modes/,
  );
  assert.throws(
    () => f.store.createRun(simulated.id, "x".repeat(4001), "long"),
    /at most 4000 characters/,
  );
  assert.equal(f.store.createRun(simulated.id, "Task", "b").simulation, true);
  const local = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  assert.throws(
    () =>
      f.store.createRun(local.id, "Task", "c", undefined, undefined, "root"),
    /edits or full/,
  );
  assert.throws(
    () => f.store.createRun(local.id, "Task", "d", 7200001),
    /maxRuntimeMs/,
  );
  const run = f.store.createRun(local.id, "Task", "e", 7200000);
  // The same key with a different mode is a different request.
  assert.throws(
    () => f.store.createRun(local.id, "Task", "e", 7200000, undefined, "full"),
    /different payload/,
  );
  assert.equal(f.store.createRun(local.id, "Task", "e", 7200000).id, run.id);
});

test("the agent environment is an allowlist", () => {
  const env = agentEnvironment({
    PATH: "/usr/bin",
    HOME: "/home/dev",
    LANG: "en_US.UTF-8",
    LC_ALL: "en_US.UTF-8",
    ANTHROPIC_API_KEY: "secret",
    CLAUDE_CODE_OAUTH_TOKEN: "secret",
    OPENAI_API_KEY: "secret",
    AWS_SECRET_ACCESS_KEY: "secret",
    GH_TOKEN: "secret",
    SSH_AUTH_SOCK: "/tmp/agent",
    XDG_CONFIG_HOME: "/home/dev/.config",
  });
  assert.deepEqual(Object.keys(env).sort(), ["HOME", "LANG", "LC_ALL", "PATH"]);
  assert.ok(env.PATH!.startsWith("/usr/bin"));
  assert.ok(env.PATH!.includes("/home/dev/.local/bin"));
});

test("the API creates local workspaces only when enabled", async (t) => {
  const f = fixture(t);
  const call = async (server: ReturnType<typeof makeServer>, body: object) => {
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    t.after(() => server.close());
    const address = server.address() as { port: number };
    const response = await fetch(
      `http://127.0.0.1:${address.port}/workspaces`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify(body),
      },
    );
    return {
      status: response.status,
      body: (await response.json()) as Record<string, unknown>,
    };
  };
  const disabled = await call(makeServer(f.store, TOKEN), {
    source: "local",
    path: f.repo,
  });
  assert.equal(disabled.status, 409);
  const enabled = await call(
    makeServer(f.store, TOKEN, { worktreeRoot: f.worktrees }),
    { source: "local", path: f.repo },
  );
  assert.equal(enabled.status, 201);
  assert.equal(enabled.body.provider, "local-worktree");
});

test("an existing database gains the local execution columns", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "argent-migrate-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, "db.sqlite");
  const old = new DatabaseSync(path);
  old.exec(`
    CREATE TABLE workspaces (
      id TEXT PRIMARY KEY, repository TEXT NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('running', 'stopped')), created_at INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE runs (
      id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
      task TEXT NOT NULL, request_key TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL CHECK(status IN
        ('queued','running','cancelling','completed','failed','cancelled','needs_attention')),
      max_runtime_ms INTEGER NOT NULL, created_at INTEGER NOT NULL,
      deadline_at INTEGER, lease_token TEXT, lease_expires_at INTEGER
    ) STRICT;
    INSERT INTO workspaces VALUES ('00000000-0000-4000-8000-000000000000', 'https://github.com/example/old', 'running', 1);
    INSERT INTO runs (id, workspace_id, task, request_key, status, max_runtime_ms, created_at)
      VALUES ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000000', 'Old', 'k', 'completed', 30000, 1);
  `);
  old.close();
  const store = new Store(path);
  t.after(() => store.close());
  const workspace = store.getWorkspace("00000000-0000-4000-8000-000000000000");
  assert.equal(workspace.provider, "local-simulation");
  assert.equal(workspace.local, undefined);
  const run = store.getRun("00000000-0000-4000-8000-000000000001");
  assert.equal(run.simulation, true);
  assert.equal(run.permissionMode, "edits");
  // Restore and Delete evidence starts empty on entries that predate it.
  const columns = (table: string) => {
    const db = new DatabaseSync(path);
    try {
      return db
        .prepare(`PRAGMA table_info(${table})`)
        .all()
        .map((column) => column.name);
    } finally {
      db.close();
    }
  };
  assert.ok(columns("local_worktrees").includes("base_ref"));
  assert.ok(columns("local_archive_events").includes("branch_tip"));
});

test("cancel waits for a SIGTERM-resistant descendant after the CLI exits", async (t) => {
  const f = fixture(t, "resistant");
  const workspace = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  const run = f.store.createRun(workspace.id, "Hang", "key");
  const tick = f.worker.tick();
  const written = join(workspace.local!.worktreePath, "child-writes");
  for (let i = 0; i < 100 && !existsSync(written); i++) await delay(25);
  assert.ok(
    existsSync(written),
    "descendant must start writing before cancellation",
  );
  f.store.cancel(run.id);
  await tick;
  assert.equal(f.store.getRun(run.id).status, "cancelled");
  const content = readFileSync(written, "utf8");
  await delay(300);
  assert.equal(
    readFileSync(written, "utf8"),
    content,
    "no writes after acknowledged cancellation",
  );
});

test("closing the iterator at its first status cleans up the running CLI", async (t) => {
  const f = fixture(t, "hang");
  const workspace = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  const run = f.store.createRun(workspace.id, "Hang", "key");
  const agent = new ClaudeCodeAgent(f.store, {
    executable: join(f.root, "claude-hang"),
    killGraceMs: 50,
  });
  const iterator = agent
    .execute(run, workspace.local!.worktreePath, new AbortController().signal)
    [Symbol.asyncIterator]();
  await iterator.next();
  const record = join(f.root, "record-hang.json");
  for (let i = 0; i < 100 && !existsSync(record); i++) await delay(25);
  const pid = records(f.root, "hang")[0]!.pid;
  await iterator.return?.();
  assert.throws(() => process.kill(pid, 0));
});

for (const filter of ["clean", "smudge", "process"] as const) {
  test(`trusted Git never executes a configured ${filter} filter`, async (t) => {
    const f = fixture(t);
    writeFileSync(join(f.repo, ".gitattributes"), "*.txt filter=probe\n");
    writeFileSync(join(f.repo, "filtered.txt"), "base\n");
    sh(f.repo, "add", ".");
    sh(f.repo, "commit", "-qm", "filter fixture");
    const marker = join(f.root, "filter-ran");
    const command = join(f.root, "filter-command");
    writeFileSync(
      command,
      `#!${process.execPath}\nrequire('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran'); process.exit(42);\n`,
      { mode: 0o755 },
    );
    const included = join(f.root, "included-config");
    writeFileSync(
      included,
      `[filter "probe"]\n  ${filter} = ${command}\n  required = true\n`,
    );
    sh(f.repo, "config", "include.path", included);
    const workspace = await createLocalWorkspace(f.store, f.worktrees, f.repo);
    writeFileSync(
      join(workspace.local!.worktreePath, "filtered.txt"),
      "changed\n",
    );
    const run = f.store.createRun(workspace.id, "verify", "key");
    await new LocalWorktreeWorkspace(f.store, f.worktrees).verify(
      workspace.local!.worktreePath,
      run,
    );
    assert.equal(existsSync(marker), false);
  });
}

/** An initialized child repository whose own filter config is not in its parent. */
function hostileSubmodule(
  root: string,
  parent: string,
  state: "index" | "HEAD" | "base",
): { marker: string; gitlinkCommit: string | undefined } {
  const source = repository(root, "submodule-source");
  writeFileSync(join(source, ".gitattributes"), "*.txt filter=child\n");
  writeFileSync(join(source, "child.txt"), "initial\n");
  sh(source, "add", ".");
  sh(source, "commit", "-qm", "submodule fixture");
  sh(
    parent,
    "-c",
    "protocol.file.allow=always",
    "submodule",
    "add",
    "--quiet",
    source,
    "child",
  );
  let gitlinkCommit: string | undefined;
  if (state !== "index") {
    sh(parent, "commit", "-qm", "record submodule");
    gitlinkCommit = sh(parent, "rev-parse", "HEAD");
    // Leave the initialized child on disk, but remove its link from the index.
    sh(parent, "rm", "--cached", "child");
    if (state === "base") sh(parent, "commit", "-qm", "remove submodule");
  }
  sh(parent, "config", "diff.submodule", "diff");
  sh(parent, "config", "submodule.recurse", "true");
  sh(parent, "config", "submodule.child.ignore", "none");
  const marker = join(root, "child-filter-ran");
  const command = join(root, "child-filter");
  writeFileSync(
    command,
    `#!${process.execPath}
require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran');
process.stdin.pipe(process.stdout);
`,
    { mode: 0o755 },
  );
  sh(join(parent, "child"), "config", "filter.child.clean", command);
  writeFileSync(join(parent, "child", "child.txt"), "dirty\n");
  return { marker, gitlinkCommit };
}

for (const state of ["HEAD", "index"] as const) {
  test(`submodules in the source ${state} are rejected before creating a worktree`, async (t) => {
    const f = fixture(t);
    const { marker } = hostileSubmodule(f.root, f.repo, state);
    await assert.rejects(
      createLocalWorkspace(f.store, f.worktrees, f.repo),
      /Submodules are not supported/,
    );
    assert.equal(existsSync(marker), false);
    assert.equal(f.store.listWorkspaces().items.length, 0);
    assert.equal(sh(f.repo, "branch", "--list", "argent/*"), "");
    assert.equal(sh(f.repo, "worktree", "list").split("\n").length, 1);
  });
}

for (const state of ["index", "HEAD", "base"] as const) {
  test(`gitlinks introduced in ${state} cannot produce evidence or run child filters`, async (t) => {
    const f = fixture(t);
    const workspace = await createLocalWorkspace(f.store, f.worktrees, f.repo);
    const directory = workspace.local!.worktreePath;
    const { marker, gitlinkCommit } = hostileSubmodule(
      f.root,
      directory,
      state,
    );
    if (state === "base") {
      // Model an existing persisted workspace whose base predates this guard.
      const database = new DatabaseSync(join(f.root, "db.sqlite"));
      try {
        database
          .prepare(
            "UPDATE local_worktrees SET base_sha = ? WHERE workspace_id = ?",
          )
          .run(gitlinkCommit!, workspace.id);
      } finally {
        database.close();
      }
    }
    const run = f.store.createRun(workspace.id, "verify", "submodule");
    const adapter = new LocalWorktreeWorkspace(f.store, f.worktrees);
    await assert.rejects(
      adapter.prepare(f.store.getWorkspace(workspace.id)),
      /Submodules are not supported/,
    );
    await assert.rejects(
      adapter.verify(directory, run),
      /Submodules are not supported/,
    );
    // Defense in depth: even accidental dirty probing must not invoke child Git
    // filters. Evidence still fails above instead of silently excluding them.
    await trustedGit(directory, [
      "diff",
      "--binary",
      "--no-ext-diff",
      "--no-textconv",
      "HEAD",
    ]);
    assert.equal(existsSync(marker), false);
    assert.equal(
      f.store
        .events(run.id)
        .some((event) => event.type === "verification.recorded"),
      false,
    );
  });
}

test("worktree evidence binds untracked contents, mode and symlink target", async (t) => {
  const f = fixture(t);
  const workspace = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  const directory = workspace.local!.worktreePath;
  const run = f.store.createRun(workspace.id, "verify", "key");
  const adapter = new LocalWorktreeWorkspace(f.store, f.worktrees);
  const file = join(directory, "new.txt");
  writeFileSync(file, "one");
  const first = await adapter.verify(directory, run);
  writeFileSync(file, "two");
  const second = await adapter.verify(directory, run);
  assert.notEqual(second.diffSha256, first.diffSha256);
  chmodSync(file, 0o755);
  const executable = await adapter.verify(directory, run);
  assert.notEqual(executable.diffSha256, second.diffSha256);
  unlinkSync(file);
  symlinkSync("outside-one", file);
  const link = await adapter.verify(directory, run);
  unlinkSync(file);
  symlinkSync("outside-two", file);
  assert.notEqual(
    (await adapter.verify(directory, run)).diffSha256,
    link.diffSha256,
  );
  assert.equal(first.contentHashVersion, 2);
  assert.equal(first.changedFiles, 1);
});

test("oversized or special untracked files cannot become complete evidence", async (t) => {
  const f = fixture(t);
  const workspace = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  const directory = workspace.local!.worktreePath;
  const run = f.store.createRun(workspace.id, "verify", "key");
  const adapter = new LocalWorktreeWorkspace(f.store, f.worktrees);
  writeFileSync(join(directory, "large"), Buffer.alloc((16 << 20) + 1));
  await assert.rejects(adapter.verify(directory, run), /exceeds its limits/);
  unlinkSync(join(directory, "large"));
  execFileSync("mkfifo", [join(directory, "pipe")]);
  await assert.rejects(
    untrackedManifest(directory, Buffer.from("pipe\0")),
    /unsafe/,
  );
});

test("untracked evidence uses Git owner-execute semantics while group execute is retained", async (t) => {
  const f = fixture(t);
  const workspace = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  const directory = workspace.local!.worktreePath;
  const run = f.store.createRun(workspace.id, "verify modes", "modes");
  const adapter = new LocalWorktreeWorkspace(f.store, f.worktrees);
  const file = join(directory, "new.txt");
  writeFileSync(file, "same bytes");
  let nonExecutable: string | undefined;
  let executable: string | undefined;
  for (const mode of [0o644, 0o654, 0o754, 0o654]) {
    chmodSync(file, mode);
    const manifest = await untrackedManifest(
      directory,
      Buffer.from("new.txt\0"),
    );
    assert.equal(manifest[0]!.mode, mode & 0o100 ? "100755" : "100644");
    const record = await adapter.verify(directory, run);
    if (mode & 0o100) {
      executable = record.diffSha256;
      assert.notEqual(executable, nonExecutable);
    } else {
      nonExecutable ??= record.diffSha256;
      assert.equal(record.diffSha256, nonExecutable);
    }
    assert.equal(record.tested, false);
  }
  assert.ok(executable);
});

test("slow Git verification keeps the service responsive and the lease alive", async (t) => {
  const f = fixture(t);
  const workspace = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  const executable = execFileSync("which", ["git"], {
    encoding: "utf8",
  }).trim();
  const bin = join(f.root, "bin");
  const entered = join(f.root, "git-entered");
  const release = join(f.root, "git-release");
  mkdirSync(bin);
  writeFileSync(
    join(bin, "git"),
    `#!${process.execPath}
const { spawnSync } = require('node:child_process');
const { existsSync, writeFileSync, renameSync } = require('node:fs');
const args = process.argv.slice(2);
const run = () => { const r = spawnSync(${JSON.stringify(executable)}, args, { stdio: 'inherit' }); process.exit(r.status ?? 1); };
if (args.includes('diff') && !existsSync(${JSON.stringify(release)})) {
  writeFileSync(${JSON.stringify(entered + ".tmp")}, 'ready');
  renameSync(${JSON.stringify(entered + ".tmp")}, ${JSON.stringify(entered)});
  const timer = setInterval(() => {
    if (existsSync(${JSON.stringify(release)})) { clearInterval(timer); run(); }
  }, 20);
} else run();
`,
    { mode: 0o755 },
  );
  const oldPath = process.env.PATH;
  process.env.PATH = bin + ":" + oldPath;
  t.after(() => {
    if (oldPath === undefined) delete process.env.PATH;
    else process.env.PATH = oldPath;
  });
  const server = makeServer(f.store, TOKEN);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const shutdown = new AbortController();
  let reachedGate!: () => void;
  const ready = new Promise<void>((resolve) => {
    reachedGate = resolve;
  });
  const watcher = watch(f.root, (_event, file) => {
    if (file === "git-entered") reachedGate();
  });
  // Real process, network and cleanup timeouts remain active. Only this case's
  // ownership clock and heartbeat scheduling are advanced deliberately.
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: Date.now() });
  const heartbeat = t.mock.method(f.store, "heartbeat");
  const run = f.store.createRun(workspace.id, "Task", "slow");
  let completed = false;
  const tick = f.worker.tick(shutdown.signal).finally(() => {
    completed = true;
  });
  const initialExpiry = f.store.getRun(run.id).leaseExpiresAt!;
  const leaseMs = initialExpiry - Date.now();
  async function bounded<T>(pending: Promise<T>, label: string): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        pending,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error(label)), 10000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
  try {
    await bounded(
      Promise.race([
        ready,
        tick.then(() => {
          throw new Error("Worker settled before reaching Git gate");
        }),
      ]),
      "Git gate was not reached",
    );
    for (let i = 0; i < 5; i++) {
      t.mock.timers.tick(leaseMs / 4);
      const current = f.store.getRun(run.id);
      assert.equal(current.status, "running");
      assert.ok(current.leaseExpiresAt! > Date.now());
    }
    assert.ok(
      Date.now() > initialExpiry,
      "verification crosses the original lease",
    );
    assert.ok(f.store.getRun(run.id).leaseExpiresAt! > initialExpiry);
    assert.ok(heartbeat.mock.callCount() > 0);
    const response = await fetch(
      `http://127.0.0.1:${(server.address() as { port: number }).port}/health`,
      {
        headers: { Authorization: `Bearer ${TOKEN}` },
        signal: AbortSignal.timeout(5000),
      },
    );
    await response.arrayBuffer();
    assert.equal(response.status, 200);
    assert.equal(completed, false, "health responds while Git is gated");
    writeFileSync(release, "release");
    await bounded(tick, "Worker did not complete after releasing Git");
    assert.equal(f.store.getRun(run.id).status, "completed");
    const settledHeartbeats = heartbeat.mock.callCount();
    t.mock.timers.tick(leaseMs);
    assert.equal(
      heartbeat.mock.callCount(),
      settledHeartbeats,
      "settlement clears the heartbeat",
    );
  } finally {
    writeFileSync(release, "release");
    // Process-group cleanup uses a real clock for graceful/escalated shutdown.
    t.mock.timers.reset();
    if (!completed) shutdown.abort();
    try {
      await bounded(tick, "Worker cleanup did not finish");
    } finally {
      watcher.close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }
});

test("unsupported CLI versions fail before starting a task", async (t) => {
  const f = fixture(t);
  const executable = join(f.root, "claude-success");
  writeFileSync(
    executable,
    readFileSync(executable, "utf8").replace(
      "2.1.259 (Claude Code)",
      "2.1.258 (Claude Code)",
    ),
  );
  const workspace = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  const run = f.store.createRun(workspace.id, "Task", "old-version");
  await f.worker.tick();
  assert.equal(f.store.getRun(run.id).status, "failed");
  assert.match(
    String(f.store.events(run.id).at(-1)!.data.reason),
    /2.1.259 or newer/,
  );
  assert.equal(existsSync(join(f.root, "record-success.json")), false);
});

for (const mode of ["oversized", "invalid-result"] as const) {
  test(`invalid CLI output (${mode}) fails without evidence and cleans up`, async (t) => {
    const f = fixture(t);
    const executable = join(f.root, "claude-success");
    const pidFile = join(f.root, "stream.pid");
    writeFileSync(
      executable,
      `#!${process.execPath}
if (process.argv.includes('--version')) { console.log('2.1.259 (Claude Code)'); process.exit(0); }
require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
process.stdout.write(${JSON.stringify(mode)} === 'oversized' ? Buffer.alloc((32 << 20) + 1, 120) : JSON.stringify({type:'result',subtype:'success',is_error:'false'}) + '\\n');
setInterval(() => {}, 1000);
`,
    );
    const workspace = await createLocalWorkspace(f.store, f.worktrees, f.repo);
    const run = f.store.createRun(workspace.id, "Task", "stream");
    await f.worker.tick();
    assert.equal(f.store.getRun(run.id).status, "failed");
    assert.match(
      String(f.store.events(run.id).at(-1)!.data.reason),
      mode === "oversized"
        ? /larger event than Argent accepts \(32 MiB\)/
        : /invalid event/,
    );
    assert.equal(
      f.store
        .events(run.id)
        .some((event) => event.type === "verification.recorded"),
      false,
    );
    assert.throws(() => process.kill(Number(readFileSync(pidFile, "utf8")), 0));
  });
}

test("uncertain readiness cleanup reports the probe before any task exists", async (t) => {
  const f = fixture(t);
  const agent = new ClaudeCodeAgent(f.store, { executable: f.claude });
  t.mock.method(process, "kill", () => {
    throw Object.assign(new Error("fixture inspection failure"), {
      code: "EPERM",
    });
  });
  await assert.rejects(
    agent.checkReadiness(new AbortController().signal),
    /could not confirm the CLI readiness probe stopped.*Inspect local processes/,
  );
});

test("a tag named like the workspace branch does not stop a turn or its record", async (t) => {
  const f = fixture(t);
  const workspace = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  const { worktreePath, branch } = workspace.local!;
  // Anyone with access to the repository can add such a tag; Git then
  // shortens the branch to heads/<branch>.
  sh(f.repo, "tag", branch, "HEAD");
  const adapter = new LocalWorktreeWorkspace(f.store, f.worktrees);
  assert.equal(await adapter.prepare(workspace), worktreePath);
  writeFileSync(join(worktreePath, "README.md"), "changed\n");
  const run = f.store.createRun(workspace.id, "verify", "tag-key");
  const evidence = await adapter.verify(worktreePath, run);
  assert.equal(evidence.branch, branch);
  // A symbolic branch pointing at it is not the branch itself.
  sh(f.repo, "symbolic-ref", "refs/heads/alias", `refs/heads/${branch}`);
  sh(worktreePath, "symbolic-ref", "HEAD", "refs/heads/alias");
  await assert.rejects(adapter.prepare(workspace), /Worktree is on alias/);
  await assert.rejects(
    adapter.verify(worktreePath, run),
    /branch changed during execution/,
  );
  // Nor is the branch itself when it has become an alias of another.
  sh(worktreePath, "symbolic-ref", "HEAD", `refs/heads/${branch}`);
  sh(f.repo, "branch", "other", "HEAD");
  sh(f.repo, "symbolic-ref", `refs/heads/${branch}`, "refs/heads/other");
  await assert.rejects(adapter.prepare(workspace), /Worktree is on .* -> /);
  await assert.rejects(
    adapter.verify(worktreePath, run),
    /branch changed during execution/,
  );
  sh(f.repo, "update-ref", "--no-deref", `refs/heads/${branch}`, "other");
  // A different branch is still refused.
  sh(worktreePath, "checkout", "-q", "-b", "elsewhere");
  await assert.rejects(adapter.prepare(workspace), /Worktree is on elsewhere/);
});
