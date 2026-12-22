import assert from "node:assert/strict";
import { test } from "node:test";
import {
  LAST_ATTEMPT,
  rerunUnstarted,
  type Job,
  type Run,
} from "../scripts/rerun-unstarted-jobs.js";

const passed = (name: string): Job => ({
  name,
  conclusion: "success",
  runner_name: "hosted 1",
  steps: [{}],
});
const unstarted: Job = {
  name: "desktop",
  conclusion: "cancelled",
  runner_name: "",
  steps: [],
};

/** Each entry is the jobs of one attempt; the last one repeats. */
async function watch(attempts: Job[][], change: Partial<Run> = {}) {
  let attempt = 1;
  let reruns = 0;
  let queued = false;
  const jobs = () => attempts[Math.min(attempt, attempts.length) - 1]!;
  const outcome = await rerunUnstarted(
    {
      run: async () => {
        // The first reading after a rerun is still in the queue.
        const status = queued ? "queued" : "completed";
        queued = false;
        return {
          status,
          conclusion:
            status === "queued"
              ? null
              : jobs().every((job) => job.conclusion === "success")
                ? "success"
                : "failure",
          run_attempt: attempt,
          event: "pull_request",
          head_sha: "current",
          ...change,
        };
      },
      jobs: async () => jobs(),
      openHeads: async () => ["other", "current"],
      rerunFailed: async () => {
        attempt++;
        reruns++;
        queued = true;
      },
    },
    () => {},
    async () => {},
  );
  return { outcome, reruns };
}

test("a job no machine took is rerun until it has run", async () => {
  assert.deepEqual(
    await watch([
      [passed("check"), unstarted],
      [passed("check"), unstarted],
      [passed("check"), passed("desktop")],
    ]),
    { outcome: "finished", reruns: 2 },
  );
});

test("a job that started is a result and is never rerun", async () => {
  const ran = { runner_name: "hosted 2", steps: [{}] };
  for (const job of [
    { ...unstarted, ...ran, conclusion: "failure" },
    { ...unstarted, ...ran, conclusion: "timed_out" },
    // Cancelled by a person or by its time limit, after it started.
    { ...unstarted, ...ran },
  ]) {
    const result = { outcome: "result", reruns: 0 };
    assert.deepEqual(await watch([[passed("check"), job]]), result);
    // Also when another job of the same run never started.
    assert.deepEqual(
      await watch([[{ ...job, name: "check" }, unstarted]]),
      result,
    );
  }
  // A failure found by a rerun ends the retries too.
  assert.deepEqual(
    await watch([
      [unstarted],
      [{ ...unstarted, ...ran, conclusion: "failure" }],
    ]),
    { outcome: "result", reruns: 1 },
  );
});

test("an older commit is not rerun over the current one; a push to main is", async () => {
  assert.deepEqual(await watch([[unstarted]], { head_sha: "replaced" }), {
    outcome: "superseded",
    reruns: 0,
  });
  assert.deepEqual(
    await watch([[unstarted], [passed("desktop")]], {
      event: "push",
      head_sha: "merged",
    }),
    { outcome: "finished", reruns: 1 },
  );
});

test("the retries end", async () => {
  assert.deepEqual(await watch([[unstarted]]), {
    outcome: "gave up",
    reruns: LAST_ATTEMPT - 1,
  });
});
