import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { DesktopClient } from "../src/desktop/bridge.js";
import {
  validateRoadmapCandidates,
  validateRoadmapReading,
} from "../src/desktop/roadmap.js";
import { ROADMAP_LIMITS } from "../src/roadmap-file.js";
import { requestTimeouts, sameBuildHealth } from "./service-health-fixture.js";

const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const base = "a".repeat(40);
const reading = (overrides: Record<string, unknown> = {}) => ({
  kind: "workspace-roadmap",
  workspaceId: id,
  baseSha: base,
  choice: { path: "ROADMAP.md", chosenAt: 1 },
  suggestion: null,
  file: { path: "ROADMAP.md", state: "read", text: "- [ ] one\n" },
  checked: false,
  ...overrides,
});
const listing = (overrides: Record<string, unknown> = {}) => ({
  kind: "roadmap-candidates",
  workspaceId: id,
  baseSha: base,
  entries: [
    { path: "ROADMAP.md", size: 10 },
    { path: "docs/plan.md", size: 20 },
  ],
  truncated: false,
  ...overrides,
});

test("roadmap readings are accepted only in their exact shape", () => {
  const valid = [
    reading(),
    reading({ choice: null, file: null, suggestion: "ROADMAP.md" }),
    reading({ choice: null, file: null }),
    reading({ file: { path: "ROADMAP.md", state: "absent" } }),
    ...["too-large", "not-utf8", "link", "submodule", "directory"].map(
      (reason) =>
        reading({ file: { path: "ROADMAP.md", state: "refused", reason } }),
    ),
    reading({
      file: {
        path: "ROADMAP.md",
        state: "read",
        text: "<script>alert(1)</script>",
      },
    }),
  ];
  for (const value of valid)
    assert.deepEqual(validateRoadmapReading(value, id), value);
  const invalid = [
    null,
    [],
    reading({ workspaceId: other }),
    reading({ kind: "workspace-changes" }),
    reading({ baseSha: "HEAD" }),
    reading({ checked: true }),
    reading({ extra: 1 }),
    reading({ suggestion: "ROADMAP.md" }),
    reading({ choice: null, file: null, suggestion: "other.md" }),
    reading({ choice: null }),
    reading({ file: null }),
    reading({ choice: { path: "../x.md", chosenAt: 1 } }),
    reading({ choice: { path: "ROADMAP.md", chosenAt: -1 } }),
    reading({ choice: { path: "ROADMAP.md", chosenAt: 1, by: "x" } }),
    reading({ file: { path: "other.md", state: "absent" } }),
    reading({ file: { path: "ROADMAP.md", state: "absent", text: "" } }),
    reading({ file: { path: "ROADMAP.md", state: "refused", reason: "x" } }),
    reading({ file: { path: "ROADMAP.md", state: "read" } }),
    reading({ file: { path: "ROADMAP.md", state: "read", text: 1 } }),
    reading({
      file: {
        path: "ROADMAP.md",
        state: "read",
        text: "x".repeat(ROADMAP_LIMITS.fileBytes + 1),
      },
    }),
    reading({ file: { path: "ROADMAP.md", state: "checked", text: "" } }),
  ];
  for (const value of invalid)
    assert.throws(
      () => validateRoadmapReading(value, id),
      JSON.stringify(value)?.slice(0, 80),
    );
});

test("roadmap listings are accepted only with offered names and bounded sizes", () => {
  assert.deepEqual(validateRoadmapCandidates(listing(), id), listing());
  const many = Array.from({ length: ROADMAP_LIMITS.entries + 1 }, (_, n) => ({
    path: `${n}.md`,
    size: 1,
  }));
  for (const value of [
    listing({ workspaceId: other }),
    listing({ truncated: "no" }),
    listing({ extra: true }),
    listing({ entries: many }),
    listing({
      entries: [
        { path: "ROADMAP.md", size: 1 },
        { path: "ROADMAP.md", size: 1 },
      ],
    }),
    listing({ entries: [{ path: "../x.md", size: 1 }] }),
    listing({ entries: [{ path: "code.ts", size: 1 }] }),
    listing({ entries: [{ path: "a\u{202e}.md", size: 1 }] }),
    listing({
      entries: [{ path: "a.md", size: ROADMAP_LIMITS.fileBytes + 1 }],
    }),
    listing({ entries: [{ path: "a.md", size: 1, mode: "120000" }] }),
  ])
    assert.throws(() => validateRoadmapCandidates(value, id));
});

test("the bridge sends a choice only for a path it offered this workspace", async () => {
  const directory = mkdtempSync(join(tmpdir(), "argent-roadmap-bridge-"));
  writeFileSync(
    join(directory, "service.json"),
    JSON.stringify({
      version: 1,
      port: 1234,
      token: "a".repeat(64),
      instanceId: id,
      pid: 1,
    }),
  );
  const originalFetch = globalThis.fetch;
  const originalTimeout = AbortSignal.timeout;
  const routes: string[] = [];
  const bodies: unknown[] = [];
  let response: unknown;
  const timeouts: number[] = [];
  globalThis.fetch = async (input, init) => {
    const health = sameBuildHealth(input, id);
    if (health) return health;
    routes.push(
      `${init?.method} ${String(input).replace(/^.*\/workspaces/, "")}`,
    );
    if (init?.body) bodies.push(JSON.parse(String(init.body)));
    return Response.json(response);
  };
  AbortSignal.timeout = (milliseconds: number) => {
    timeouts.push(milliseconds);
    return new AbortController().signal;
  };
  try {
    const client = new DesktopClient(directory);
    // Nothing offered yet: no path reaches the service.
    assert.equal(
      (await client.call("chooseRoadmap", [id, "ROADMAP.md"])).ok,
      false,
    );
    for (const args of [[], [id, "x"], ["../", "ROADMAP.md"], [42]])
      assert.equal((await client.call("roadmap", args)).ok, false);
    assert.deepEqual(routes, []);
    // A reading's suggestion is offered.
    response = reading({ choice: null, file: null, suggestion: "ROADMAP.md" });
    assert.equal((await client.call("roadmap", [id])).ok, true);
    assert.equal(
      (await client.call("chooseRoadmap", [other, "ROADMAP.md"])).ok,
      false,
    );
    response = reading();
    assert.equal(
      (await client.call("chooseRoadmap", [id, "ROADMAP.md"])).ok,
      true,
    );
    // A listing's entries are offered; anything else is refused here.
    response = listing();
    assert.equal((await client.call("roadmapCandidates", [id])).ok, true);
    for (const path of [
      "docs/other.md",
      "../ROADMAP.md",
      "docs/plan.md/",
      7,
      null,
    ])
      assert.equal((await client.call("chooseRoadmap", [id, path])).ok, false);
    assert.equal(
      (await client.call("chooseRoadmap", [id, "docs/plan.md", "extra"])).ok,
      false,
    );
    response = reading({
      choice: { path: "docs/plan.md", chosenAt: 2 },
      file: { path: "docs/plan.md", state: "absent" },
    });
    assert.equal(
      (await client.call("chooseRoadmap", [id, "docs/plan.md"])).ok,
      true,
    );
    // A reply for another file than the one chosen is refused.
    response = reading();
    assert.equal(
      (await client.call("chooseRoadmap", [id, "docs/plan.md"])).ok,
      false,
    );
    // A new listing replaces the last one: its paths alone are offered.
    response = listing({ entries: [{ path: "ROADMAP.md", size: 10 }] });
    assert.equal((await client.call("roadmapCandidates", [id])).ok, true);
    assert.equal(
      (await client.call("chooseRoadmap", [id, "docs/plan.md"])).ok,
      false,
    );
    // A new reading replaces the last suggestion.
    response = reading({ choice: null, file: null, suggestion: null });
    assert.equal((await client.call("roadmap", [id])).ok, true);
    response = listing({ entries: [] });
    assert.equal((await client.call("roadmapCandidates", [id])).ok, true);
    assert.equal(
      (await client.call("chooseRoadmap", [id, "ROADMAP.md"])).ok,
      false,
    );
    // A listing for another workspace offers nothing.
    response = listing({ entries: [{ path: "x.md", size: 1 }] });
    assert.equal((await client.call("roadmapCandidates", [other])).ok, false);
    assert.equal(
      (await client.call("chooseRoadmap", [other, "x.md"])).ok,
      false,
    );
    assert.deepEqual(routes, [
      `GET /${id}/roadmap`,
      `POST /${id}/roadmap-choice`,
      `GET /${id}/roadmap-candidates`,
      `POST /${id}/roadmap-choice`,
      `POST /${id}/roadmap-choice`,
      `GET /${id}/roadmap-candidates`,
      `GET /${id}/roadmap`,
      `GET /${id}/roadmap-candidates`,
      `GET /${other}/roadmap-candidates`,
    ]);
    assert.deepEqual(bodies, [
      { path: "ROADMAP.md" },
      { path: "docs/plan.md" },
      { path: "docs/plan.md" },
    ]);
    assert.ok(requestTimeouts(timeouts).every((value) => value === 20000));
  } finally {
    globalThis.fetch = originalFetch;
    AbortSignal.timeout = originalTimeout;
    rmSync(directory, { recursive: true, force: true });
  }
});
