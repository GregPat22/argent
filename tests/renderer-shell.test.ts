import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Workspace } from "../src/domain.js";
import { fakeDocument, loadRenderer, settle } from "./renderer-loader.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

// The sidebar collapses to a rail; the choice is a display preference kept
// across launches (spec 0020, "The rail").
async function launch(stored: Record<string, string> = {}) {
  const storage = new Map(Object.entries(stored));
  const workspaces: Workspace[] = [
    {
      id: "local",
      repository: "local:/repos/project",
      provider: "local-worktree",
      state: "running",
      createdAt: 2,
      local: {
        repositoryPath: "/repos/project",
        branch: "argent/abc12345",
        baseSha: "a".repeat(40),
        worktreePath: "/worktrees/abc12345",
      },
    },
    {
      id: "stopped",
      repository: "local:/repos/project",
      provider: "local-worktree",
      state: "stopped",
      createdAt: 1,
      local: {
        repositoryPath: "/repos/project",
        branch: "argent/def67890",
        baseSha: "b".repeat(40),
        worktreePath: "/worktrees/def67890",
      },
    },
  ];
  const { element, document } = fakeDocument();
  loadRenderer({
    Error,
    crypto: { randomUUID: () => "key" },
    window: {
      argent: {
        status: async () => ({ connected: true }),
        listWorkspaces: async () => ({
          items: workspaces.map((workspace) => ({ ...workspace })),
          nextCursor: null,
        }),
        listRuns: async () => ({ items: [], nextCursor: null }),
      },
      addEventListener: () => {},
    },
    document,
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => void storage.set(key, value),
      removeItem: (key: string) => void storage.delete(key),
    },
    setTimeout: () => 1,
    clearTimeout: () => {},
  });
  await settle();
  const rows = () => {
    const found: Record<string, string> = {};
    const list = element("workspace-list");
    for (const id of ["local", "stopped"]) {
      const row = list.find((child) => child.dataset.workspaceId === id);
      if (row) found[id] = row.title;
    }
    return found;
  };
  return { element, storage, rows };
}

test("the sidebar collapses to a rail and the choice is kept", async () => {
  const ui = await launch();
  const shell = ui.element("app-shell");
  const toggle = ui.element("sidebar-toggle");
  assert.doesNotMatch(shell.className, /\brail\b/, "expanded by default");
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
  assert.deepEqual(ui.rows(), {
    local: "/worktrees/abc12345",
    stopped: "/worktrees/def67890",
  });

  toggle.click();
  assert.match(shell.className, /\brail\b/);
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  assert.equal(toggle.getAttribute("aria-label"), "Expand sidebar");
  assert.equal(ui.storage.get("argent.sidebar"), "rail");
  // Only glyphs show in the rail, so each tooltip names its workspace.
  assert.deepEqual(ui.rows(), {
    local: "argent/abc12345",
    stopped: "argent/def67890 · Stopped",
  });

  toggle.click();
  assert.doesNotMatch(shell.className, /\brail\b/);
  assert.equal(toggle.getAttribute("aria-label"), "Collapse sidebar");
  assert.equal(ui.storage.has("argent.sidebar"), false);
});

test("a rail chosen earlier is restored at launch", async () => {
  const ui = await launch({ "argent.sidebar": "rail" });
  assert.match(ui.element("app-shell").className, /\brail\b/);
  assert.equal(
    ui.element("sidebar-toggle").getAttribute("aria-expanded"),
    "false",
  );
});

test("Settings keeps the full not-a-sandbox sentence", () => {
  const page = readFileSync(resolve(root, "ui/index.html"), "utf8").replace(
    /\s+/g,
    " ",
  );
  assert.match(
    page,
    /Claude Code runs as you, with your files, network and credentials\. It is not a sandbox\./,
  );
  assert.match(page, /id="sidebar-toggle"[^>]*aria-controls="sidebar"/);
});
