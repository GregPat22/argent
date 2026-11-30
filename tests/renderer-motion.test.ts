import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// Spec 0020, "Motion rules" and acceptance 10: everything that moves animates
// only transform and opacity, an idle window runs nothing, reduced motion is
// one still frame and a hidden window pauses every animation.

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const css = readFileSync(resolve(root, "ui/styles.css"), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);

/** Top-level and nested blocks as [prelude, body] pairs, in source order. */
function blocks(text: string): [string, string][] {
  const found: [string, string][] = [];
  let start = 0;
  let depth = 0;
  let open = 0;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === "{") {
      if (depth === 0) open = index;
      depth++;
    } else if (char === "}") {
      depth--;
      if (depth === 0) {
        found.push([
          text.slice(start, open).trim(),
          text.slice(open + 1, index),
        ]);
        start = index + 1;
      }
    } else if (char === ";" && depth === 0) start = index + 1;
  }
  return found;
}
const all = (text: string): [string, string][] =>
  blocks(text).flatMap(([prelude, body]) =>
    prelude.startsWith("@") && body.includes("{")
      ? [[prelude, body] as [string, string], ...all(body)]
      : [[prelude, body] as [string, string]],
  );
const declarations = (body: string) =>
  body
    .split(";")
    .map((line) => line.trim())
    .filter((line) => line.includes(":"))
    .map((line): [string, string] => {
      const colon = line.indexOf(":");
      return [line.slice(0, colon).trim(), line.slice(colon + 1).trim()];
    });

const rules = all(css);
const keyframes = new Map(
  rules
    .filter(([prelude]) => prelude.startsWith("@keyframes"))
    .map(([prelude, body]) => [prelude.split(/\s+/)[1]!, body]),
);

test("every keyframe animates only transform and opacity", () => {
  assert.ok(keyframes.size > 5);
  for (const [name, body] of keyframes) {
    const properties = new Set(
      blocks(body).flatMap(([, frame]) =>
        declarations(frame).map(([property]) => property),
      ),
    );
    for (const property of properties)
      assert.ok(
        property === "transform" || property === "opacity",
        `@keyframes ${name} animates ${property}`,
      );
  }
});

test("every animation names a keyframe that exists", () => {
  const used = rules.flatMap(([, body]) =>
    declarations(body)
      .filter(([property]) => property === "animation")
      .map(([, value]) => value.split(/\s+/)[0]!)
      .filter((name) => name !== "none"),
  );
  assert.ok(used.includes("light-pass") && used.includes("label-pass"));
  for (const name of used) assert.ok(keyframes.has(name), `missing ${name}`);
});

test("only working states loop: an idle window animates nothing", () => {
  const loops = rules
    .filter(([, body]) =>
      declarations(body).some(
        ([property, value]) =>
          property === "animation" && /\binfinite\b/.test(value),
      ),
    )
    .map(([selector]) => selector);
  assert.ok(loops.length > 0);
  for (const selector of loops)
    assert.match(
      selector,
      /is-working|pill-working|check-badge-running|row-glyph\.working|\[data-light\]|\[data-pulse="true"\]/,
      `${selector} loops outside a working state`,
    );
});

test("reduced motion leaves one still frame: the drawing, without light", () => {
  const reduced = blocks(css).find(([prelude]) =>
    /prefers-reduced-motion:\s*reduce/.test(prelude),
  );
  assert.ok(reduced);
  const inside = blocks(reduced[1]);
  const stopped = inside.find(([selector]) => selector.includes("*::after"));
  assert.ok(
    declarations(stopped![1]).some(
      ([property, value]) =>
        property === "animation" && value === "none !important",
    ),
  );
  const light = inside.find(
    ([selector]) =>
      selector.includes(".texture-light") && selector.includes(".status-light"),
  );
  assert.ok(light, "the background and label light are removed");
  assert.deepEqual(declarations(light[1]), [["display", "none !important"]]);
  assert.equal(
    inside.some(([selector]) => selector.includes(".texture-rest")),
    false,
    "the drawing itself stays",
  );
});

test("a hidden window pauses every animation", () => {
  const paused = rules.find(([selector]) =>
    selector.startsWith(":root[data-hidden] *"),
  );
  assert.ok(paused);
  assert.match(paused[0], /::before/);
  assert.match(paused[0], /::after/);
  assert.deepEqual(declarations(paused[1]), [
    ["animation-play-state", "paused !important"],
  ]);
});

test("islands are opaque and never animated", () => {
  const island = rules.find(
    ([selector]) =>
      selector.replace(/\s+/g, " ") ===
      ".sidebar, .main-header, .changes-dock, .card",
  );
  assert.ok(island);
  const properties = declarations(island[1]).map(([property]) => property);
  // The step 2 measurement chose an opaque fill over a background blur.
  assert.ok(properties.includes("background"));
  assert.equal(
    properties.some((property) =>
      /^(transition|animation|backdrop-filter)/.test(property),
    ),
    false,
  );
});
