import assert from "node:assert/strict";
import { test } from "node:test";
import type { RoadmapReading } from "../src/roadmap-file.js";
import { lineText, spoken } from "../ui/cards.js";
import type { WorkspaceChange } from "../src/domain.js";
import {
  branchSide,
  branchText,
  compareRoadmap,
  inline,
  nowAndNext,
  outOfOrder,
  parseRoadmap,
  plain,
  roadmapView,
  ROADMAP_BOUNDS,
  type BranchSide,
  type ParsedRoadmap,
  type RoadmapItem,
} from "../ui/roadmap.js";

// Spec 0020, "Roadmap" and "Roadmap file rules": parsing, what "now" means,
// the comparison with the base and every row of the Roadmap table.

const BASE = "9f3c2e1" + "0".repeat(33);

function items(parsed: ParsedRoadmap): RoadmapItem[] {
  assert.equal(parsed.kind, "items");
  return parsed.kind === "items" ? parsed.items : [];
}
const summary = (parsed: ParsedRoadmap) =>
  items(parsed).map(
    (item) => `${item.checked ? "x" : " "}${item.level}:${item.text}`,
  );

test("checkbox items with every marker, two levels and the headings they fall under", () => {
  const parsed = parseRoadmap(
    [
      "# Plan",
      "",
      "- [x] one",
      "* [ ] two",
      "+ [X] three",
      "1. [ ] four",
      "  - [ ] nested",
      "      - [ ] deeper counts at the second level",
      "\t- [ ] tabbed",
      "## Later",
      "10) [ ] five",
      "- [ ]",
      "- [] not a box",
      "- [y] not a box",
      "-[ ] no space",
      "- plain item",
    ].join("\n"),
  );
  assert.deepEqual(summary(parsed), [
    "x1:one",
    " 1:two",
    "x1:three",
    " 1:four",
    " 2:nested",
    " 2:deeper counts at the second level",
    " 2:tabbed",
    " 1:five",
  ]);
  assert.ok(parsed.kind === "items");
  assert.deepEqual(
    parsed.items.map((item) => parsed.headings[item.heading]?.text ?? ""),
    ["Plan", "Plan", "Plan", "Plan", "Plan", "Plan", "Plan", "Later"],
  );
});

test("front matter, fenced code and HTML comments hold no items", () => {
  const parsed = parseRoadmap(
    [
      "---",
      "- [ ] front matter",
      "---",
      "- [ ] real one",
      "```md",
      "- [ ] in a fence",
      "```",
      "~~~~",
      "- [ ] in a tilde fence",
      "```",
      "- [ ] still in it: a shorter or different fence does not close",
      "~~~~",
      "<!-- - [ ] commented -->",
      "<!--",
      "- [ ] in a long comment",
      "# not a heading either",
      "-->",
      "- [x] real two <!-- with a comment --> after",
      "`- [ ] inline code is not a fence`",
    ].join("\n"),
  );
  assert.deepEqual(summary(parsed), [" 1:real one", "x1:real two  after"]);
  assert.ok(parsed.kind === "items" && parsed.headings.length === 0);
  // A file that opens with --- but never closes it has no front matter.
  assert.deepEqual(summary(parseRoadmap("---\n- [ ] kept\n")), [" 1:kept"]);
});

test("a file without checkboxes lists its shallowest level with more than one heading", () => {
  assert.deepEqual(
    parseRoadmap("# Title\n\n## One\n\n### a\n\n## Two\n\n## Three\n"),
    {
      kind: "sections",
      sections: [
        { text: "One", level: 2 },
        { text: "Two", level: 2 },
        { text: "Three", level: 2 },
      ],
    },
  );
  assert.deepEqual(parseRoadmap("# A\n# B #\n"), {
    kind: "sections",
    sections: [
      { text: "A", level: 1 },
      { text: "B", level: 1 },
    ],
  });
  assert.deepEqual(parseRoadmap("# Only one\n\ntext\n#hashtag\n"), {
    kind: "empty",
  });
  assert.deepEqual(parseRoadmap(""), { kind: "empty" });
  assert.deepEqual(parseRoadmap("Just prose.\n- a list\n"), { kind: "empty" });
});

test("a heading's closing #s are not text, and no line makes the parser backtrack", () => {
  assert.deepEqual(parseRoadmap("# A #\n# C#\n# ###\n#\n## D ## \n"), {
    kind: "sections",
    sections: [
      { text: "A", level: 1 },
      { text: "C#", level: 1 },
    ],
  });
  // Long runs inside one line, ending in an ordinary character or in one
  // that "." does not match: linear, not quadratic. A quadratic pattern
  // takes about 30 seconds on one of these lines.
  const long = 100_000;
  for (const end of ["b", "#x", "\u{2028}", "\u{2029}", "\u{85}", "\u{b}"])
    for (const text of [
      "# a" + " ".repeat(long) + end,
      "# a" + " \t".repeat(long / 2) + end,
      "- [ ]" + " ".repeat(long) + end,
      "- [ ] a" + " ".repeat(long) + end,
      "`".repeat(long) + end,
      "```" + " ".repeat(long) + end,
      // A closing fence is looked for on every line inside a fence.
      "~~~\n" + "~".repeat(long) + end,
      "---\n" + "-".repeat(long) + end,
    ]) {
      const started = performance.now();
      parseRoadmap(text + "\n");
      assert.ok(
        performance.now() - started < 1000,
        JSON.stringify(text.slice(0, 8) + end),
      );
    }
  // A line separator inside a line is text, not a line break.
  assert.deepEqual(
    items(parseRoadmap("- [ ] one\u{2028}two\n- [x] three\u{2029}\n")).map(
      (item) => item.text,
    ),
    ["one\u{2028}two", "three"],
  );
});

test("now is the first unchecked item; checked items after it are out of order; several lists are one sequence", () => {
  const list = items(
    parseRoadmap(
      "# A\n- [x] a1\n- [ ] a2\n- [x] a3\n# B\n- [ ] b1\n- [x] b2\n",
    ),
  );
  assert.deepEqual(nowAndNext(list), { now: 1, next: 3 });
  assert.deepEqual(
    list.map((_, index) => outOfOrder(list, index)),
    [false, false, true, false, true],
  );
  const done = items(parseRoadmap("- [x] a\n- [x] b\n"));
  assert.deepEqual(nowAndNext(done), { now: -1, next: -1 });
  assert.deepEqual(nowAndNext(items(parseRoadmap("- [ ] only\n"))), {
    now: 0,
    next: -1,
  });
});

test("every bound: bytes, lines, items and item text", () => {
  // The base file is bounded by the service; the branch's text from the
  // changes reading is bounded here, in UTF-8 bytes.
  const sized = (bytes: number) => "- [ ] é\n" + "x".repeat(bytes - 10) + "\n";
  assert.equal(parseRoadmap(sized(ROADMAP_BOUNDS.bytes)).kind, "items");
  assert.deepEqual(parseRoadmap(sized(ROADMAP_BOUNDS.bytes + 1)), {
    kind: "over",
    bound: "bytes",
  });
  assert.deepEqual(parseRoadmap("😀".repeat(ROADMAP_BOUNDS.bytes / 4 + 1)), {
    kind: "over",
    bound: "bytes",
  });
  const lines = (count: number) => "x\n".repeat(count);
  assert.equal(parseRoadmap(lines(ROADMAP_BOUNDS.lines)).kind, "empty");
  assert.deepEqual(parseRoadmap(lines(ROADMAP_BOUNDS.lines + 1)), {
    kind: "over",
    bound: "lines",
  });
  const boxes = (count: number) => "- [ ] item\n".repeat(count);
  assert.equal(items(parseRoadmap(boxes(ROADMAP_BOUNDS.items))).length, 500);
  assert.deepEqual(parseRoadmap(boxes(ROADMAP_BOUNDS.items + 1)), {
    kind: "over",
    bound: "items",
  });
  const long = "é".repeat(ROADMAP_BOUNDS.itemText + 10);
  const [item] = items(parseRoadmap(`- [ ] ${long}\n`));
  assert.equal([...item!.text].length, ROADMAP_BOUNDS.itemText + 1);
  assert.ok(item!.text.endsWith("…"));
  // The full text still matches across versions.
  assert.equal(item!.key, long);
  // Line endings of every kind count as lines.
  assert.equal(items(parseRoadmap("- [ ] a\r\n- [ ] b\r- [ ] c")).length, 3);
});

test("hostile text stays literal: no markup, no navigation, no image, no hidden characters interpreted", () => {
  const hostile = [
    "- [ ] <script>alert(1)</script>",
    "- [ ] <img src=x onerror=alert(1)>",
    "- [ ] [click me](javascript:alert(1)) and ![tracker](https://example.invalid/p.png)",
    "- [ ] `code` **bold** _em_",
    "- [ ] bidi \u{202e}txt.exe\u{202c} and bell \u{7}",
  ].join("\n");
  const list = items(parseRoadmap(hostile));
  assert.equal(list[0]!.text, "<script>alert(1)</script>");
  assert.equal(list[1]!.text, "<img src=x onerror=alert(1)>");
  assert.deepEqual(inline(list[2]!.text), [{ text: "click me and tracker" }]);
  assert.deepEqual(inline(list[3]!.text), [
    { code: "code" },
    { text: " **bold** _em_" },
  ]);
  assert.equal(plain(list[3]!.text), "code **bold** _em_");
  // The glance line shows the text with hidden characters made visible.
  const view = roadmapView({
    archived: false,
    reading: read("- [ ] bidi \u{202e}txt.exe\u{202c} and bell \u{7}\n"),
    error: "",
    branch: null,
  });
  assert.equal(
    lineText(view.line.parts),
    "Now · bidi \\u202etxt.exe\\u202c and bell \\u0007",
  );
  // Characters that take no space are shown too; the joiners and variation
  // selectors that scripts and emoji need are kept.
  const hidden = roadmapView({
    archived: false,
    reading: read(
      "- [ ] a\u{200b}b\u{2060}c\u{feff}d\u{ad}e\u{2028}f\u{2029}g\u{180e}h ✔\u{fe0f} 👩\u{200d}💻\n",
    ),
    error: "",
    branch: null,
  });
  assert.equal(
    lineText(hidden.line.parts),
    "Now · a\\u200bb\\u2060c\\ufeffd\\u00ade\\u2028f\\u2029g\\u180eh ✔\u{fe0f} 👩\u{200d}💻",
  );
});

test("items are matched across versions by collapsed text, in order for duplicates", () => {
  const base = parseRoadmap(
    "# A\n- [ ] same\n- [ ] checked here\n- [x] unchecked here\n- [ ] dup\n- [ ] dup\n- [ ] old words\n- [ ] gone\n# B\n- [ ] stays   spaced\n",
  );
  const branch = parseRoadmap(
    "# A\n- [ ] same\n- [x] checked here\n- [ ] unchecked here\n- [x] dup\n- [ ] dup\n- [ ] new words\n# B\n- [ ] stays spaced\n- [ ] brand new\n",
  );
  assert.ok(base.kind === "items" && branch.kind === "items");
  const compared = compareRoadmap(
    base.items,
    base.headings,
    branch.items,
    branch.headings,
  );
  assert.deepEqual(
    compared.map(
      (entry) =>
        `${entry.status}:${entry.base?.text ?? ""}>${entry.branch?.text ?? ""}`,
    ),
    [
      "same:same>same",
      "checked:checked here>checked here",
      "unchecked:unchecked here>unchecked here",
      "checked:dup>dup",
      "same:dup>dup",
      "reworded:old words>new words",
      "removed:gone>",
      "same:stays   spaced>stays spaced",
      "added:>brand new",
    ],
  );
});

test("comparing the largest base and branch stays fast", () => {
  // 500 items on each side, none matching, under different long headings:
  // every base item is removed and every branch item added, in linear time.
  const file = (word: string) =>
    `# ${word.repeat(150)}\n` +
    Array.from(
      { length: ROADMAP_BOUNDS.items },
      (_, n) => `- [ ] ${word}${n}\n`,
    ).join("");
  const started = performance.now();
  const view = roadmapView({
    archived: false,
    reading: read(file("a ")),
    error: "",
    branch: { status: "modified", text: file("b "), at: 0 },
  });
  assert.ok(performance.now() - started < 200, "comparison time");
  assert.equal(view.items.length, 2 * ROADMAP_BOUNDS.items);
  // Pairing under one heading is still in order.
  const base = items(parseRoadmap("# H\n- [ ] a1\n- [ ] a2\n# I\n- [ ] a3\n"));
  const branch = items(
    parseRoadmap("# I\n- [ ] b3\n# H\n- [ ] b1\n- [ ] b2\n"),
  );
  assert.deepEqual(
    compareRoadmap(
      base,
      [
        { text: "H", level: 1 },
        { text: "I", level: 1 },
      ],
      branch,
      [
        { text: "I", level: 1 },
        { text: "H", level: 1 },
      ],
    ).map(
      (entry) => `${entry.status}:${entry.base?.text}>${entry.branch?.text}`,
    ),
    ["reworded:a3>b3", "reworded:a1>b1", "reworded:a2>b2"],
  );
});

test("a branch version over 256 KiB is not compared or shown", () => {
  const over = "- [x] one\n" + "x".repeat(ROADMAP_BOUNDS.bytes) + "\n";
  const compared = roadmapView({
    archived: false,
    reading: read("- [ ] one\n"),
    error: "",
    branch: { status: "modified", text: over, at: 0 },
  });
  assert.equal(compared.branchNote, "unreadable");
  assert.equal(compared.items[0]!.status, "same");
  const added = roadmapView({
    archived: false,
    reading: {
      ...read(""),
      file: { path: "ROADMAP.md", state: "absent" },
    },
    error: "",
    branch: { status: "added", text: over, at: 0 },
  });
  assert.equal(
    lineText(added.line.parts),
    "ROADMAP.md could not be read: over 256 KiB",
  );
  assert.equal(added.line.retry, true);
});

test("the branch version comes from the changes reading's whole-file hunk", () => {
  assert.equal(branchText("@@ -1,2 +1,2 @@\n-a\n-b\n+c\n+d\n"), "c\nd\n");
  assert.equal(
    branchText(
      "@@ -1 +1 @@\n-a\n\\ No newline at end of file\n+b\n\\ No newline at end of file\n",
    ),
    "b",
  );
  assert.equal(branchText("@@ -0,0 +1 @@\n+new\n"), "new\n");
  assert.equal(branchText("@@ -1 +0,0 @@\n-gone\n"), "");
  assert.equal(branchText("old mode 100644\nnew mode 100755\n"), null);
  assert.equal(branchText("@@ -1 +1 @@\n a\n"), null);
});

test("a change without a hunk keeps the file's text: a mode-only change is no change, an empty file is empty", () => {
  const change = (more: Partial<WorkspaceChange>): WorkspaceChange => ({
    path: "ROADMAP.md",
    previousPath: null,
    status: "modified",
    oldMode: "100644",
    newMode: "100644",
    binary: false,
    diff: "",
    ...more,
  });
  const header = "diff --git a/ROADMAP.md b/ROADMAP.md\n";
  // chmod +x: same bytes, so the base text stands and nothing is compared.
  assert.equal(
    branchSide(
      change({
        newMode: "100755",
        diff: header + "old mode 100644\nnew mode 100755\n",
      }),
      5,
    ),
    null,
  );
  // An empty file added on the branch has empty text, not unknown text.
  assert.deepEqual(
    branchSide(
      change({
        status: "added",
        oldMode: null,
        diff: header + "new file mode 100644\n",
      }),
      5,
    ),
    { status: "added", text: "", at: 5 },
  );
  // With a hunk the text comes from it, as before.
  assert.deepEqual(
    branchSide(
      change({
        diff:
          header +
          "--- a/ROADMAP.md\n+++ b/ROADMAP.md\n@@ -1 +1 @@\n-- [ ] a\n+- [x] a\n",
      }),
      5,
    ),
    { status: "modified", text: "- [x] a\n", at: 5 },
  );
  // An exact rename's text is the old path's, which the reading lacks.
  assert.deepEqual(
    branchSide(
      change({
        status: "renamed",
        previousPath: "plan.md",
        diff: header + "similarity index 100%\n",
      }),
      5,
    ),
    { status: "renamed", text: null, at: 5 },
  );
  for (const more of [
    { status: "deleted" as const },
    { binary: true, diff: "" },
  ])
    assert.equal(branchSide(change(more), 5)?.text, null);
});

/* ---------- The Roadmap table ---------- */

function read(
  text: string | null,
  overrides: Partial<RoadmapReading> = {},
): RoadmapReading {
  return {
    kind: "workspace-roadmap",
    workspaceId: "one",
    baseSha: BASE,
    choice: { path: "ROADMAP.md", chosenAt: 1 },
    suggestion: null,
    file:
      text === null
        ? { path: "ROADMAP.md", state: "absent" }
        : { path: "ROADMAP.md", state: "read", text },
    checked: false,
    ...overrides,
  };
}
const glance = (
  reading: RoadmapReading | undefined,
  branch: BranchSide | null = null,
  error = "",
  archived = false,
) => {
  const view = roadmapView({ archived, reading, error, branch });
  return {
    text: lineText(view.line.parts),
    spoken: spoken(view.line.parts, view.line.track),
    retry: !!view.line.retry,
    notches: view.line.track?.notches?.map(
      (notch) =>
        ({ done: "■", now: "○", open: "□" })[notch.state] +
        (notch.changed ? "_" : ""),
    ),
    tone: view.line.tone,
  };
};

test("every row of the Roadmap table", () => {
  assert.equal(glance(undefined).text, "Reading the roadmap…");
  assert.equal(
    glance(read(null, { choice: null, file: null, suggestion: "ROADMAP.md" }))
      .text,
    "Follow ROADMAP.md?",
  );
  assert.equal(
    glance(read(null, { choice: null, file: null })).text,
    "Choose a file to follow",
  );
  const open = glance(read("- [x] a\n- [ ] b\n- [ ] c\n"));
  assert.equal(open.text, "Now · b");
  assert.deepEqual(open.notches, ["■", "○", "□"]);
  assert.equal(open.spoken, "1 of 3 checked, Now, b");
  const all = glance(read("- [x] a\n".repeat(12)));
  assert.equal(all.text, "All 12 items checked");
  assert.equal(
    glance(read("# One\n## a\n## b\n## c\n## d\n## e\n## f\n## g\n")).text,
    "ROADMAP.md · 7 sections, no checkboxes",
  );
  assert.equal(
    glance(read("Just prose.\n")).text,
    "No checkboxes or headings in ROADMAP.md",
  );
  assert.equal(glance(read(null)).text, "ROADMAP.md is not in base 9f3c2e1");
  for (const [reason, words] of [
    ["too-large", "over 256 KiB"],
    ["not-utf8", "not UTF-8 text"],
    ["link", "a symbolic link"],
    ["submodule", "a submodule"],
    ["directory", "a folder"],
  ] as const) {
    const refused = glance(
      read(null, { file: { path: "ROADMAP.md", state: "refused", reason } }),
    );
    assert.equal(refused.text, `ROADMAP.md could not be read: ${words}`);
    assert.equal(refused.retry, true);
  }
  assert.equal(
    glance(read("x\n".repeat(2001))).text,
    "ROADMAP.md could not be read: more than 2,000 lines",
  );
  const failed = glance(undefined, null, "Request rejected (408): timed out");
  assert.deepEqual(
    [failed.text, failed.retry],
    ["Request rejected (408): timed out", true],
  );
  assert.equal(
    glance(read("- [ ] a\n"), null, "", true).text,
    "Archived · the roadmap is not read",
  );
  // Beyond 24 items the track gives way to "9 of 31".
  const many = glance(
    read("- [x] done\n".repeat(9) + "- [ ] open\n".repeat(22)),
  );
  assert.equal(many.notches, undefined);
  assert.equal(many.text, "9 of 31 · Now · open");
  // Roadmap lines are never green: nothing in the file is verified.
  for (const value of [open, all, many]) assert.equal(value.tone, "silver");
});

test("a box checked on this branch is marked, never counted, and a file only on this branch says so", () => {
  const base = "- [x] a\n- [ ] b\n- [ ] c\n";
  const branch: BranchSide = {
    status: "modified",
    text: "- [x] a\n- [x] b\n- [ ] c\n",
    at: 5,
  };
  const checked = glance(read(base), branch);
  // The base is the baseline: "now" stays b, which carries an underline.
  assert.equal(checked.text, "Now · b");
  assert.deepEqual(checked.notches, ["■", "○_", "□"]);
  const view = roadmapView({
    archived: false,
    reading: read(base),
    error: "",
    branch,
  });
  assert.deepEqual(
    view.items.map((entry) => entry.status),
    ["same", "checked", "same"],
  );
  // Absent at the base, added on this branch: parsed from the reading.
  const added = glance(read(null), {
    status: "added",
    text: "- [ ] first\n",
    at: 5,
  });
  assert.equal(added.text, "Added on this branch · Now · first");
  // Added but binary: nothing to parse.
  assert.equal(
    glance(read(null), { status: "added", text: null, at: 5 }).text,
    "ROADMAP.md is not in base 9f3c2e1",
  );
  // Deleted on this branch: the base still shows, with a note.
  const deleted = roadmapView({
    archived: false,
    reading: read(base),
    error: "",
    branch: { status: "deleted", text: null, at: 5 },
  });
  assert.equal(deleted.branchNote, "deleted");
  assert.equal(lineText(deleted.line.parts), "Now · b");
});

test("the work queue table supplies Now and Next ahead of an unrelated checklist", () => {
  const header = "| # | Item | Status | Depends on | Done when |";
  const divider = "| --- | --- | --- | --- | --- |";
  const rows = [
    header,
    divider,
    "| 10 | Completed item | Done (`abc1234`) | | |",
    "| 11 | Unscheduled | | | |",
    "| malformed row |",
    "| 14 | Review \\| <img src=x> | **Next** | 10 | Done |",
    "| 15 | Rename | Done later | 14 | |",
  ];
  const reading = [
    "# Plan",
    "## Other",
    ...rows,
    "## Work queue",
    "```",
    ...rows,
    "```",
    "<!--",
    ...rows,
    "-->",
    ...rows,
    "",
    "| 18 | Outside table | Done | | |",
    "## Release",
    "- [x] Sign off",
  ].join("\n");
  const parsed = items(parseRoadmap(reading));
  assert.deepEqual(
    parsed.map((item) => [item.text, item.checked]),
    [
      ["Completed item", true],
      ["Unscheduled", false],
      ["Review | <img src=x>", false],
      ["Rename", false],
    ],
  );
  assert.deepEqual(nowAndNext(parsed), { now: 1, next: 2 });
  const malformed = [
    "## Work queue",
    header,
    "| prose |",
    ...rows.slice(2),
    "- [ ] fallback",
  ].join("\n");
  assert.deepEqual(summary(parseRoadmap(malformed)), [" 1:fallback"]);
  const example = [
    "## Work queue",
    ...rows.map((line) => "    " + line),
    "- [ ] Actual task",
  ].join("\n");
  assert.deepEqual(summary(parseRoadmap(example)), [" 1:Actual task"]);
  const oversized = [
    "## Work queue",
    header,
    divider,
    ...Array(501).fill(rows[2]),
  ].join("\n");
  assert.deepEqual(parseRoadmap(oversized), { kind: "over", bound: "items" });
});
