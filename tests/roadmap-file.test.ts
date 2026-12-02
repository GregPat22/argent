import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { DomainError } from "../src/domain.js";
import { makeServer } from "../src/http.js";
import { createLocalWorkspace } from "../src/local-worktree.js";
import {
  chooseRoadmap,
  listRoadmapCandidates,
  readRoadmap,
  roadmapName,
  ROADMAP_LIMITS,
} from "../src/roadmap-file.js";
import { Store } from "../src/store.js";

function git(cwd: string, ...args: string[]) {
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
const rejected = (status: number, message?: RegExp) => (error: unknown) =>
  error instanceof DomainError &&
  error.status === status &&
  (!message || message.test(error.message));

async function fixture(t: TestContext, populate?: (repo: string) => void) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "argent-roadmap-")));
  const repo = join(root, "repo");
  mkdirSync(repo);
  git(repo, "init", "--quiet", "--initial-branch=main");
  writeFileSync(join(repo, "ROADMAP.md"), "# Plan\n\n- [x] one\n- [ ] two\n");
  populate?.(repo);
  git(repo, "add", ".");
  git(repo, "commit", "--quiet", "-m", "initial");
  const store = new Store(join(root, "store.sqlite"));
  t.after(() => {
    store.close();
    rmSync(root, { recursive: true, force: true });
  });
  const worktrees = join(root, "worktrees");
  const workspace = await createLocalWorkspace(store, worktrees, repo);
  return {
    root,
    repo,
    store,
    worktrees,
    workspace,
    directory: workspace.local!.worktreePath,
    list: (id = workspace.id) => listRoadmapCandidates(store, worktrees, id),
    read: (id = workspace.id) => readRoadmap(store, worktrees, id),
    choose: (path: unknown, id = workspace.id) =>
      chooseRoadmap(store, worktrees, id, path, () => 1234),
  };
}

/** Points the stored base at a later commit, as the gitlink tests do. */
function moveBase(t: TestContext, store: Store, baseSha: string) {
  const get = store.getWorkspace.bind(store);
  t.mock.method(store, "getWorkspace", (id: string) => {
    const original = get(id);
    return { ...original, local: { ...original.local!, baseSha } };
  });
}

test("the listing offers regular text files at the base, root first, within its bounds", async (t) => {
  const f = await fixture(t, (repo) => {
    mkdirSync(join(repo, "docs", "deep"), { recursive: true });
    writeFileSync(join(repo, "docs", "plan.markdown"), "x\n");
    writeFileSync(join(repo, "docs", "deep", "notes.txt"), "x\n");
    writeFileSync(join(repo, "NOTES.MD"), "x\n");
    writeFileSync(join(repo, "a.md"), "x\n");
    writeFileSync(join(repo, "code.ts"), "x\n");
    writeFileSync(
      join(repo, "big.md"),
      "x".repeat(ROADMAP_LIMITS.fileBytes + 1),
    );
    writeFileSync(join(repo, "edge.md"), "x".repeat(ROADMAP_LIMITS.fileBytes));
    writeFileSync(join(repo, "run.md"), "x\n");
    chmodSync(join(repo, "run.md"), 0o755);
    symlinkSync("ROADMAP.md", join(repo, "link.md"));
    writeFileSync(join(repo, "spoof\u{202e}dm.txt"), "x\n");
    writeFileSync(join(repo, "ROAD\u{200b}MAP.md"), "x\n");
    writeFileSync(join(repo, "line\nbreak.md"), "x\n");
  });
  // Files that are not at the base are never offered.
  writeFileSync(join(f.directory, "later.md"), "x\n");
  git(f.directory, "add", ".");
  git(f.directory, "commit", "--quiet", "-m", "later");
  const listed = await f.list();
  assert.equal(listed.kind, "roadmap-candidates");
  assert.equal(listed.baseSha, f.workspace.local!.baseSha);
  assert.equal(listed.truncated, false);
  assert.deepEqual(
    listed.entries.map((entry) => entry.path),
    [
      "NOTES.MD",
      "ROADMAP.md",
      "a.md",
      "edge.md",
      "run.md",
      "docs/plan.markdown",
      "docs/deep/notes.txt",
    ],
  );
  assert.equal(
    listed.entries.find((entry) => entry.path === "edge.md")!.size,
    ROADMAP_LIMITS.fileBytes,
  );
});

test("a name that is not UTF-8 elsewhere in the base is left out, not fatal", async (t) => {
  const f = await fixture(t);
  const blob = git(f.repo, "rev-parse", "HEAD:ROADMAP.md");
  // The name goes straight into Git's index: the file system may refuse it.
  execFileSync("git", ["update-index", "-z", "--index-info"], {
    cwd: f.repo,
    input: Buffer.concat([
      Buffer.from(`100644 ${blob}\t`),
      Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x2e, 0x6d, 0x64]),
      Buffer.from([0]),
    ]),
  });
  git(f.repo, "commit", "--quiet", "-m", "latin-1 name");
  moveBase(t, f.store, git(f.repo, "rev-parse", "HEAD"));
  assert.deepEqual(
    (await f.list()).entries.map((entry) => entry.path),
    ["ROADMAP.md"],
  );
  assert.equal((await f.choose("ROADMAP.md")).file?.state, "read");
});

test("the listing stops at its entry bound and says so", async (t) => {
  const f = await fixture(t, (repo) => {
    mkdirSync(join(repo, "many"));
    for (let index = 0; index < ROADMAP_LIMITS.entries + 5; index++)
      writeFileSync(
        join(repo, "many", `${String(index).padStart(4, "0")}.md`),
        "x\n",
      );
  });
  const listed = await f.list();
  assert.equal(listed.entries.length, ROADMAP_LIMITS.entries);
  assert.equal(listed.truncated, true);
  // Root first: the root file is always offered.
  assert.equal(listed.entries[0]!.path, "ROADMAP.md");
});

test("a submodule entry with a text name is neither listed nor read", async (t) => {
  const f = await fixture(t);
  const base = f.workspace.local!.baseSha;
  git(f.repo, "update-index", "--add", "--cacheinfo", `160000,${base},sub.md`);
  git(f.repo, "update-index", "--add", "--cacheinfo", `160000,${base},plan.md`);
  git(f.repo, "commit", "--quiet", "-m", "gitlinks");
  await f.choose("ROADMAP.md");
  moveBase(t, f.store, git(f.repo, "rev-parse", "HEAD"));
  assert.deepEqual(
    (await f.list()).entries.map((entry) => entry.path),
    ["ROADMAP.md"],
  );
  await assert.rejects(
    f.choose("sub.md"),
    rejected(409, /not one the listing/),
  );
});

test("a root ROADMAP.md is suggested only while nothing is chosen and only when it could be chosen", async (t) => {
  const f = await fixture(t);
  const first = await f.read();
  assert.deepEqual(first, {
    kind: "workspace-roadmap",
    workspaceId: f.workspace.id,
    baseSha: f.workspace.local!.baseSha,
    choice: null,
    suggestion: "ROADMAP.md",
    file: null,
    checked: false,
  });
  for (const replace of ["link", "large", "absent"] as const) {
    const g = await fixture(t, (repo) => {
      rmSync(join(repo, "ROADMAP.md"));
      writeFileSync(join(repo, "other.md"), "x\n");
      if (replace === "link") symlinkSync("other.md", join(repo, "ROADMAP.md"));
      if (replace === "large")
        writeFileSync(
          join(repo, "ROADMAP.md"),
          "x".repeat(ROADMAP_LIMITS.fileBytes + 1),
        );
    });
    assert.equal((await g.read()).suggestion, null, replace);
  }
});

test("a choice is stored only for a listed file and then read at the base, never from the worktree", async (t) => {
  const f = await fixture(t, (repo) => {
    writeFileSync(join(repo, "other.md"), "- [ ] other\n");
  });
  const chosen = await f.choose("ROADMAP.md");
  assert.deepEqual(chosen.choice, { path: "ROADMAP.md", chosenAt: 1234 });
  assert.equal(chosen.suggestion, null);
  assert.deepEqual(chosen.file, {
    path: "ROADMAP.md",
    state: "read",
    text: "# Plan\n\n- [x] one\n- [ ] two\n",
  });
  // The worktree, its index and a new commit do not change the base read.
  writeFileSync(join(f.directory, "ROADMAP.md"), "- [x] everything\n");
  git(f.directory, "commit", "--quiet", "-am", "claims");
  writeFileSync(join(f.directory, "ROADMAP.md"), "dirty\n");
  assert.deepEqual(await f.read(), chosen);
  // Paths the listing did not offer are refused, and nothing is stored.
  for (const path of [
    "later.md",
    "../ROADMAP.md",
    "/etc/hosts.txt",
    ".git/config.md",
    "ROADMAP.md/",
    ":(glob)*.md",
    "roadmap.md",
    "file.ts",
  ])
    await assert.rejects(
      f.choose(path),
      (error: unknown) => rejected(409)(error) || rejected(400)(error),
    );
  for (const path of [null, 1, ["ROADMAP.md"], { path: "ROADMAP.md" }, ""])
    await assert.rejects(f.choose(path), rejected(400));
  assert.equal((await f.read()).choice?.path, "ROADMAP.md");
  await f.choose("other.md");
  assert.equal((await f.read()).choice?.path, "other.md");
});

test("a pathspec-shaped name is matched literally", async (t) => {
  const f = await fixture(t, (repo) => {
    writeFileSync(join(repo, ":(glob)*.md"), "- [ ] literal\n");
  });
  const chosen = await f.choose(":(glob)*.md");
  assert.deepEqual(chosen.file, {
    path: ":(glob)*.md",
    state: "read",
    text: "- [ ] literal\n",
  });
});

test("the choice belongs to the repository: another workspace of it follows the same file at its own base", async (t) => {
  const f = await fixture(t);
  await f.choose("ROADMAP.md");
  rmSync(join(f.repo, "ROADMAP.md"));
  git(f.repo, "commit", "--quiet", "-am", "drop the roadmap");
  const second = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  const read = await f.read(second.id);
  assert.equal(read.baseSha, second.local!.baseSha);
  assert.deepEqual(read.choice, { path: "ROADMAP.md", chosenAt: 1234 });
  assert.deepEqual(read.file, { path: "ROADMAP.md", state: "absent" });
  // A different repository has its own choice.
  const g = await fixture(t);
  assert.equal((await g.read()).choice, null);
});

test("a chosen file that is a link, a directory, a submodule, too large or not UTF-8 at a base is refused with its reason", async (t) => {
  const cases = [
    [
      "link",
      (repo: string) => symlinkSync("other.md", join(repo, "ROADMAP.md")),
    ],
    [
      "directory",
      (repo: string) => {
        mkdirSync(join(repo, "ROADMAP.md"));
        writeFileSync(join(repo, "ROADMAP.md", "x.md"), "x\n");
      },
    ],
    [
      "too-large",
      (repo: string) =>
        writeFileSync(
          join(repo, "ROADMAP.md"),
          "x".repeat(ROADMAP_LIMITS.fileBytes + 1),
        ),
    ],
    [
      "not-utf8",
      (repo: string) =>
        writeFileSync(
          join(repo, "ROADMAP.md"),
          Buffer.from([0x2d, 0xc3, 0x28]),
        ),
    ],
  ] as const;
  for (const [reason, replace] of cases) {
    const f = await fixture(t, (repo) =>
      writeFileSync(join(repo, "other.md"), "x\n"),
    );
    await f.choose("ROADMAP.md");
    rmSync(join(f.repo, "ROADMAP.md"));
    replace(f.repo);
    git(f.repo, "add", "-A");
    git(f.repo, "commit", "--quiet", "-m", reason);
    const second = await createLocalWorkspace(f.store, f.worktrees, f.repo);
    assert.deepEqual(
      (await f.read(second.id)).file,
      { path: "ROADMAP.md", state: "refused", reason },
      reason,
    );
  }
  const f = await fixture(t);
  await f.choose("ROADMAP.md");
  git(f.repo, "rm", "--quiet", "ROADMAP.md");
  git(
    f.repo,
    "update-index",
    "--add",
    "--cacheinfo",
    `160000,${f.workspace.local!.baseSha},ROADMAP.md`,
  );
  git(f.repo, "commit", "--quiet", "-m", "gitlink");
  moveBase(t, f.store, git(f.repo, "rev-parse", "HEAD"));
  assert.deepEqual((await f.read()).file, {
    path: "ROADMAP.md",
    state: "refused",
    reason: "submodule",
  });
});

test("a not-UTF-8 file can be chosen and says so; a byte-order mark is not shown", async (t) => {
  const f = await fixture(t, (repo) => {
    writeFileSync(
      join(repo, "latin.md"),
      Buffer.from([0x63, 0x61, 0x66, 0xe9]),
    );
    writeFileSync(
      join(repo, "bom.md"),
      Buffer.concat([
        Buffer.from([0xef, 0xbb, 0xbf]),
        Buffer.from("- [ ] a\n"),
      ]),
    );
  });
  assert.deepEqual((await f.choose("latin.md")).file, {
    path: "latin.md",
    state: "refused",
    reason: "not-utf8",
  });
  assert.deepEqual((await f.choose("bom.md")).file, {
    path: "bom.md",
    state: "read",
    text: "- [ ] a\n",
  });
});

test("roadmap reads run no hooks, filters, fsmonitor or replacement objects", async (t) => {
  const f = await fixture(t);
  const first = await f.choose("ROADMAP.md");
  writeFileSync(join(f.directory, "ROADMAP.md"), "- [x] replaced\n");
  git(f.directory, "commit", "--quiet", "-am", "replaced");
  git(
    f.repo,
    "replace",
    git(f.repo, "rev-parse", `${f.workspace.local!.baseSha}:ROADMAP.md`),
    git(f.directory, "rev-parse", "HEAD:ROADMAP.md"),
  );
  const marker = join(f.root, "executed");
  const script = join(f.root, "hostile");
  writeFileSync(script, `#!/bin/sh\ntouch '${marker}'\nexit 1\n`);
  chmodSync(script, 0o755);
  const hooks = join(f.root, "hooks");
  mkdirSync(hooks);
  for (const hook of ["post-checkout", "pre-commit", "post-index-change"])
    cpSync(script, join(hooks, hook));
  git(f.repo, "config", "core.hooksPath", hooks);
  git(f.repo, "config", "core.fsmonitor", script);
  for (const key of ["clean", "smudge", "process"])
    git(f.repo, "config", `filter.hostile.${key}`, script);
  git(f.repo, "config", "filter.hostile.required", "true");
  git(f.repo, "config", "diff.hostile.textconv", script);
  writeFileSync(
    join(f.directory, ".gitattributes"),
    "* filter=hostile diff=hostile\n",
  );
  assert.deepEqual(await f.read(), first);
  assert.ok((await f.list()).entries.length);
  assert.equal(existsSync(marker), false);
});

test("roadmap reads refuse archived, simulated, unknown and moved workspaces, and a tampered stored choice", async (t) => {
  const f = await fixture(t);
  const simulation = f.store.createWorkspace(
    "https://github.com/example/example",
  );
  for (const read of [
    f.read,
    f.list,
    (id: string) => f.choose("ROADMAP.md", id),
  ])
    await assert.rejects(read(simulation.id), rejected(409));
  await assert.rejects(
    f.read("not-a-workspace"),
    (error: unknown) => error instanceof DomainError && error.status >= 400,
  );
  await f.choose("ROADMAP.md");
  // A stored path is validated again before Git sees it.
  const db = (f.store as unknown as { db: import("node:sqlite").DatabaseSync })
    .db;
  db.prepare("UPDATE roadmap_choices SET path = ?").run("../outside.md");
  await assert.rejects(f.read(), rejected(409, /stored roadmap choice/));
  db.prepare("UPDATE roadmap_choices SET path = ?").run("ROADMAP.md");
  assert.equal((await f.read()).file?.state, "read");
  // An archived workspace has no worktree to read from.
  const get = f.store.getWorkspace.bind(f.store);
  const archived = t.mock.method(f.store, "getWorkspace", (id: string) => ({
    ...get(id),
    archiveStatus: "archived" as const,
  }));
  for (const read of [f.read, f.list, () => f.choose("ROADMAP.md")])
    await assert.rejects(read(), rejected(409));
  archived.mock.restore();
  // A worktree moved out of Argent's folder is not read.
  rmSync(f.directory, { recursive: true, force: true });
  symlinkSync(f.repo, f.directory);
  await assert.rejects(f.read(), rejected(409));
});

test("names the listing may offer", () => {
  for (const name of [
    "ROADMAP.md",
    "docs/a b.markdown",
    "x/y.TXT",
    "\u{e9}.md",
    "日本語.md",
    // Letters from another script that look alike are still names.
    "R\u{41e}ADMAP.md",
  ])
    assert.equal(roadmapName(name), true, name);
  for (const name of [
    "",
    "/abs.md",
    "../up.md",
    "a/../b.md",
    "a//b.md",
    "./a.md",
    ".git/x.md",
    "a/.GIT/x.md",
    "a.md/",
    "code.ts",
    "line\nbreak.md",
    "tab\t.md",
    "bidi\u{202e}.md",
    "isolate\u{2066}.md",
    "mark\u{200f}.md",
    "zero\u{200b}width.md",
    "joiner\u{2060}.md",
    // Every default-ignorable, format or separator character, and any
    // spelling but the composed one.
    "soft\u{ad}hyphen.md",
    "grapheme\u{34f}joiner.md",
    "filler\u{3164}.md",
    "filler\u{115f}.md",
    "selector\u{fe0f}.md",
    "tag\u{e0041}.md",
    "mongolian\u{180e}.md",
    "zwj\u{200d}.md",
    "line\u{2028}sep.md",
    "para\u{2029}sep.md",
    "e\u{301}.md",
    "lone\u{d800}.md".replace("\u{d800}", String.fromCharCode(0xd800)),
    `${"a".repeat(ROADMAP_LIMITS.pathBytes)}.md`,
    null,
    1,
  ])
    assert.equal(roadmapName(name), false, String(name));
});

test("the service routes accept no query, only a path in the body, and only a listed path", async (t) => {
  const f = await fixture(t);
  const token = randomBytes(32).toString("hex");
  const server = makeServer(f.store, token, { worktreeRoot: f.worktrees });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const request = (path: string, init: RequestInit = {}) =>
    fetch(
      `http://127.0.0.1:${address.port}/workspaces/${f.workspace.id}${path}`,
      {
        ...init,
        headers: { Authorization: `Bearer ${token}` },
      },
    );
  assert.equal((await request("/roadmap")).status, 200);
  assert.equal((await request("/roadmap-candidates")).status, 200);
  assert.equal((await request("/roadmap?path=x.md")).status, 400);
  assert.equal((await request("/roadmap-candidates?all=1")).status, 400);
  const choose = (body: unknown) =>
    request("/roadmap-choice", { method: "POST", body: JSON.stringify(body) });
  assert.equal((await choose({ path: "ROADMAP.md", extra: 1 })).status, 400);
  assert.equal((await choose({ path: "../x.md" })).status, 400);
  assert.equal((await choose({ path: "missing.md" })).status, 409);
  const chosen = await choose({ path: "ROADMAP.md" });
  assert.equal(chosen.status, 200);
  assert.equal(
    ((await chosen.json()) as { file: { state: string } }).file.state,
    "read",
  );
  assert.equal((await request("/roadmap", { method: "POST" })).status, 404);
  const disabled = makeServer(f.store, token, {});
  disabled.listen(0, "127.0.0.1");
  await once(disabled, "listening");
  t.after(() => disabled.close());
  const other = disabled.address();
  assert.ok(other && typeof other === "object");
  const refused = await fetch(
    `http://127.0.0.1:${other.port}/workspaces/${f.workspace.id}/roadmap`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  assert.equal(refused.status, 409);
});
