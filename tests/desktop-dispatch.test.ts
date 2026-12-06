import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { stopService } from "../scripts/harness.js";
import type { Workspace } from "../src/domain.js";
import { createLocalWorkspace } from "../src/local-worktree.js";
import {
  localCheckFixture,
  approveFixtureCheck,
} from "./local-check-fixture.js";

async function until(description: string, ready: () => boolean) {
  const end = Date.now() + 15000;
  while (!ready()) {
    assert.ok(Date.now() < end, description);
    await delay(25);
  }
}

test("the desktop starts turns while two checks run, with two slots of each kind", async (t) => {
  const hold =
    'require("node:fs").writeFileSync("started", ""); setTimeout(() => {}, 60000)';
  const f = await localCheckFixture(t, hold);
  const checks = [(await f.enqueue()).run];
  for (let i = 1; i < 3; i++) {
    const space = await createLocalWorkspace(f.store, f.worktrees, f.repo);
    const { consent } = await approveFixtureCheck(
      f.store,
      f.worktrees,
      space.id,
      "setup-test",
      space.id,
    );
    checks.push(
      (
        await f.store.localChecks.enqueue(
          f.worktrees,
          space.id,
          "operator",
          consent.id,
          space.id,
        )
      ).run,
    );
  }
  const spaces: Workspace[] = [];
  for (let i = 0; i < 3; i++)
    spaces.push(await createLocalWorkspace(f.store, f.worktrees, f.repo));
  const cli = join(f.root, "fixture-cli");
  writeFileSync(
    cli,
    `#!${process.execPath}
if (process.argv.includes("--version")) console.log("2.1.259 (Claude Code)");
else { ${hold} }
`,
    { mode: 0o755 },
  );
  const service = spawn(
    process.execPath,
    [fileURLToPath(new URL("../src/desktop/service-main.js", import.meta.url))],
    {
      env: {
        ...process.env,
        PLATFORM_DATA_DIR: f.root,
        ARGENT_CLAUDE_PATH: cli,
      },
      stdio: "ignore",
    },
  );
  const queued = (id: string) => f.store.getRun(id).status === "queued";
  try {
    await until(
      "two approved check commands must start",
      () =>
        checks.filter((run) =>
          existsSync(join(f.verification, run.id, "started")),
        ).length === 2,
    );
    const turns = spaces.map((space) =>
      f.store.createRun(space.id, "Hold this turn", space.id),
    );
    await until(
      "two fixture CLI turns must start before either check finishes",
      () =>
        spaces.filter((space) =>
          existsSync(join(space.local!.worktreePath, "started")),
        ).length === 2,
    );
    for (const group of [checks, turns]) {
      assert.equal(group.filter((run) => queued(run.id)).length, 1);
      assert.equal(
        group.filter((run) => f.store.getRun(run.id).status === "running")
          .length,
        2,
      );
    }
  } finally {
    await stopService(service);
  }
});
