import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { makeServer } from "../src/http.js";
import { summarizeWorkspace } from "../src/workspace-summary.js";
import { localCheckFixture as fixture } from "./local-check-fixture.js";

// Spec 0020, "The attention rule": a cheap summary of every listed workspace,
// read from the store alone, with no check freshness.

test("the summary reads the newest agent run, check and receipt from the store", async (t) => {
  const f = await fixture(t);
  assert.deepEqual(summarizeWorkspace(f.store, f.id, "operator"), {
    kind: "workspace-summary",
    workspaceId: f.id,
    agent: null,
    check: null,
    publication: null,
  });

  const run = f.store.createRun(f.id, "A task", "summary-run", 60_000);
  let summary = summarizeWorkspace(f.store, f.id, "operator");
  assert.deepEqual(summary.agent, {
    id: run.id,
    status: "queued",
    createdAt: run.createdAt,
    endedAt: null,
    headSha: null,
  });
  const claimed = f.store.claim(60_000)!;
  assert.equal(claimed.id, run.id);
  f.store.finish(run.id, claimed.leaseToken!, "failed", { reason: "x" });
  summary = summarizeWorkspace(f.store, f.id, "operator");
  assert.equal(summary.agent?.status, "failed");
  assert.ok(summary.agent!.endedAt! >= run.createdAt);

  await f.enqueue();
  assert.equal(await f.worker.tick(), true);
  summary = summarizeWorkspace(f.store, f.id, "operator");
  const recorded = f.store.localChecks.latestRecorded(f.id, "operator")!;
  assert.deepEqual(summary.check, {
    id: recorded.id,
    status: "completed",
    outcome: "passed",
    headSha: recorded.headSha,
    endedAt: summary.check!.endedAt,
  });
  assert.ok(summary.check!.endedAt);
  // No freshness: the summary says nothing about whether the files match,
  // and a changed worktree does not change it.
  assert.equal(Object.hasOwn(summary.check!, "freshness"), false);
  writeFileSync(join(f.directory, "file.txt"), "moved on\n");
  assert.deepEqual(summarizeWorkspace(f.store, f.id, "operator"), summary);
  // Without the service's operator, no check is read.
  assert.equal(summarizeWorkspace(f.store, f.id, undefined).check, null);
});

test("the summaries route takes only distinct workspace ids and keeps their order", async (t) => {
  const f = await fixture(t),
    token = "t".repeat(32);
  const second = f.store.createWorkspace("https://github.com/test/repo");
  const server = makeServer(f.store, token, {
    worktreeRoot: f.worktrees,
    localCommandOperatorId: "operator",
    localChecks: true,
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}/workspace-summaries`;
  const headers = { authorization: `Bearer ${token}` };
  const get = (query: string) => fetch(`${base}${query}`, { headers });

  assert.equal((await fetch(`${base}?id=${f.id}`)).status, 401);
  const response = await get(`?id=${second.id}&id=${f.id}`);
  assert.equal(response.status, 200);
  const body = (await response.json()) as {
    items: { workspaceId: string; publication: unknown }[];
  };
  assert.deepEqual(
    body.items.map((item) => item.workspaceId),
    [second.id, f.id],
  );
  assert.equal((await get("")).status, 200);
  for (const bad of [
    `?id=${f.id}&id=${f.id}`,
    `?id=${f.id}&argv=x`,
    "?id=not-an-id",
    "?" + Array.from({ length: 101 }, () => `id=${randomUUID()}`).join("&"),
  ])
    assert.equal((await get(bad)).status, 400, bad);
  assert.equal((await get(`?id=${randomUUID()}`)).status, 404);
});
