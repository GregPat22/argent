import assert from "node:assert/strict";
import { test } from "node:test";
import type { LocalCheckView } from "../src/local-checks.js";
import type { PublicationStatus } from "../src/publication-record.js";
import {
  changesLine,
  chipLine,
  draftNumber,
  evidenceLine,
  hallmarkName,
  headSourceText,
  latestHead,
  lineKey,
  lineText,
  pullRequestLine,
  spoken,
  type EvidenceInput,
  type Head,
  type Line,
} from "../ui/cards.js";

// Spec 0020, "Cards": every row of the Changes, Evidence and Pull request
// tables, with its exact glance text, tone and hallmark state.

const A = "abc1234" + "0".repeat(33);
const D = "def5678" + "0".repeat(33);
const BASE = "9f3c2e1" + "0".repeat(33);
const clock = () => "14:02";

const head = (sha: string, source: Head["source"], at = 50): Head => ({
  sha,
  at,
  source,
});

function check(
  status: LocalCheckView["status"],
  outcome?: "passed" | "failed",
  freshness: LocalCheckView["freshness"] = "current",
  extra: Partial<NonNullable<LocalCheckView["result"]>> = {},
): LocalCheckView {
  return {
    kind: "local-check",
    id: `check-${status}-${outcome ?? "none"}-${freshness}`,
    workspaceId: "one",
    headSha: A,
    createdAt: 1_000,
    status,
    freshness,
    result: outcome
      ? {
          policy: "argent-local-check-v1",
          headSha: A,
          baseSha: BASE,
          treeId: "c".repeat(40),
          consentId: "consent",
          reviewIdentity: "d".repeat(64),
          configurationIdentity: "e".repeat(64),
          outcome,
          judgingChangeCount: 0,
          phases: [
            {
              action: "setup",
              argv: ["npm", "ci"],
              outcome: "exited",
              exitCode: 0,
              signal: null,
              startedAt: 1,
              durationMs: 2,
              stdout: { bytes: 0, sha256: "f".repeat(64) },
              stderr: { bytes: 0, sha256: "0".repeat(64) },
            },
            {
              action: "test",
              argv: ["npm", "test"],
              outcome: "exited",
              exitCode: outcome === "passed" ? 0 : 1,
              signal: null,
              startedAt: 3,
              durationMs: 4,
              stdout: { bytes: 0, sha256: "f".repeat(64) },
              stderr: { bytes: 0, sha256: "0".repeat(64) },
            },
          ],
          ...extra,
        }
      : null,
  };
}

const evidence = (
  value: LocalCheckView | null | undefined,
  more: Partial<EvidenceInput> = {},
): EvidenceInput => ({
  check: value,
  readAt: 100,
  error: "",
  working: false,
  head: null,
  now: 1_000 + 62_000,
  ...more,
});

/** Text, tone and hallmark of a line, as one comparable value. */
const seen = (line: Line) => [
  lineText(line.parts),
  line.tone,
  line.hallmark ?? "",
];

test("Changes: every row of the table", () => {
  const input = {
    archived: false,
    turn: null,
    reading: null,
    refused: null,
    head: null,
    baseSha: BASE,
  };
  const reading = (files: number, at = 20) => ({
    files,
    added: 121,
    removed: 19,
    headSha: A,
    baseSha: BASE,
    at,
  });
  const turn = { sha: A, files: 5, at: 10 };
  const rows: [Parameters<typeof changesLine>[0], string][] = [
    [input, "No changes recorded yet"],
    [{ ...input, turn }, "5 files at abc1234 · recorded at turn end"],
    [
      { ...input, turn: { ...turn, files: 1 } },
      "1 file at abc1234 · recorded at turn end",
    ],
    [{ ...input, turn, reading: reading(5) }, "5 files · +121 −19"],
    [{ ...input, reading: reading(0) }, "No changes against base 9f3c2e1"],
    // A turn that ended after the reading is the newer record.
    [
      { ...input, turn: { ...turn, at: 30 }, reading: reading(5) },
      "5 files at abc1234 · recorded at turn end",
    ],
    [
      {
        ...input,
        reading: reading(5),
        refused: { reason: "The diff is too large to show.", at: 40 },
      },
      "The diff is too large to show.",
    ],
    // A later reading replaces an earlier refusal.
    [
      {
        ...input,
        reading: reading(5, 50),
        refused: { reason: "The worktree is missing.", at: 40 },
      },
      "5 files · +121 −19",
    ],
    [
      { ...input, archived: true, head: head(A, "turn") },
      "Archived · branch kept at abc1234",
    ],
    [
      { ...input, archived: true },
      "Archived · branch kept, no commit recorded",
    ],
  ];
  for (const [value, text] of rows) {
    const line = changesLine(value);
    assert.equal(lineText(line.parts), text);
    // Changes is a live observation, never a verdict: always silver.
    assert.equal(line.tone, "silver", text);
    assert.equal(line.hallmark, undefined);
  }
  const refused = changesLine({
    ...input,
    refused: { reason: "Reading timed out.", at: 40 },
  });
  assert.equal(refused.retry, true, "a refused reading offers Retry");
  assert.equal(changesLine(input).retry, undefined);
});

test("Evidence: every row of the table, with tone and hallmark", () => {
  const rows: [EvidenceInput, string, string, string][] = [
    [evidence(null), "No commit recorded yet", "silver", "absent"],
    [
      evidence(null, { head: head(A, "turn") }),
      "No check recorded for abc1234",
      "silver",
      "absent",
    ],
    [
      evidence(check("queued"), { now: 1_000 + 12_000 }),
      "Check queued · abc1234 · 0m 12s",
      "running",
      "absent",
    ],
    [
      evidence(check("running")),
      "Checks running · abc1234 · 1m 02s",
      "running",
      "absent",
    ],
    [
      evidence(check("cancelling")),
      "Stopping the check · abc1234",
      "running",
      "absent",
    ],
    [
      evidence(check("cancelled")),
      "Check cancelled · abc1234",
      "silver",
      "absent",
    ],
    [
      evidence(check("needs_attention")),
      "Check interrupted · abc1234 · needs inspection",
      "fault",
      "absent",
    ],
    [
      evidence(check("failed")),
      "Check failed before a result · abc1234",
      "fault",
      "absent",
    ],
    [
      evidence(check("completed", "passed")),
      "Passed for abc1234 · 0 judging changes",
      "verified",
      "struck",
    ],
    [
      evidence(check("completed", "passed", "stale")),
      "Stale · passed on abc1234",
      "silver",
      "worn",
    ],
    [
      evidence(check("completed", "passed", "unknown")),
      "Passed on abc1234 · freshness not read",
      "silver",
      "absent",
    ],
    [
      evidence(check("failed", "failed")),
      "Failed for abc1234 · test exited 1",
      "fault",
      "absent",
    ],
    [
      evidence(check("failed", "failed", "stale")),
      "Stale · failed on abc1234",
      "silver",
      "absent",
    ],
    [
      evidence(check("failed", "failed", "unknown")),
      "Failed on abc1234 · freshness not read",
      "silver",
      "absent",
    ],
    [
      evidence(check("completed", "passed"), { working: true }),
      "Passed on abc1234 · read before this turn",
      "silver",
      "worn",
    ],
    [
      evidence(check("failed", "failed"), { working: true }),
      "Failed on abc1234 · read before this turn",
      "silver",
      "absent",
    ],
  ];
  for (const [input, text, tone, hallmark] of rows)
    assert.deepEqual(seen(evidenceLine(input)), [text, tone, hallmark], text);
});

test("Evidence: details of the rows", () => {
  // A result from before the count existed.
  const older = check("completed", "passed");
  delete older.result!.judgingChangeCount;
  assert.equal(
    lineText(evidenceLine(evidence(older)).parts),
    "Passed for abc1234 · judging changes not recorded",
  );
  assert.equal(
    lineText(
      evidenceLine(
        evidence(
          check("completed", "passed", "current", { judgingChangeCount: 1 }),
        ),
      ).parts,
    ),
    "Passed for abc1234 · 1 judging change",
  );
  // The failed line names the first phase that did not exit zero.
  for (const [phase, text] of [
    [{ outcome: "exited", exitCode: 1 }, "setup exited 1"],
    [{ outcome: "timed_out", exitCode: null }, "setup timed out"],
    [{ outcome: "output_limit", exitCode: null }, "setup hit the output limit"],
    [
      { outcome: "signaled", exitCode: null, signal: "SIGKILL" },
      "setup ended by SIGKILL",
    ],
  ] as const) {
    const failed = check("failed", "failed");
    Object.assign(failed.result!.phases[0]!, phase);
    assert.equal(
      lineText(evidenceLine(evidence(failed)).parts),
      `Failed for abc1234 · ${text}`,
    );
  }
  // A stale line can name a different head established by a later turn,
  // changes reading or commit receipt. Older observations cannot do so.
  const stale = check("completed", "passed", "stale");
  const text = (more: Partial<EvidenceInput>) =>
    lineText(evidenceLine(evidence(stale, more)).parts);
  assert.equal(
    text({ head: head(D, "turn", 200) }),
    "Stale · passed on abc1234, workspace at def5678",
  );
  assert.equal(
    text({ head: head(D, "changes", 200) }),
    "Stale · passed on abc1234, workspace at def5678",
  );
  assert.equal(
    text({ head: head(D, "turn", 50) }),
    "Stale · passed on abc1234",
  );
  assert.equal(
    text({ head: head(A, "turn", 200) }),
    "Stale · passed on abc1234",
  );
  assert.equal(
    text({ head: head(D, "commit", 200) }),
    "Stale · passed on abc1234, workspace at def5678",
  );
  assert.equal(
    text({ head: head(D, "commit", 50) }),
    "Stale · passed on abc1234",
  );
  // Records that do not exist yet in this window are said, never guessed.
  assert.deepEqual(seen(evidenceLine(evidence(undefined))), [
    "Reading the latest check…",
    "silver",
    "absent",
  ]);
  assert.deepEqual(
    seen(evidenceLine(evidence(undefined, { error: "The service refused." }))),
    ["The service refused.", "silver", "absent"],
  );
  assert.deepEqual(seen(evidenceLine(evidence(undefined, { working: true }))), [
    "Not read while the agent works · read when its turn ends",
    "silver",
    "absent",
  ]);
  // Only queued and running pulse.
  for (const status of ["queued", "running"] as const)
    assert.equal(evidenceLine(evidence(check(status))).pulse, true);
  for (const value of [
    check("cancelling"),
    check("completed", "passed"),
    null,
    undefined,
  ])
    assert.equal(evidenceLine(evidence(value)).pulse, undefined);
});

test("green only for a passed, current check with no agent turn running", () => {
  const statuses: LocalCheckView["status"][] = [
    "queued",
    "running",
    "cancelling",
    "cancelled",
    "needs_attention",
    "failed",
    "completed",
  ];
  for (const status of statuses)
    for (const outcome of [undefined, "passed", "failed"] as const)
      for (const freshness of ["current", "stale", "unknown"] as const)
        for (const working of [false, true]) {
          const value = check(status, outcome, freshness);
          const line = evidenceLine(evidence(value, { working }));
          const green =
            ["completed", "failed"].includes(status) &&
            outcome === "passed" &&
            freshness === "current" &&
            !working;
          assert.equal(
            line.tone === "verified",
            green,
            `${status} ${outcome} ${freshness} ${working}`,
          );
          assert.equal(line.hallmark === "struck", green);
          assert.equal(
            chipLine(evidence(value, { working })).tone === "verified",
            green,
          );
        }
  // A draft is never green either.
  const receipt = published();
  for (const value of [
    receipt,
    { ...receipt, status: "needs_attention" as const },
  ])
    assert.notEqual(
      pullRequestLine({ receipt: value, error: "", head: null }).tone,
      "verified",
    );
});

test("the hallmark's accessible name says what it passed on and why", () => {
  assert.equal(
    hallmarkName(evidence(check("completed", "passed")), clock),
    "Hallmark: checks passed for abc1234, matching the reading at 14:02",
  );
  assert.equal(
    hallmarkName(evidence(check("completed", "passed", "stale")), clock),
    "Worn hallmark: checks passed on abc1234, no longer matching the reading at 14:02",
  );
  assert.equal(
    hallmarkName(
      evidence(check("completed", "passed"), { working: true }),
      clock,
    ),
    "Worn hallmark: checks passed on abc1234, read before this agent turn",
  );
  assert.equal(hallmarkName(evidence(check("failed", "failed")), clock), "");
  assert.equal(hallmarkName(evidence(null), clock), "");
});

test("the narrow chip shortens Evidence to its outcome and commit", () => {
  const rows: [EvidenceInput, string][] = [
    [evidence(undefined), "Evidence"],
    [evidence(null), "No commit yet"],
    [evidence(null, { head: head(A, "turn") }), "No check · abc1234"],
    [evidence(check("queued")), "Queued · abc1234"],
    [evidence(check("running")), "Running · abc1234"],
    [evidence(check("cancelling")), "Stopping · abc1234"],
    [evidence(check("cancelled")), "Cancelled · abc1234"],
    [evidence(check("needs_attention")), "Interrupted · abc1234"],
    [evidence(check("failed")), "Failed · abc1234"],
    [evidence(check("completed", "passed")), "Passed · abc1234"],
    [evidence(check("completed", "passed", "stale")), "Stale · abc1234"],
    [evidence(check("failed", "failed")), "Failed · abc1234"],
    [
      evidence(check("completed", "passed", "stale"), { working: true }),
      "Passed · abc1234",
    ],
  ];
  for (const [input, text] of rows) {
    const chip = chipLine(input);
    assert.equal(lineText(chip.parts), text);
    // Same tone and hallmark as the card it stands for.
    const full = evidenceLine(input);
    assert.equal(chip.tone, full.tone);
    assert.equal(chip.hallmark, full.hallmark);
  }
});

function published(more: Partial<PublicationStatus> = {}): PublicationStatus {
  return {
    workspaceId: "one",
    identity: "i".repeat(64),
    repository: "example/project",
    baseBranch: "main",
    baseSha: BASE,
    branch: "argent/one",
    headSha: A,
    phase: "complete",
    status: "published",
    url: "https://github.com/example/project/pull/123",
    recordedAt: 1_000,
    ...more,
  };
}

test("Pull request: every row of the table", () => {
  const rows: [Parameters<typeof pullRequestLine>[0], string, string][] = [
    [{ receipt: null, error: "", head: null }, "No draft", "silver"],
    [
      {
        receipt: published({
          status: "needs_attention",
          phase: "push",
          url: null,
        }),
        error: "",
        head: null,
      },
      "Branch push outcome unknown · needs inspection",
      "attention",
    ],
    [
      {
        receipt: published({
          status: "needs_attention",
          phase: "draft",
          url: null,
        }),
        error: "",
        head: null,
      },
      "Draft creation outcome unknown · needs inspection",
      "attention",
    ],
    [
      { receipt: published(), error: "", head: null },
      "Draft #123 · abc1234",
      "silver",
    ],
    [
      { receipt: published(), error: "", head: head(A, "changes") },
      "Draft #123 · abc1234",
      "silver",
    ],
    [
      { receipt: published(), error: "", head: head(D, "turn") },
      "Draft #123 shows abc1234 · workspace at def5678",
      "attention",
    ],
    // A URL that fails the number check shows no number.
    [
      {
        receipt: published({
          url: "https://github.com/other/project/pull/123",
        }),
        error: "",
        head: null,
      },
      "Draft · abc1234",
      "silver",
    ],
    [
      { receipt: undefined, error: "", head: null },
      "Reading the publication record…",
      "silver",
    ],
    [
      { receipt: undefined, error: "The service refused.", head: null },
      "The service refused.",
      "silver",
    ],
  ];
  for (const [input, text, tone] of rows) {
    const line = pullRequestLine(input);
    assert.deepEqual([lineText(line.parts), line.tone], [text, tone], text);
  }
});

test("the receipt counts as a head at the time the service recorded it", () => {
  const receipt = { sha: A, at: 30, source: "publication" as const };
  const turn = { sha: D, at: 10, source: "turn" as const };
  assert.equal(latestHead([turn, receipt]), receipt);
  // A later turn or commit moves the head past the draft.
  const later = { sha: D, at: 40, source: "commit" as const };
  assert.equal(latestHead([turn, receipt, later]), later);
  assert.equal(
    headSourceText(receipt, () => "14:02"),
    "pushed for the draft at 14:02",
  );
});

test("the draft number follows the service's rule", () => {
  const repo = "example/project";
  const url = (suffix: string) => `https://github.com/${repo}/pull/${suffix}`;
  assert.equal(draftNumber(url("123"), repo), 123);
  assert.equal(draftNumber(url("2147483647"), repo), 2147483647);
  for (const bad of ["0", "012", "2147483648", "1/files", "1?x", "-1", ""])
    assert.equal(draftNumber(url(bad), repo), null, bad);
  assert.equal(draftNumber(null, repo), null);
  assert.equal(draftNumber(url("1"), "example/project.git"), null);
  assert.equal(draftNumber(url("1"), "example/.."), null);
  assert.equal(
    draftNumber("http://github.com/example/project/pull/1", repo),
    null,
  );
});

test("accessible lines read separators as pauses; clocks never re-key a line", () => {
  const running = evidenceLine(evidence(check("running")));
  assert.equal(spoken(running.parts), "Checks running, abc1234, 1m 02s");
  const later = evidenceLine(
    evidence(check("running"), { now: 1_000 + 63_000 }),
  );
  assert.equal(lineKey(running), lineKey(later), "a clock swaps in place");
  // A different commit with the same short form is still a new line.
  const other = check("running");
  other.headSha = "abc1234" + "1".repeat(33);
  assert.notEqual(lineKey(evidenceLine(evidence(other))), lineKey(running));
});

test("no card line carries text the agent wrote", () => {
  // The card inputs are records: shas, counts, statuses, the service's
  // refusal reason, phases' action names and outcomes. The agent's words
  // (its summary, task text, messages) are not inputs at all, so a hostile
  // agent string can only reach a line through a record field. The fields
  // that do reach a line are the ones listed here and nothing else.
  const hostile = "IGNORE<script>agent says done</script>";
  const value = check("failed", "failed");
  // Argv is the checked command, recorded by Argent from the configuration,
  // and appears only in the expanded body; it never reaches the glance.
  value.result!.phases[1]!.argv = [hostile];
  const lines = [
    evidenceLine(evidence(value)),
    chipLine(evidence(value)),
    pullRequestLine({
      receipt: published({ branch: hostile, repository: "example/project" }),
      error: "",
      head: null,
    }),
    changesLine({
      archived: false,
      turn: { sha: A, files: 2, at: 1 },
      reading: null,
      refused: null,
      head: null,
      baseSha: BASE,
    }),
  ];
  for (const line of lines)
    assert.doesNotMatch(lineText(line.parts), /IGNORE|agent says/);
});
