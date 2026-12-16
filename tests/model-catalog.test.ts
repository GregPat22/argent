import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  renameSync,
  writeFileSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readModelCatalog } from "../src/desktop/model-catalog.js";

test("the picker lists only recent visible model families with recognized single-agent effort", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "argent-models-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = join(root, ".claude", "cache", "model-catalog");
  mkdirSync(directory, { recursive: true });
  mkdirSync(join(root, ".codex"));
  const now = Date.now();
  const file = join(root, ".codex", "models_cache.json");
  const model = {
    visibility: "list",
    supported_reasoning_levels: [
      { effort: "high" },
      { effort: "ultra" },
      { effort: "low" },
    ],
    description: "private",
  };
  writeFileSync(
    file,
    JSON.stringify({
      fetched_at: new Date(now).toISOString(),
      models: [
        { ...model, slug: "gpt-6.2-sol" },
        { ...model, slug: "gpt-6.10-sol" },
        { ...model, slug: "gpt-6-sol" },
        { ...model, slug: "gpt-7-astra", visibility: "hide" },
        { ...model, slug: "<script>" },
      ],
    }),
  );
  const fixture = JSON.stringify({
    version: 2,
    fetchedAt: now,
    catalog: {
      surface: "cc",
      config: {
        models: [
          {
            id: "claude-opus-5-5",
            section: "main",
            name: "private",
            thinking: { effort_options: [{ id: "max" }, { id: "bad" }] },
          },
          { id: "claude-haiku-4", section: "overflow" },
          { id: "--model", section: "main" },
        ],
      },
    },
  });
  writeFileSync(join(directory, "example-cc.json"), fixture);
  const read = (time = now) => readModelCatalog(root, undefined, time);
  assert.deepEqual(await read(), {
    "claude-code": {
      models: [{ id: "claude-opus-5-5", label: "Opus 5.5", efforts: ["max"] }],
    },
    codex: {
      models: [
        { id: "gpt-6.10-sol", label: "GPT-6.10 Sol", efforts: ["low", "high"] },
      ],
    },
  });
  const empty = { "claude-code": { models: [] }, codex: { models: [] } };
  assert.deepEqual(await read(now + 86_400_000), empty);
  writeFileSync(join(directory, "other-cc.json"), fixture);
  const target = join(root, "valid-codex.json");
  renameSync(file, target);
  writeFileSync(file, "{");
  assert.deepEqual(await read(), empty);
  rmSync(join(directory, "other-cc.json"));
  rmSync(file);
  symlinkSync(target, file);
  assert.equal((await read()).codex.models.length, 0);
});
