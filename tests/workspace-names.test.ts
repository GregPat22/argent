// Readable workspace names (spec 0021, "Identify a workspace").
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import {
  archiveLocalWorkspace,
  KEEP_EVERYTHING,
} from "../src/local-archive.js";
import { makeServer } from "../src/http.js";
import {
  createLocalWorkspace,
  LocalWorktreeWorkspace,
} from "../src/local-worktree.js";
import { worktreeIdentity } from "../src/local-worktree-identity.js";
import { Store } from "../src/store.js";
import {
  chooseElementName,
  elementName,
  ELEMENTS,
  isArgentBranch,
  isManagedBranch,
  managedBranch,
  MAX_ROUND,
  NAME_MAX_LENGTH,
  validateDisplayName,
} from "../src/workspace-names.js";

const TOKEN = "workspace-names-test-token-0123456789abcdef";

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
    { cwd, stdio: ["pipe", "pipe", "pipe"] },
  )
    .toString()
    .trim();
}

function repository(root: string, name: string): string {
  const path = join(root, name);
  mkdirSync(path);
  sh(path, "init", "--quiet", "--initial-branch=main");
  writeFileSync(join(path, "README.md"), "# test\n");
  sh(path, "add", "README.md");
  sh(path, "commit", "--quiet", "-m", "initial");
  return realpathSync(path);
}

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "argent-names-")));
  const database = join(root, "db.sqlite");
  const store = new Store(database);
  t.after(() => {
    store.close();
    rmSync(root, { recursive: true, force: true });
  });
  return {
    root,
    database,
    store,
    repo: repository(root, "repo"),
    worktrees: join(root, "data", "worktrees"),
  };
}

const none = { names: new Set<string>(), slugs: new Set<string>() };

test("the element table is complete and every name resolves to itself", () => {
  assert.equal(ELEMENTS.length, 118);
  assert.equal(new Set(ELEMENTS.map(([name]) => name)).size, 118);
  assert.equal(new Set(ELEMENTS.map(([, symbol]) => symbol)).size, 118);
  for (const [name, symbol] of ELEMENTS) {
    assert.match(name, /^[A-Z][a-z]+$/);
    assert.deepEqual(elementName(name.toLowerCase()), {
      slug: name.toLowerCase(),
      symbol,
      name,
    });
  }
  assert.deepEqual(elementName("silver-2"), {
    slug: "silver-2",
    symbol: "Ag",
    name: "Silver 2",
  });
  for (const slug of [
    "",
    "Silver",
    "silver-1",
    "silver-02",
    "silver-100",
    "unobtainium",
    "silver/../gold",
    "5c5111bb",
  ])
    assert.equal(elementName(slug), undefined, slug);
});

test("a name is the element's, its branch follows it, and older workspaces keep the ID form", () => {
  const id = "5c5111bb-b5bb-4827-ae62-e4c049f828df";
  assert.equal(managedBranch(id, "silver"), "argent/silver");
  assert.equal(managedBranch(id, "silver-2"), "argent/silver-2");
  assert.equal(managedBranch(id, undefined), "argent/5c5111bb");
});

test("branch shapes: any Argent branch for publication, this workspace's own for the bridge", () => {
  const id = "5c5111bb-b5bb-4827-ae62-e4c049f828df";
  for (const branch of ["argent/silver", "argent/silver-2", "argent/5c5111bb"])
    assert.equal(isArgentBranch(branch), true, branch);
  assert.equal(isArgentBranch("argent/deadbeef"), true);
  for (const branch of [
    "argent/",
    "argent/unobtainium",
    "argent/Silver",
    "argent/silver/x",
    "main",
    "refs/heads/argent/silver",
    42,
  ])
    assert.equal(isArgentBranch(branch), false, String(branch));
  assert.equal(isManagedBranch(id, "argent/silver"), true);
  assert.equal(isManagedBranch(id, "argent/5c5111bb"), true);
  assert.equal(isManagedBranch(id, "argent/deadbeef"), false);
});

test("the chooser skips names and branches already in use, then moves to the next round", () => {
  const first = chooseElementName(none, () => 0);
  assert.deepEqual(first, { slug: "hydrogen", symbol: "H", name: "Hydrogen" });
  const last = chooseElementName(none, () => 0.999999);
  assert.equal(last.slug, "oganesson");
  // A display name taken by a rename blocks the element of the same name.
  assert.equal(
    chooseElementName(
      { names: new Set(["hydrogen"]), slugs: new Set() },
      () => 0,
    ).slug,
    "helium",
  );
  // So does a branch anywhere, for example in another repository.
  assert.equal(
    chooseElementName(
      { names: new Set(), slugs: new Set(["hydrogen"]) },
      () => 0,
    ).slug,
    "helium",
  );
  const everyElement = new Set(ELEMENTS.map(([name]) => name.toLowerCase()));
  assert.deepEqual(
    chooseElementName({ names: new Set(), slugs: everyElement }, () => 0),
    { slug: "hydrogen-2", symbol: "H", name: "Hydrogen 2" },
  );
  const everything = new Set<string>();
  for (let round = 1; round <= MAX_ROUND; round++)
    for (const slug of everyElement)
      everything.add(round === 1 ? slug : `${slug}-${round}`);
  assert.throws(
    () => chooseElementName({ names: new Set(), slugs: everything }),
    /No unused workspace name remains/,
  );
});

test("display names are trimmed and refused when empty, oversized or disguised", () => {
  assert.equal(validateDisplayName("  Pricing fix  "), "Pricing fix");
  assert.equal(
    validateDisplayName("é".repeat(NAME_MAX_LENGTH)),
    "é".repeat(NAME_MAX_LENGTH),
  );
  for (const value of [
    "",
    "   ",
    "x".repeat(NAME_MAX_LENGTH + 1),
    "two\nlines",
    "hidden​join",
    "right‮left",
    42,
    null,
  ])
    assert.throws(() => validateDisplayName(value), { status: 400 });
});

test("a new workspace starts on its element's branch with the name and symbol recorded", async (t) => {
  const f = fixture(t);
  const workspace = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  const element = elementName(workspace.local!.element!)!;
  assert.ok(element, "a valid element slug is recorded");
  assert.equal(workspace.name, element.name);
  assert.equal(workspace.symbol, element.symbol);
  assert.equal(workspace.local!.branch, `argent/${element.slug}`);
  assert.equal(
    sh(workspace.local!.worktreePath, "symbolic-ref", "--short", "HEAD"),
    workspace.local!.branch,
  );
  // The ID still keys the directory.
  assert.equal(
    workspace.local!.worktreePath,
    join(realpathSync(f.worktrees), workspace.id),
  );
  const adapter = new LocalWorktreeWorkspace(f.store, f.worktrees);
  assert.equal(await adapter.prepare(workspace), workspace.local!.worktreePath);
});

test("concurrent creations in one repository receive distinct names and branches", async (t) => {
  const f = fixture(t);
  // Every creation would pick the same element without the reservation.
  t.mock.method(Math, "random", () => 0);
  const created = await Promise.all(
    Array.from({ length: 8 }, () =>
      createLocalWorkspace(f.store, f.worktrees, f.repo),
    ),
  );
  assert.equal(new Set(created.map((w) => w.name)).size, 8);
  assert.equal(new Set(created.map((w) => w.local!.branch)).size, 8);
  const branches = sh(
    f.repo,
    "for-each-ref",
    "--format=%(refname:short)",
    "refs/heads/argent/",
  ).split("\n");
  assert.deepEqual(branches.sort(), created.map((w) => w.local!.branch).sort());
});

test("an existing branch is never adopted; only the last free element is chosen", async (t) => {
  const f = fixture(t);
  const head = sh(f.repo, "rev-parse", "HEAD");
  const keep = "silver";
  const updates = ELEMENTS.map(([name]) => name.toLowerCase())
    .filter((slug) => slug !== keep)
    .map((slug) => `create refs/heads/argent/${slug} ${head}\n`)
    .join("");
  execFileSync("git", ["update-ref", "--stdin"], {
    cwd: f.repo,
    input: updates,
  });
  const workspace = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  assert.equal(workspace.name, "Silver");
  assert.equal(workspace.symbol, "Ag");
  assert.equal(workspace.local!.branch, "argent/silver");
  // With every element taken, the next one starts the second round.
  const next = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  assert.match(next.local!.branch, /^argent\/[a-z]+-2$/);
  assert.match(next.name!, / 2$/);
});

test("rename changes only the display name, refuses duplicates and survives a restart", async (t) => {
  const f = fixture(t);
  const one = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  const two = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  const renamed = f.store.renameWorkspace(one.id, "  Pricing fix ");
  assert.equal(renamed.name, "Pricing fix");
  assert.equal(renamed.symbol, one.symbol);
  assert.deepEqual(renamed.local, one.local);
  assert.equal(
    sh(f.repo, "rev-parse", "--verify", one.local!.branch),
    one.local!.baseSha,
  );
  // Renaming to its own name, in another case, is allowed.
  assert.equal(
    f.store.renameWorkspace(one.id, "PRICING FIX").name,
    "PRICING FIX",
  );
  assert.throws(() => f.store.renameWorkspace(two.id, "pricing fix"), {
    status: 409,
    message: /already named/,
  });
  assert.throws(
    () => f.store.renameWorkspace(one.id, ` ${two.name!.toUpperCase()} `),
    {
      status: 409,
    },
  );
  assert.throws(() => f.store.renameWorkspace(two.id, ""), { status: 400 });
  assert.throws(
    () => f.store.renameWorkspace(two.id, "x".repeat(NAME_MAX_LENGTH + 1)),
    { status: 400 },
  );
  // An archived workspace keeps its name, and still counts for uniqueness.
  const archived = await archiveLocalWorkspace(
    f.store,
    f.worktrees,
    one.id,
    KEEP_EVERYTHING,
  );
  assert.equal(archived.name, "PRICING FIX");
  assert.throws(() => f.store.renameWorkspace(two.id, "Pricing Fix"), {
    status: 409,
  });
  // A workspace with the same name in another repository is fine.
  const other = repository(f.root, "other");
  const elsewhere = await createLocalWorkspace(f.store, f.worktrees, other);
  assert.equal(
    f.store.renameWorkspace(elsewhere.id, "Pricing fix").name,
    "Pricing fix",
  );
  // A second handle reads only what was persisted, as after a restart.
  const reopened = new Store(f.database);
  try {
    assert.deepEqual(reopened.getWorkspace(one.id), archived);
    assert.deepEqual(reopened.getWorkspace(two.id), two);
  } finally {
    reopened.close();
  }
});

test("a workspace created before names existed keeps its branch and still works", async (t) => {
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
  const legacy = f.store.createLocalWorkspace(
    id,
    local,
    randomUUID(),
    Date.now(),
    await worktreeIdentity(root, id, local),
  );
  assert.equal(legacy.name, undefined);
  assert.equal(legacy.symbol, undefined);
  assert.deepEqual(legacy.local, local);
  const adapter = new LocalWorktreeWorkspace(f.store, f.worktrees);
  assert.equal(await adapter.prepare(legacy), local.worktreePath);
  // It can be given a name; its branch stays.
  const named = f.store.renameWorkspace(id, "Old work");
  assert.equal(named.name, "Old work");
  assert.equal(named.symbol, undefined);
  assert.deepEqual(named.local, local);
  const archived = await archiveLocalWorkspace(
    f.store,
    f.worktrees,
    id,
    KEEP_EVERYTHING,
  );
  assert.equal(archived.archiveStatus, "archived");
  assert.equal(
    sh(f.repo, "rev-parse", "--verify", local.branch),
    local.baseSha,
  );
});

test("the store refuses a recorded element whose branch does not match", (t) => {
  const f = fixture(t);
  const id = randomUUID();
  assert.throws(
    () =>
      f.store.createLocalWorkspace(
        id,
        {
          repositoryPath: f.repo,
          branch: "argent/gold",
          baseSha: "a".repeat(40),
          worktreePath: join(f.root, id),
          element: "silver",
        },
        randomUUID(),
      ),
    /does not match/,
  );
  assert.throws(
    () =>
      f.store.createLocalWorkspace(
        id,
        {
          repositoryPath: f.repo,
          branch: "argent/unobtainium",
          baseSha: "a".repeat(40),
          worktreePath: join(f.root, id),
          element: "unobtainium",
        },
        randomUUID(),
      ),
    /does not match/,
  );
});

test("the API renames a workspace and accepts nothing else in the request", async (t) => {
  const f = fixture(t);
  const workspace = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  const server = makeServer(f.store, TOKEN, { worktreeRoot: f.worktrees });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const { port } = server.address() as { port: number };
  const rename = async (body: object) => {
    const response = await fetch(
      `http://127.0.0.1:${port}/workspaces/${workspace.id}/name`,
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
  const boundary = "🧪" + "a".repeat(NAME_MAX_LENGTH - 1);
  assert.equal((await rename({ name: boundary })).body.name, boundary);
  assert.equal((await rename({ name: boundary + "b" })).status, 400);
  for (const name of ["Build\ud800", "Build\ud801", "Build\udfff"]) {
    assert.equal((await rename({ name })).status, 400);
    assert.equal(f.store.getWorkspace(workspace.id).name, boundary);
  }
  const ok = await rename({ name: "Checkout flow" });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.name, "Checkout flow");
  assert.equal(ok.body.symbol, workspace.symbol);
  assert.equal((await rename({ name: "x", branch: "main" })).status, 400);
  assert.equal((await rename({ name: "" })).status, 400);
  assert.equal(f.store.getWorkspace(workspace.id).name, "Checkout flow");
});

test("a name whose branch a known remote already has is skipped", async (t) => {
  const f = fixture(t);
  const head = sh(f.repo, "rev-parse", "HEAD");
  const updates = ELEMENTS.map(([name]) => name.toLowerCase())
    .filter((slug) => slug !== "gold")
    .map((slug) => `create refs/remotes/origin/argent/${slug} ${head}\n`)
    .join("");
  execFileSync("git", ["update-ref", "--stdin"], {
    cwd: f.repo,
    input: updates,
  });
  const workspace = await createLocalWorkspace(f.store, f.worktrees, f.repo);
  assert.equal(workspace.local!.branch, "argent/gold");
  assert.equal(workspace.symbol, "Au");
});
