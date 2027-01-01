import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeDocument, type FakeElement } from "./renderer-loader.js";

// The Markdown module builds elements through the global document.
Object.assign(globalThis, { document: fakeDocument().document });
const { markdown } = await import("../ui/markdown.js");

const render = (text: string) => markdown(text) as unknown as FakeElement[];
function all(nodes: FakeElement[]): FakeElement[] {
  return nodes.flatMap((node) => [node, ...all(node.children)]);
}
/** The tree as tag names and literal text, for readable assertions. */
function shape(node: FakeElement): unknown {
  if (node.isText) return node.textContent;
  const children = node.children.map(shape);
  return node.textContent
    ? [node.tagName, node.textContent, ...children]
    : [node.tagName, ...children];
}

test("replies render headings, lists, code, quotes, tables and inline marks", () => {
  const nodes = render(
    [
      "## Summary",
      "",
      "Updated **two** files and *one* `test`; kept snake_case_name.",
      "",
      "- first",
      "  - nested",
      "- second",
      "",
      "3. three",
      "4. four",
      "",
      "```ts",
      "const a = 1;",
      "  indented();",
      "```",
      "",
      "> quoted",
      "",
      "---",
      "",
      "| File | Lines |",
      "| --- | ---: |",
      "| `a.ts` | 4 |",
    ].join("\n"),
  );
  assert.deepEqual(nodes.map(shape), [
    ["H4", "Summary"],
    [
      "P",
      "Updated ",
      ["STRONG", "two"],
      " files and ",
      ["EM", "one"],
      " ",
      ["CODE", "test"],
      "; kept snake_case_name.",
    ],
    ["UL", ["LI", "first", ["UL", ["LI", "nested"]]], ["LI", "second"]],
    ["OL", ["LI", "three"], ["LI", "four"]],
    ["DIV", ["SPAN", "ts"], ["PRE", "const a = 1;\n  indented();"]],
    ["BLOCKQUOTE", ["P", "quoted"]],
    ["HR"],
    [
      "DIV",
      [
        "TABLE",
        ["THEAD", ["TR", ["TH", "File"], ["TH", "Lines"]]],
        ["TBODY", ["TR", ["TD", ["CODE", "a.ts"]], ["TD", "4"]]],
      ],
    ],
  ]);
  assert.equal(nodes[3]!.getAttribute("start"), "3");
});

test("HTML, scripts and links in a reply stay literal text and never navigate", () => {
  const nodes = render(
    [
      '<img src=x onerror="alert(1)"> <script>alert(2)</script>',
      "",
      "[click](javascript:alert(3)) and ![logo](https://example.invalid/a.png)",
      "",
      "- <b>not bold</b>",
      "",
      "```html",
      "<iframe src=x></iframe>",
      "```",
    ].join("\n"),
  );
  const elements = all(nodes).filter((node) => !node.isText);
  for (const element of elements) {
    // No href, src, style or handler: only an ordered list's start number.
    assert.deepEqual(
      [...element.attributes.keys()].filter((name) => name !== "start"),
      [],
    );
    assert.equal(element.listeners.size, 0);
    assert.ok(
      ["P", "SPAN", "UL", "LI", "DIV", "PRE"].includes(element.tagName),
      element.tagName,
    );
  }
  const text = nodes.map((node) => node.text).join(" ");
  for (const literal of [
    '<img src=x onerror="alert(1)">',
    "<script>alert(2)</script>",
    "javascript:alert(3)",
    "Image: logo",
    "https://example.invalid/a.png",
    "<b>not bold</b>",
    "<iframe src=x></iframe>",
  ])
    assert.ok(text.includes(literal), literal);
});

test("unclosed marks stay literal and long replies render in bounded time", () => {
  assert.deepEqual(render("a * b ** c `d _e").map(shape), [
    ["P", "a * b ** c `d _e"],
  ]);
  const long = "`*_~[".repeat(10_000);
  const started = Date.now();
  const nodes = render(long);
  assert.ok(Date.now() - started < 1000);
  assert.equal(nodes[0]!.text.replace(/ /g, ""), long);
});

test("a fenced command stays inside its numbered step with quotes and spaces intact", () => {
  const command =
    'cd "/local/Application Support/Argent Preview/execution/worktrees/example"';
  const reply = [
    "2. Go to this worktree (keep the quotes):",
    "   ```",
    "   " + command,
    "   ```",
    "   Then run `npm start`.",
    "3. Open the window.",
  ];
  const nodes = render(reply.join("\r\n"));
  assert.equal(nodes[0]!.getAttribute("start"), "2");
  assert.deepEqual(nodes.map(shape), [
    [
      "OL",
      [
        "LI",
        "Go to this worktree (keep the quotes):",
        ["DIV", ["PRE", command]],
        "Then run ",
        ["CODE", "npm start"],
        ".",
      ],
      ["LI", "Open the window."],
    ],
  ]);
});

test("nested fences keep blank lines, indentation and list-like code literal", () => {
  const nodes = render(
    [
      "- Instructions",
      "  1. Read this:",
      "",
      "     ~~~text",
      "     - <script>",
      "",
      "       2. `literal` **body**",
      "     ~~~",
      "  2. Done",
      "- Next",
    ].join("\n"),
  );
  assert.deepEqual(nodes.map(shape), [
    [
      "UL",
      [
        "LI",
        "Instructions",
        [
          "OL",
          [
            "LI",
            "Read this:",
            [
              "DIV",
              ["SPAN", "text"],
              ["PRE", "- <script>\n\n  2. `literal` **body**"],
            ],
          ],
          ["LI", "Done"],
        ],
      ],
      ["LI", "Next"],
    ],
  ]);
});

test("line breaks around inline code leave no empty decorated lines", () => {
  assert.deepEqual(render('Try `\ncd "one  two"\n` now.').map(shape), [
    ["P", "Try ", ["CODE", 'cd "one  two"'], " now."],
  ]);
  assert.deepEqual(render("- ```one line```\n- next").map(shape), [
    ["UL", ["LI", ["CODE", "one line"]], ["LI", "next"]],
  ]);
});

test("headings keep a name that ends in a hash and drop only closing marks", () => {
  assert.deepEqual(render("## Move to C#\n# Plan ##\n### #").map(shape), [
    ["H4", "Move to C#"],
    ["H3", "Plan"],
    ["H5"],
  ]);
});

test("short rows are padded in an ordinary table", () => {
  const [table] = render("| a | b |\n| - | - |\n| 1 |");
  assert.deepEqual(shape(table!), [
    "DIV",
    [
      "TABLE",
      ["THEAD", ["TR", ["TH", "a"], ["TH", "b"]]],
      ["TBODY", ["TR", ["TD", "1"], ["TD"]]],
    ],
  ]);
});

test("the longest recorded reply cannot exhaust the window's stack, memory or time", () => {
  const size = 65_536;
  const fill = (text: string) => text.repeat(Math.ceil(size / text.length));
  const hostile = {
    "nested quotes": ">".repeat(size),
    "nested quotes with text": `${fill("> ")}end`,
    "a wide table of empty rows": `${"|a".repeat(200)}\n${"|-".repeat(200)}\n${fill("|\n")}`,
    "a heading with a gap": `# a${" ".repeat(size)}b`,
    "a heading broken by a line separator": `# ${" ".repeat(size)}\u2028b`,
    "a list item broken by a line separator": `- ${" ".repeat(size)}x\u2028b`,
    "a nested item broken by a line separator": `- a\n  - ${" ".repeat(size / 2)}${"x".repeat(size / 2)}\u2028b`,
    "many small tables of empty rows": fill(
      `${"|".repeat(101)}\n|-|\n${"|\n".repeat(49)}\n`,
    ),
    "a table divider with a gap": `a|\n${" ".repeat(size)}-b`,
    "paragraphs of open links": fill(`${"[".repeat(3_990)}\n\n`),
    "paragraphs of open emphasis": fill(`${"*a ".repeat(1_300)}\n\n`),
    "deepening lists": Array.from(
      { length: 360 },
      (_, depth) => `${" ".repeat(depth)}- a`,
    ).join("\n"),
    "an endless fence marker": "~".repeat(size),
  };
  for (const [name, text] of Object.entries(hostile)) {
    const started = Date.now();
    const nodes = all(render(text));
    assert.ok(Date.now() - started < 5_000, `${name}: time`);
    assert.ok(nodes.length <= 2 * size, `${name}: ${nodes.length} nodes`);
    // Marks may become elements; the letters must all survive.
    const letters = (value: string) => value.replace(/[^a-z]/g, "").length;
    const shown = nodes.reduce((sum, n) => sum + letters(n.textContent), 0);
    assert.equal(shown, letters(text), `${name}: text`);
  }
});
