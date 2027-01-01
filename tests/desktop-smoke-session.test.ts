import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { withSmokeSession } from "../src/desktop/smoke-session.js";

const monitor = (state: string) =>
  Object.assign(new EventEmitter(), { getSystemIdleState: () => state });

test("idle input and intentional window hiding do not invalidate smoke", async () => {
  const power = monitor("idle");
  let completed = false;
  await withSmokeSession(power, async () => {
    power.emit("hide");
    completed = true;
  });
  assert.equal(completed, true);
  assert.deepEqual(power.eventNames(), []);
  const failure = new Error("Tab reaches effort");
  await assert.rejects(
    withSmokeSession(power, async () => {
      throw failure;
    }),
    (error) => error === failure,
  );
});

test("a locked desktop cannot start a walkthrough", async () => {
  let started = false;
  await assert.rejects(
    withSmokeSession(monitor("locked"), async () => {
      started = true;
    }),
    /inconclusive.*screen locked/,
  );
  assert.equal(started, false);
});

for (const event of ["lock-screen", "suspend", "resume"]) {
  test(`${event} invalidates an otherwise passing walkthrough`, async () => {
    const power = monitor("active");
    await assert.rejects(
      withSmokeSession(power, async () => {
        await Promise.resolve();
        power.emit(event);
      }),
      /inconclusive.*Rerun/,
    );
    assert.deepEqual(power.eventNames(), []);
  });
}
