// Reruns a hosted check whose job GitHub never started because it had no free
// machine. Run by .github/workflows/rerun-unstarted.yml with Node alone, so
// this file imports nothing that needs an install.
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";

export interface Run {
  status: string;
  conclusion: string | null;
  run_attempt: number;
  event: string;
  head_sha: string;
}
export interface Job {
  name: string;
  conclusion: string | null;
  runner_name: string | null;
  steps?: unknown[];
}
export interface Actions {
  run(): Promise<Run>;
  /** The jobs of the run's latest attempt. */
  jobs(): Promise<Job[]>;
  /** The head commits of the open pull requests. */
  openHeads(): Promise<string[]>;
  rerunFailed(): Promise<void>;
}

/** About five hours of GitHub's 15-minute waits, inside one six-hour job. */
export const LAST_ATTEMPT = 20;

/** No machine took the job, so nothing in it ran and it says nothing. */
export const neverStarted = (job: Job): boolean =>
  job.conclusion === "cancelled" &&
  !job.runner_name &&
  (job.steps ?? []).length === 0;

/**
 * Rerun until every job has run. A job that started and did not pass is a
 * result: it is never retried.
 */
export async function rerunUnstarted(
  actions: Actions,
  log: (message: string) => void = console.log,
  wait: (ms: number) => Promise<unknown> = delay,
): Promise<"finished" | "result" | "superseded" | "gave up"> {
  for (;;) {
    const run = await actions.run();
    if (run.status !== "completed") {
      await wait(30_000);
      continue;
    }
    if (run.conclusion === "success") {
      log(`Attempt ${run.run_attempt} passed.`);
      return "finished";
    }
    const unfinished = (await actions.jobs()).filter(
      ({ conclusion }) => conclusion !== "success" && conclusion !== "skipped",
    );
    const started = unfinished.filter((job) => !neverStarted(job));
    if (started.length || !unfinished.length) {
      log(
        `Not retried: ${started.map((job) => `${job.name} ${job.conclusion}`).join(", ") || "no unstarted job"}.`,
      );
      return "result";
    }
    // A rerun shares its pull request's concurrency group, so rerunning an
    // older commit would cancel the checks of the current one.
    if (
      run.event === "pull_request" &&
      !(await actions.openHeads()).includes(run.head_sha)
    ) {
      log("Not retried: this commit is no longer an open pull request's head.");
      return "superseded";
    }
    if (run.run_attempt >= LAST_ATTEMPT) {
      log(`No machine after ${run.run_attempt} attempts.`);
      return "gave up";
    }
    log(
      `Attempt ${run.run_attempt}: no machine for ${unfinished.map((job) => job.name).join(", ")}. Rerunning.`,
    );
    await actions.rerunFailed();
    // The run keeps its old status for a moment after the request.
    await wait(60_000);
  }
}

function github(repository: string, id: string, token: string): Actions {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository) || !/^\d+$/.test(id))
    throw new Error("Expected an owner/name repository and a numeric run ID");
  const request = async <T>(path: string, method = "GET"): Promise<T> => {
    for (let failures = 0; ;) {
      try {
        const response = await fetch(
          `https://api.github.com/repos/${repository}/${path}`,
          {
            method,
            headers: {
              Accept: "application/vnd.github+json",
              Authorization: `Bearer ${token}`,
              "X-GitHub-Api-Version": "2022-11-28",
            },
            signal: AbortSignal.timeout(30_000),
          },
        );
        if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
        // A rerun request's answer carries nothing this needs.
        return (method === "GET" ? await response.json() : undefined) as T;
      } catch (error) {
        // Reads may be repeated; a rerun request with an unknown outcome not.
        if (method !== "GET" || ++failures >= 5) throw error;
        await delay(10_000);
      }
    }
  };
  return {
    run: () => request<Run>(`actions/runs/${id}`),
    jobs: async () =>
      (
        await request<{ jobs: Job[] }>(
          `actions/runs/${id}/jobs?filter=latest&per_page=100`,
        )
      ).jobs,
    openHeads: async () =>
      (
        await request<{ head: { sha: string } }[]>(
          "pulls?state=open&per_page=100",
        )
      ).map(({ head }) => head.sha),
    rerunFailed: async () => {
      await request(`actions/runs/${id}/rerun-failed-jobs`, "POST");
    },
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { GITHUB_REPOSITORY, RUN_ID, GH_TOKEN } = process.env;
  const outcome = await rerunUnstarted(
    github(GITHUB_REPOSITORY ?? "", RUN_ID ?? "", GH_TOKEN ?? ""),
  );
  if (outcome === "gave up") process.exitCode = 1;
}
