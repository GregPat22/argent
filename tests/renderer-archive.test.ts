import assert from "node:assert/strict";
import { test } from "node:test";
import type { Workspace } from "../src/domain.js";
import {
  FakeElement,
  fakeDocument,
  loadRenderer,
  openWorkspace,
  settle,
} from "./renderer-loader.js";

const list = (
  ...paths: string[]
): {
  total: number;
  items: { path: string; files: number; hidden?: true }[];
} => ({
  total: paths.length,
  items: paths.map((path) => ({ path, files: 1 })),
});
const nothing = {
  changes: list(),
  ignored: list(),
  rebuildable: list(),
  identity: "f".repeat(64),
};
/** Values made inside the renderer's VM, as this realm's objects. */
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
const KEEP = { discard: [], reviewIdentity: null };

async function launch(pending = false) {
  const workspaces: Workspace[] = ["one", "two"].map((id) => ({
    id,
    repository: "/repo",
    provider: "local-worktree",
    createdAt: 1,
    state: "running",
    local: {
      repositoryPath: "/repo",
      worktreePath: `/worktrees/${id}`,
      branch: `argent/${id}`,
      baseSha: "a".repeat(40),
    },
  }));
  const { element, document } = fakeDocument();
  const sent: unknown[] = [];
  const renames: [string, string][] = [];
  const rename = { refuse: "" };
  const archive: { result?: Promise<Workspace> } = {};
  const review: {
    found?: Partial<typeof nothing>;
    refuse?: string;
    held?: Promise<void>;
  } = {};
  const requests: unknown[] = [];
  let tick: (() => void) | undefined;
  let connected = true;
  // While set, a workspace list keeps what it read until this settles.
  const listing: { held?: Promise<void>; nextCursor: string | null } = {
    nextCursor: null,
  };
  const bridge = {
    status: async () => ({ connected }),
    listWorkspaces: async () => {
      const items = workspaces.map((w) => ({ ...w }));
      if (listing.held) await listing.held;
      return { items, nextCursor: listing.nextCursor };
    },
    getWorkspace: async (id: string) => ({
      ...workspaces.find((w) => w.id === id)!,
    }),
    reviewStagedCommit: async () => ({
      files: [{ path: "staged.txt", status: "added", binary: true }],
      identity: "staged review",
    }),
    commitStagedChanges: async () => ({ commitSha: "c".repeat(40) }),
    listRuns: async () => ({ items: [], nextCursor: null }),
    latestCheck: async (id: string) => {
      requests.push(["latestCheck", id]);
      return null;
    },
    createLocalWorkspace: async (id: string, agent: string) => {
      requests.push(["createLocalWorkspace", id, agent]);
      return null;
    },
    createRun: async () => {
      requests.push(["createRun"]);
    },
    setWorkspaceState: async () => {
      requests.push(["setWorkspaceState"]);
    },
    renameWorkspace: async (id: string, name: string) => {
      renames.push([id, name]);
      if (rename.refuse) throw new Error(rename.refuse);
      const w = workspaces.find((w) => w.id === id)!;
      w.name = name;
      return { ...w, local: { ...w.local! } };
    },
    restoreWorkspace: async (id: string) => {
      sent.push(["restore", id]);
      const w = workspaces.find((w) => w.id === id)!;
      delete w.archiveStatus;
      w.state = "running";
      return { ...w };
    },
    reviewArchive: async (id: string) => {
      if (review.refuse) throw new Error(review.refuse);
      if (review.held) await review.held;
      return { workspaceId: id, ...nothing, ...review.found };
    },
    archiveWorkspace: async (id: string, choice: unknown) => {
      sent.push([id, plain(choice)]);
      if (archive.result) return archive.result;
      const w = workspaces.find((w) => w.id === id)!;
      w.archiveStatus = "archived";
      w.state = "stopped";
      return { ...w };
    },
  };
  const storage = new Map<string, string>();
  if (pending)
    storage.set(
      "argent.pending",
      JSON.stringify({
        workspaceId: "one",
        task: "a message",
        maxRuntimeMs: 9000,
        key: "a key",
      }),
    );
  loadRenderer({
    Error,
    window: { argent: bridge, addEventListener() {} },
    document,
    localStorage: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
      removeItem: (k: string) => storage.delete(k),
    },
    setTimeout: (callback: () => void) => {
      tick = callback;
      return 1;
    },
    clearTimeout: () => {
      tick = undefined;
    },
  });
  await settle();
  await openWorkspace(element, "one");
  return {
    element,
    document: document as { activeElement?: FakeElement },
    sent,
    archive,
    review,
    /** Archives the workspace in view when nothing is in the way. */
    async archiveClean() {
      element("workspace-archive").click();
      await settle();
      element("archive-confirm").click();
    },
    renames,
    rename,
    requests,
    workspaces,
    storage,
    list: listing,
    async poll(value = connected) {
      connected = value;
      assert.ok(tick);
      tick();
      await settle();
    },
  };
}

test("archive names the workspace, waits for its review and sends once", async () => {
  const { element, sent, requests, workspaces, poll, review } = await launch();
  workspaces[0]!.name = "Invoice rounding";
  await poll();
  let answer!: () => void;
  review.held = new Promise<void>((resolve) => (answer = resolve));
  const open = () => element("workspace-archive").click();
  open();
  assert.equal(
    element("archive-title").textContent,
    "Archive Invoice rounding?",
  );
  assert.match(element("archive-target").textContent, /repo \/ argent\/one/);
  assert.equal(element("archive-cancel").focused, true);
  // Nothing can be confirmed before the folder has been read.
  assert.equal(element("archive-confirm").disabled, true);
  element("archive-confirm").fire("click");
  element("archive-cancel").click();
  assert.equal(element("archive-dialog").open, false);
  answer();
  await settle();
  assert.deepEqual(sent, []);
  open();
  await settle();
  assert.match(element("archive-status").textContent, /No file will be lost/);
  element("archive-confirm").click();
  element("archive-confirm").fire("click");
  await settle();
  assert.deepEqual(sent, [["one", KEEP]]);
  assert.equal(element("workspace-state").textContent, "Archived");
  for (const id of [
    "workspace-commands",
    "workspace-changes",
    "workspace-repository",
    "composer-input",
    "workspace-lifecycle",
  ])
    assert.equal(element(id).disabled, true, id);
  element("composer-start").fire("click");
  element("composer-form").fire("submit");
  element("workspace-archive").fire("click");
  assert.equal(element("archive-dialog").open, false);
  element("workspace-checks").click();
  await settle();
  assert.match(element("checks-status").textContent, /No checks were recorded/);
  element("checks-close").click();
  element("workspace-parallel").click();
  element("agent-form").fire("submit");
  await settle();
  assert.deepEqual(requests, [
    // The Checks badge reads once when the workspace opens; the dialog once.
    ["latestCheck", "one"],
    ["latestCheck", "one"],
    ["createLocalWorkspace", "one", "claude-code"],
  ]);
});

test("the + beside a repository asks for the agent in Argent's own dialog", async () => {
  const { element, requests, poll } = await launch();
  const created = () =>
    requests.filter((r) => (r as string[])[0] === "createLocalWorkspace");
  const add = () =>
    element("workspace-list")
      .find((child) => child.className.includes("repo-add"))!
      .click();
  add();
  await settle();
  assert.equal(element("agent-dialog").open, true);
  assert.equal(element("new-agent-claude-code").checked, true);
  assert.equal(element("agent-dialog-submit").textContent, "Create workspace");
  assert.deepEqual(created(), [], "opening the dialog creates nothing");
  // Closed without an answer, then a stray submit: still nothing.
  element("agent-dialog").close();
  element("agent-form").fire("submit");
  await settle();
  assert.deepEqual(created(), []);
  add();
  element("new-agent-claude-code").checked = false;
  element("new-agent-codex").checked = true;
  await poll(false);
  element("agent-form").fire("submit");
  assert.equal(element("agent-dialog").open, true);
  assert.match(element("agent-dialog-error").textContent, /disconnected/);
  await poll(true);
  element("agent-form").fire("submit");
  element("agent-form").fire("submit");
  await settle();
  assert.equal(element("agent-dialog").open, false);
  assert.deepEqual(created(), [["createLocalWorkspace", "two", "codex"]]);
  add();
  assert.equal(
    element("new-agent-codex").checked,
    false,
    "the last choice does not carry over",
  );
});

test("an archived workspace stays under its repository, readable, with Restore on its row and in place of the composer", async () => {
  const { element, workspaces, poll, sent, storage, archiveClean } =
    await launch();
  const list = element("workspace-list");
  const row = (id: string) =>
    list.find((node) => node.dataset.workspaceId === id);
  const group = () =>
    list.find((node) => node.className === "archived-group") as
      (ReturnType<typeof element> & { open: boolean }) | undefined;
  const inGroup = () =>
    group()?.find((node) => node.dataset.workspaceId === "one");
  assert.equal(group(), undefined);
  assert.equal(element("archived-notice").hidden, true);
  element("composer-input").value = "Also handle credit notes";
  await archiveClean();
  assert.equal(element("workspace-state").textContent, "Archiving…");
  await settle();
  // The conversation offers the way back instead of a box asking for a task.
  assert.equal(element("workspace-state").textContent, "Archived");
  assert.equal(element("composer-form").hidden, true);
  assert.equal(element("archived-notice").hidden, false);
  assert.match(
    element("archived-text").textContent,
    /branch argent\/one and this conversation are kept\. Your unsent message is kept too\./,
  );
  assert.equal(group()!.open, true);
  assert.ok(inGroup());
  await openWorkspace(element, "two");
  assert.equal(element("archived-notice").hidden, true);
  assert.equal(element("composer-form").hidden, false);
  assert.equal(
    group()!.find((node) => node.dataset.workspaceId === "two"),
    undefined,
  );
  // The person's fold survives polls and renames, and is remembered.
  const fold = group()!;
  fold.open = false;
  fold.fire("toggle");
  workspaces[0]!.name = "My saved work";
  await poll();
  assert.equal(group()!.open, false);
  assert.equal(
    storage.get("argent.folded-archives"),
    JSON.stringify(["local:/repo"]),
  );
  assert.match(row("one")!.text, /My saved work/);
  // Archiving another workspace opens the group: it shows where that one went.
  await archiveClean();
  await settle();
  assert.equal(group()!.open, true);
  assert.equal(storage.has("argent.folded-archives"), false);
  // Restore from the row, for a workspace that is not the one in view.
  const restore = () =>
    group()!.find(
      (node) =>
        node.attributes.get("aria-label") ===
        "Restore My saved work on argent/one",
    )!;
  await poll(false);
  restore().fire("click");
  assert.equal(sent.length, 2);
  await poll(true);
  restore().click();
  await settle();
  assert.deepEqual(sent.at(-1), ["restore", "one"]);
  assert.equal(inGroup(), undefined);
  assert.ok(row("one"));
  assert.equal(element("archived-notice").hidden, true);
  assert.equal(element("composer-form").hidden, false);
  assert.equal(element("composer-input").value, "Also handle credit notes");
});

test("archiving the workspace in view brings its row into view, and folding keeps the focused heading", async () => {
  const revealed: (string | undefined)[] = [];
  const scrolling = FakeElement.prototype as unknown as {
    scrollIntoView?(this: FakeElement): void;
  };
  scrolling.scrollIntoView = function () {
    revealed.push(this.dataset.workspaceId);
  };
  try {
    const { element, document, archiveClean, poll, workspaces } =
      await launch();
    await poll();
    assert.deepEqual(revealed, []);
    await archiveClean();
    await settle();
    assert.deepEqual(revealed, ["one"]);
    await poll();
    assert.deepEqual(revealed, ["one"], "a later refresh does not scroll");

    const summary = () =>
      element("workspace-list").find((node) => node.tagName === "SUMMARY")!;
    const heading = summary();
    heading.parent!.open = false;
    heading.parent!.fire("toggle");
    await poll();
    assert.equal(summary(), heading, "folding does not rebuild the list");
    // A list that did change is rebuilt, and focus follows to the new heading.
    document.activeElement = heading;
    workspaces[1]!.name = "Renamed elsewhere";
    await poll();
    assert.notEqual(summary(), heading);
    assert.equal(summary().focused, true);
    assert.equal(summary().parent!.open, false);
  } finally {
    delete scrolling.scrollIntoView;
  }
});

test("archiving opens a folded group even when a refresh reported the archive first", async () => {
  const { element, archive, archiveClean, poll, workspaces } = await launch();
  Object.assign(workspaces[1]!, {
    archiveStatus: "archived",
    state: "stopped",
  });
  await poll();
  const fold = () =>
    element("workspace-list").find((node) => node.tagName === "DETAILS")!;
  fold().open = false;
  fold().fire("toggle");
  let answer!: (value: Workspace) => void;
  archive.result = new Promise((resolve) => (answer = resolve));
  await archiveClean();
  Object.assign(workspaces[0]!, {
    archiveStatus: "archived",
    state: "stopped",
  });
  await poll();
  assert.equal(fold().open, false);
  answer({ ...workspaces[0]! });
  await settle();
  assert.equal(fold().open, true);
});

test("the archived count says when older workspaces are not loaded", async () => {
  const { element, poll, list, archiveClean } = await launch();
  await archiveClean();
  await settle();
  const count = () =>
    element("workspace-list").find(
      (node) => node.className === "archived-count",
    )!.textContent;
  assert.equal(count(), "1");
  list.nextCursor = "older";
  await poll();
  assert.equal(count(), "1+");
  list.nextCursor = null;
  await poll();
  assert.equal(count(), "1");
});

test("a restore that Argent could not confirm offers no Restore", async () => {
  const { element, workspaces, poll } = await launch();
  Object.assign(workspaces[0]!, {
    archiveStatus: "archived",
    restoreNeedsAttention: true,
    state: "stopped",
  });
  await poll();
  assert.equal(element("archived-notice").hidden, true);
  assert.equal(element("composer-form").hidden, false);
  assert.equal(element("composer-input").disabled, true);
  assert.doesNotMatch(element("composer-input").placeholder, /What should/);
  assert.equal(
    element("workspace-list").find((node) =>
      node.className.includes("row-restore"),
    ),
    undefined,
  );
});

test("right-clicking a row opens that workspace's actions, which forward to the header's", async () => {
  const { element, sent, poll } = await launch();
  const list = element("workspace-list");
  const row = (id: string) =>
    list.find((node) => node.dataset.workspaceId === id)!;
  const menu = element("row-menu");
  const items = () =>
    menu.children.filter((child) => child.tagName === "BUTTON");
  const labels = () => items().map((item) => item.text.trim());
  let prevented = false;
  row("two").fire("contextmenu", {
    clientX: 40,
    clientY: 120,
    currentTarget: row("two"),
    preventDefault() {
      prevented = true;
    },
  });
  await settle();
  await settle();
  assert.equal(prevented, true);
  assert.equal(menu.popoverOpen, true);
  assert.deepEqual(labels(), [
    "Rename workspace…",
    "Archive workspace…",
    "Copy worktree path",
    "New workspace from this repository",
  ]);
  assert.equal(
    menu.children.filter((child) => child.tagName === "HR").length,
    1,
  );
  // The right-clicked workspace is now the one in view, so each action applies to it.
  assert.equal(element("workspace-state").textContent !== "Archived", true);
  items()[1]!.click();
  assert.equal(menu.popoverOpen, false);
  assert.equal(element("archive-dialog").open, true);
  assert.match(element("archive-target").textContent, /argent\/two/);
  await settle();
  element("archive-confirm").click();
  await settle();
  assert.deepEqual(sent, [["two", KEEP]]);
  // An archived workspace offers Restore instead of Archive or Copy path.
  await poll();
  row("two").fire("contextmenu", { clientX: 1, clientY: 1 });
  await settle();
  assert.deepEqual(labels(), [
    "Rename workspace…",
    "Restore workspace",
    "New workspace from this repository",
  ]);
  // Restore asks nothing and brings the entry back to the main list.
  items()[1]!.click();
  await settle();
  assert.deepEqual(sent, [
    ["two", KEEP],
    ["restore", "two"],
  ]);
  assert.equal(element("workspace-state").textContent === "Archived", false);
  assert.equal(
    list.find((node) => node.tagName === "DETAILS"),
    undefined,
  );
  row("two").fire("contextmenu", { clientX: 1, clientY: 1 });
  await settle();
  assert.equal(labels().includes("Archive workspace…"), true);
  // Without the service, its entries are shown but cannot be used.
  await poll(false);
  row("one").fire("contextmenu", { clientX: 1, clientY: 1 });
  await settle();
  await settle();
  const rename = items().find((item) => item.text.includes("Rename"))!;
  assert.equal(rename.disabled, true);
  rename.fire("click");
  assert.equal(element("rename-dialog").open, false);
});

test("each kind of file needs its own tick, and only ticked kinds are sent", async () => {
  const { element, sent, review } = await launch();
  review.found = {
    changes: list("src/total.ts"),
    ignored: list(".env.local"),
    rebuildable: list("node_modules/"),
  };
  element("workspace-archive").click();
  await settle();
  const contents = element("archive-contents");
  const tick = (kind: string, checked = true) => {
    const box = contents.find(
      (node) => node.attributes.get("id") === `archive-${kind}`,
    )!;
    box.checked = checked;
    box.fire("change");
  };
  // Uncommitted work comes first and each file is named under its own choice.
  assert.match(
    contents.text,
    /Delete 1 uncommitted change .*src\/total\.ts.*Git has no copy.*\.env\.local.*installed or cached item.*by hand is lost.*node_modules\//s,
  );
  assert.equal(element("archive-confirm").disabled, true);
  tick("rebuildable");
  assert.equal(element("archive-confirm").disabled, true);
  element("archive-confirm").fire("click");
  assert.deepEqual(sent, []);
  tick("ignored");
  assert.equal(element("archive-confirm").disabled, true);
  assert.equal(
    element("archive-status").textContent,
    "Still to decide: uncommitted changes.",
  );
  tick("changes");
  assert.equal(element("archive-confirm").disabled, false);
  tick("ignored", false);
  assert.equal(element("archive-confirm").disabled, true);
  // Closing forgets the ticks.
  element("archive-cancel").click();
  review.found = { rebuildable: list("node_modules/") };
  element("workspace-archive").click();
  await settle();
  assert.doesNotMatch(contents.text, /uncommitted|\.env/);
  assert.equal(element("archive-confirm").disabled, true);
  tick("rebuildable");
  element("archive-confirm").click();
  await settle();
  assert.deepEqual(sent, [
    ["one", { discard: ["rebuildable"], reviewIdentity: "f".repeat(64) }],
  ]);
});

test("a folder that cannot be read says why and cannot be archived", async () => {
  const { element, sent, review } = await launch();
  review.refuse = "Request rejected (409): The repository folder is missing.";
  element("workspace-archive").click();
  await settle();
  assert.equal(
    element("archive-status").textContent,
    "The repository folder is missing.",
  );
  assert.equal(element("archive-confirm").disabled, true);
  // An edit hidden from Git's status is named, with why Git shows nothing.
  element("archive-cancel").click();
  delete review.refuse;
  review.found = {
    changes: {
      total: 1,
      items: [{ path: "src/total.ts", files: 1, hidden: true }],
    },
  };
  element("workspace-archive").click();
  await settle();
  assert.match(
    element("archive-contents").text,
    /Delete 1 uncommitted change .*src\/total\.ts.*not shown by git status/s,
  );
  assert.equal(element("archive-confirm").disabled, true);
  assert.deepEqual(sent, []);
});

test("switching workspace or disconnecting cancels the original archive confirmation", async () => {
  const { element, poll, sent } = await launch();
  element("workspace-archive").click();
  await settle();
  await openWorkspace(element, "two");
  element("archive-confirm").fire("click");
  assert.equal(element("archive-dialog").open, false);
  element("workspace-archive").click();
  await settle();
  await poll(false);
  assert.equal(element("archive-dialog").open, false);
  await poll(true);
  element("archive-confirm").fire("click");
  assert.deepEqual(sent, []);
});

test("an uncertain message prevents archive and can be dismissed after external archive uncertainty", async () => {
  const { element, storage, requests, workspaces, poll } = await launch(true);
  assert.equal(element("workspace-archive").disabled, true);
  element("workspace-archive").fire("click");
  assert.equal(element("archive-dialog").open, false);
  Object.assign(workspaces[0]!, {
    archiveStatus: "needs_attention",
    state: "stopped",
  });
  await poll();
  assert.equal(
    element("workspace-state").textContent,
    "Archive needs attention",
  );
  element("pending-retry").fire("click");
  // Only the Checks badge's reading: the retry sends nothing.
  assert.deepEqual(
    requests.filter((request) => (request as string[])[0] !== "latestCheck"),
    [],
  );
  assert.ok(storage.has("argent.pending"));
  element("pending-dismiss").click();
  assert.equal(storage.has("argent.pending"), false);
});

test("rename shows what stays, sends the trimmed name once and keeps the dialog open on a refusal", async () => {
  const { element, workspaces, poll, renames, rename } = await launch();
  Object.assign(workspaces[0]!, { name: "Silver", symbol: "Ag" });
  Object.assign(workspaces[0]!.local!, {
    branch: "argent/silver",
    element: "silver",
  });
  await poll();
  const texts = (cls: string) => {
    const found: string[] = [];
    const walk = (node: ReturnType<typeof element>) => {
      for (const child of node.children) {
        if (child.className.split(" ").includes(cls))
          found.push(child.textContent);
        walk(child);
      }
    };
    walk(element("workspace-list"));
    return found;
  };
  // The name and its symbol in the sidebar; an older workspace shows its branch.
  assert.deepEqual(texts("row-label").sort(), ["Silver", "argent/two"]);
  assert.deepEqual(texts("row-symbol"), ["Ag"]);
  // The header names the workspace as the sidebar does, after its repository.
  assert.equal(element("workspace-title").textContent, "Silver");
  assert.equal(element("workspace-project").textContent, "repo");
  assert.equal(element("workspace-project").hidden, false);
  assert.equal(element("workspace-branch").textContent, "argent/silver");
  element("workspace-rename").click();
  assert.equal(element("rename-dialog").open, true);
  assert.equal(element("rename-input").value, "Silver");
  assert.match(
    element("rename-keeps").textContent,
    /symbol Ag and the branch argent\/silver stay/,
  );
  element("rename-input").value = "   ";
  element("rename-form").fire("submit");
  assert.deepEqual(renames, []);
  assert.equal(element("rename-error").hidden, false);
  rename.refuse = "Another workspace in this repository is already named Gold";
  element("rename-input").value = "Gold";
  element("rename-form").fire("submit");
  await settle();
  assert.equal(element("rename-dialog").open, true);
  assert.match(element("rename-error").textContent, /already named Gold/);
  rename.refuse = "";
  element("rename-input").value = "  Pricing fix ";
  element("rename-form").fire("submit");
  element("rename-form").fire("submit");
  await settle();
  assert.deepEqual(renames, [
    ["one", "Gold"],
    ["one", "Pricing fix"],
  ]);
  assert.equal(element("rename-dialog").open, false);
  assert.deepEqual(texts("row-label").sort(), ["Pricing fix", "argent/two"]);
  assert.deepEqual(texts("row-symbol"), ["Ag"]);
  assert.equal(element("workspace-title").textContent, "Pricing fix");
  assert.equal(element("details-name").textContent, "Pricing fix (Ag)");
  // An older workspace has no name: its repository and branch stand for it.
  await openWorkspace(element, "two");
  assert.equal(element("workspace-title").textContent, "repo");
  assert.equal(element("workspace-project").hidden, true);
  await openWorkspace(element, "one");
  assert.equal(element("details-branch").textContent, "argent/silver");
});

test("switching workspace closes a rename without sending it", async () => {
  const { element, renames } = await launch();
  element("workspace-rename").click();
  element("rename-input").value = "Elsewhere";
  await openWorkspace(element, "two");
  assert.equal(element("rename-dialog").open, false);
  element("rename-form").fire("submit");
  await settle();
  assert.deepEqual(renames, []);
});

test("a poll that read the workspace during a commit cannot block Archive after the commit is reported", async () => {
  const { element, workspaces, list, poll } = await launch();
  element("workspace-commit").click();
  element("commit-author").value = "Fixture";
  element("commit-email").value = "fixture@example.invalid";
  element("commit-message").value = "Record staged changes";
  element("commit-review").click();
  await settle();
  // The service holds the commit intent while a poll reads the workspace;
  // that poll's answer arrives late.
  workspaces[0]!.commitNeedsAttention = true;
  let answer!: () => void;
  list.held = new Promise<void>((resolve) => (answer = resolve));
  await poll();
  // The commit completes, and the dialog reports it.
  delete workspaces[0]!.commitNeedsAttention;
  delete list.held;
  element("commit-confirm").click();
  await settle();
  assert.match(
    element("commit-status").textContent,
    /^Created commit c+\. It is on this Mac only/,
  );
  answer();
  await settle();
  await settle();
  assert.equal(element("workspace-archive").disabled, false);
  element("commit-close").click();
  element("workspace-archive").click();
  assert.equal(element("archive-dialog").open, true);
});

test("a late workspace list cannot undo a confirmed rename", async () => {
  const { element, list, poll } = await launch();
  let release!: () => void;
  list.held = new Promise<void>((resolve) => (release = resolve));
  await poll();
  element("workspace-rename").click();
  element("rename-input").value = "Review checkout";
  element("rename-form").fire("submit");
  await settle();
  assert.match(element("workspace-list").text, /Review checkout/);
  delete list.held;
  release();
  await settle();
  await settle();
  assert.match(element("workspace-list").text, /Review checkout/);
});

for (const timing of ["before", "after"]) {
  test(`an archive refusal arriving ${timing} switching belongs to the original workspace`, async () => {
    const { element, archive, sent, archiveClean } = await launch();
    let refuse!: (error: Error) => void;
    archive.result = new Promise<never>((_, reject) => (refuse = reject));
    await archiveClean();
    if (timing === "after") await openWorkspace(element, "two");
    refuse(new Error("This worktree contains uncommitted changes."));
    await settle();
    if (timing === "before") {
      assert.equal(element("error-banner").hidden, false);
      await openWorkspace(element, "two");
    }
    assert.equal(element("error-banner").hidden, true);
    await openWorkspace(element, "one");
    assert.equal(element("error-banner").hidden, false);
    assert.match(element("error-text").textContent, /uncommitted changes/);
    element("dismiss-error").click();
    await openWorkspace(element, "two");
    await openWorkspace(element, "one");
    assert.equal(element("error-banner").hidden, true);
    assert.deepEqual(sent, [["one", KEEP]]);
  });
}
