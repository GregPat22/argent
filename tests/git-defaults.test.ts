import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { countChanges } from "../src/git.js";
import { readGitDefaults, repositoryFromRemote } from "../src/git-defaults.js";
import { createLocalWorkspace } from "../src/local-worktree.js";
import { Store } from "../src/store.js";

test("a remote names a repository only on github.com, and never carries its password", () => {
  for (const url of [
    "https://github.com/example/project.git",
    "https://github.com/example/project",
    "https://github.com/example/project/",
    "https://someone:secret-token@github.com/example/project.git",
    "git@github.com:example/project.git",
    "ssh://git@github.com/example/project.git",
  ])
    assert.equal(repositoryFromRemote(url), "example/project", url);
  for (const url of [
    "",
    "/tmp/project.git",
    "https://gitlab.com/example/project.git",
    "https://github.com.example.invalid/example/project.git",
    "https://example.invalid/github.com/example/project",
    "https://github.com/example",
    "https://github.com/example/project/tree/main",
    "git@github.com:example/..",
  ])
    assert.equal(repositoryFromRemote(url), null, url);
});

test("staged and unstaged files are counted apart, and a rename once", () => {
  assert.deepEqual(countChanges(""), { files: 0, staged: 0, unstaged: 0 });
  assert.deepEqual(
    countChanges(
      "M  staged\0 M edited\0MM both\0R  new name\0 M old name\0?? added\0",
    ),
    { files: 5, staged: 3, unstaged: 3 },
  );
});

test("the forms start from the developer's identity, origin, base branch and latest commit", async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "argent-defaults-"))),
    home = join(root, "home"),
    repo = join(root, "repo"),
    worktrees = join(root, "worktrees"),
    previousHome = process.env.HOME,
    previousConfig = process.env.XDG_CONFIG_HOME;
  const store = new Store(join(root, "state.sqlite"));
  t.after(() => {
    process.env.HOME = previousHome;
    if (previousConfig === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = previousConfig;
    store.close();
    rmSync(root, { recursive: true, force: true });
  });
  mkdirSync(home);
  mkdirSync(repo);
  process.env.HOME = home;
  delete process.env.XDG_CONFIG_HOME;
  const git = (cwd: string, ...args: string[]) =>
    execFileSync(
      "git",
      ["-c", "user.name=T", "-c", "user.email=t@example.invalid", ...args],
      { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    ).trim();
  git(repo, "init", "--quiet", "--initial-branch=trunk");
  writeFileSync(join(repo, "text"), "original\n");
  git(repo, "add", "text");
  git(repo, "commit", "--quiet", "-m", "base subject");
  const workspace = await createLocalWorkspace(store, worktrees, repo),
    cwd = workspace.local!.worktreePath;
  const read = () =>
    readGitDefaults(
      store,
      worktrees,
      workspace.id,
      new AbortController().signal,
    );

  // Nothing configured, nothing changed: every value is absent, none invented.
  assert.deepEqual(await read(), {
    workspaceId: workspace.id,
    author: null,
    email: null,
    files: { staged: 0, unstaged: 0 },
    repository: null,
    baseBranch: "trunk",
    title: null,
  });

  writeFileSync(
    join(home, ".gitconfig"),
    "[user]\n\tname = Sample Person\n\temail = person@example.invalid\n",
  );
  git(
    repo,
    "remote",
    "add",
    "origin",
    "https://u:hidden-token@github.com/example/project.git",
  );
  writeFileSync(join(cwd, "text"), "changed\n");
  git(cwd, "add", "text");
  git(cwd, "commit", "--quiet", "-m", "Round invoices\n\nBody");
  writeFileSync(join(cwd, "added"), "new\n");
  const known = await read();
  assert.deepEqual(known, {
    workspaceId: workspace.id,
    author: "Sample Person",
    email: "person@example.invalid",
    files: { staged: 0, unstaged: 1 },
    repository: "example/project",
    baseBranch: "trunk",
    title: "Round invoices",
  });
  assert.doesNotMatch(JSON.stringify(known), /hidden-token/);

  // A configuration folder set with XDG_CONFIG_HOME counts, as it does for the
  // developer's Git: author.email there beats user.email in ~/.gitconfig.
  const config = join(root, "config");
  mkdirSync(join(config, "git"), { recursive: true });
  writeFileSync(
    join(config, "git", "config"),
    "[author]\n\temail = office@example.invalid\n",
  );
  process.env.XDG_CONFIG_HOME = config;
  const recorded = execFileSync("git", ["var", "GIT_AUTHOR_IDENT"], {
    cwd,
    encoding: "utf8",
    env: { PATH: process.env.PATH, HOME: home, XDG_CONFIG_HOME: config },
  });
  assert.match(recorded, /^Sample Person <office@example\.invalid> /);
  assert.equal((await read()).email, "office@example.invalid");
  delete process.env.XDG_CONFIG_HOME;

  // A repository's own identity wins, as it does for the developer's Git.
  git(repo, "config", "user.email", "work@example.invalid");
  assert.equal((await read()).email, "work@example.invalid");
  // A value the commit form would refuse is not offered.
  git(repo, "config", "user.name", "Broken <name>");
  assert.equal((await read()).author, null);

  renameSync(repo, join(root, "moved"));
  await assert.rejects(read(), /repository folder .* is missing/);
});
