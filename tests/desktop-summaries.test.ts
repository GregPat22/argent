import assert from "node:assert/strict";
import { test } from "node:test";
import {
  summaryIds,
  validateWorkspaceSummaries,
} from "../src/desktop/summaries.js";

// The bridge passes a workspace summary to the renderer only when every field
// is one it can state as a record (spec 0020, "The attention rule").

const ID = "11111111-1111-4111-8111-111111111111";
const RUN = "22222222-2222-4222-8222-222222222222";
const A = "a".repeat(40);

const valid = () => ({
  kind: "workspace-summary",
  workspaceId: ID,
  agent: {
    id: RUN,
    status: "completed",
    createdAt: 10,
    endedAt: 20,
    headSha: A,
  },
  check: {
    id: RUN,
    status: "completed",
    outcome: "passed",
    headSha: A,
    endedAt: 30,
  },
  publication: {
    status: "published",
    phase: "complete",
    headSha: A,
    url: "https://github.com/example/project/pull/3",
    repository: "example/project",
    recordedAt: 40,
  },
});

test("a valid summary passes unchanged", () => {
  assert.deepEqual(validateWorkspaceSummaries({ items: [valid()] }, [ID]), [
    valid(),
  ]);
  const uncertain = {
    ...valid(),
    agent: {
      ...valid().agent,
      status: "running",
      endedAt: null,
      headSha: null,
    },
    check: { ...valid().check, status: "queued", outcome: null, endedAt: null },
    publication: {
      ...valid().publication,
      status: "needs_attention",
      phase: "push",
      url: null,
    },
  };
  assert.deepEqual(validateWorkspaceSummaries({ items: [uncertain] }, [ID]), [
    uncertain,
  ]);
});

test("a SHA-256 repository's heads pass, as the service records them", () => {
  const B = "b".repeat(64);
  const item = valid();
  const sha256 = {
    ...item,
    agent: { ...item.agent, headSha: B },
    check: { ...item.check, headSha: B },
  };
  assert.deepEqual(validateWorkspaceSummaries({ items: [sha256] }, [ID]), [
    sha256,
  ]);
  // Only the two full lengths: a 41 to 63 digit value is not an object ID.
  for (const headSha of ["b".repeat(41), "b".repeat(63), "B".repeat(64)])
    assert.throws(() =>
      validateWorkspaceSummaries(
        { items: [{ ...item, agent: { ...item.agent, headSha } }] },
        [ID],
      ),
    );
});

test("anything unexpected refuses the whole reply", () => {
  const item = valid();
  const bad: unknown[] = [
    { ...item, workspaceId: RUN },
    { ...item, kind: "other" },
    { ...item, extra: "agent text" },
    { ...item, agent: { ...item.agent, summary: "All tests pass" } },
    { ...item, agent: { ...item.agent, status: "done" } },
    { ...item, agent: { ...item.agent, awaitingPermission: true } },
    { ...item, agent: { ...item.agent, endedAt: null } },
    { ...item, agent: { ...item.agent, status: "running" } },
    { ...item, agent: { ...item.agent, status: "failed" } },
    { ...item, agent: { ...item.agent, headSha: "abc" } },
    { ...item, check: { ...item.check, outcome: "succeeded" } },
    { ...item, check: { ...item.check, status: "running", endedAt: null } },
    { ...item, check: { ...item.check, freshness: "current" } },
    { ...item, publication: { ...item.publication, recordedAt: 0 } },
    {
      ...item,
      publication: {
        ...item.publication,
        url: "https://example.invalid/example/project/pull/3",
      },
    },
    {
      ...item,
      publication: { ...item.publication, status: "needs_attention" },
    },
  ];
  for (const value of bad)
    assert.throws(
      () => validateWorkspaceSummaries({ items: [value] }, [ID]),
      /Invalid workspace summary/,
      JSON.stringify(value),
    );
  assert.throws(() => validateWorkspaceSummaries({ items: [] }, [ID]));
  assert.throws(() => validateWorkspaceSummaries([valid()], [ID]));
  assert.throws(() =>
    validateWorkspaceSummaries({ items: [valid()], more: 1 }, [ID]),
  );
});

test("the renderer may ask about up to 100 distinct workspaces", () => {
  assert.deepEqual(summaryIds([ID, RUN]), [ID, RUN]);
  for (const bad of [
    ID,
    [ID, ID],
    ["../x"],
    Array.from(
      { length: 101 },
      (_, n) => `11111111-1111-4111-8111-${String(n).padStart(12, "0")}`,
    ),
  ])
    assert.throws(() => summaryIds(bad), /Expected up to 100/);
});
