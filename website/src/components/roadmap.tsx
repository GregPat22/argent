"use client";

import { useEffect, useRef, useState } from "react";
import { ROADMAP_URL } from "@/lib/site";

/*
 * The one place on the page that says plainly what exists and what does not.
 * A rail runs through the milestones; when it scrolls in, polished silver
 * flows from the start to the "you are here" drop, and the road ahead stays
 * unpolished.
 */

type State = "done" | "now" | "next";

const MILESTONES: { title: string; body: string; state: State }[] = [
  {
    title: "Engine and desktop prototype",
    body: "Durable run history, reconnect and independent records of what changed, in a local macOS app you build from source. An interrupted agent run stays blocked until its process can be reconciled.",
    state: "done",
  },
  {
    title: "Local MVP",
    body: "Claude Code already runs in the app, each workspace in its own branch and worktree with a live session. The changes panel shows current files and a bounded diff. Argent runs approved checks for the exact commit. New check results include the number of changes the report flagged. You can publish a reviewed draft and archive a clean workspace while keeping its branch. A maintainer merged a pull request that Argent opened during the walkthrough.",
    state: "done",
  },
  {
    title: "Public downloads",
    body: "The first public download will be a signed and notarized build for Macs with Apple silicon, with Claude Code and a checksum. Before it come readable workspace names, an Archived group and deleting a workspace, and shipping from Argent: commit, pull request and a merge of the exact commit Argent checked. Today you can build the app from source.",
    state: "now",
  },
  {
    title: "Agents, links and rules",
    body: "Codex and its models are the first update after the release. The checked links experiment follows, then further project rules, and Cursor and OpenCode.",
    state: "next",
  },
  {
    title: "Remote workspaces",
    body: "Hand off a task, close your laptop, and come back to a tested draft pull request. First on a machine you own that stays on, later in an optional managed cloud.",
    state: "next",
  },
  {
    title: "iPhone companion",
    body: "Check progress, review the evidence and steer your agents from your phone.",
    state: "next",
  },
];

const TODAY = [
  "Durable history and reconnect; an uncertain step is never repeated automatically",
  "Claude Code in the desktop app, one branch and worktree per workspace (early, not a sandbox)",
  "On task submission, the desktop explains what to do when Claude Code is missing, outdated or signed out",
  "After a service restart on the same boot, check whether the recorded agent process group is gone before starting a new task",
  "Per-turn Claude model and effort requests, with CLI defaults available",
  "Diff-line comments become editable drafts. The open desktop can notify you when a workspace needs attention.",
  "Argent’s own record of what each run changed",
  "A changes panel with current files and a bounded diff against the base",
  "Approved checks in a fresh checkout of the exact commit",
  "A report of recognised changes to tests, check configuration, npm scripts and dependencies before consent",
  "GitHub draft pull requests containing the reviewed checks and judging-changes report",
  "Cards beside the conversation for changes, checks and the draft pull request, built from Argent’s own records",
  "A reason line for every workspace and a card listing the ones that need you, from the same records",
  "A one-line record of each turn, check and draft in the conversation, and the next step after the latest turn",
  "A roadmap card that shows a Markdown or text file you choose, as written at the workspace’s base commit, never checked by Argent",
  "Simulation-history export and read-only restore, from the command line",
];

const NOT_YET = [
  "Export of real Claude Code history and Git changes",
  "Readable workspace names, deleting a workspace, and merging from Argent",
  "Codex and its models, then checked links between workspaces and further project rules",
  "Work that continues with your laptop closed, and the iPhone companion",
  "Signed downloads: today you build from source",
];

export function Roadmap() {
  const rail = useRef<HTMLOListElement>(null);
  const [lit, setLit] = useState(false);

  useEffect(() => {
    const element = rail.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          setLit(true);
          observer.disconnect();
        }
      },
      { threshold: 0.4 },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <section
      id="roadmap"
      aria-labelledby="roadmap-title"
      className="mx-auto max-w-[1320px] scroll-mt-24 px-6 py-24 md:px-10 md:py-32"
    >
      <div className="grid gap-8 md:grid-cols-12 md:items-end">
        <h2
          id="roadmap-title"
          className="display text-[clamp(2.4rem,5vw,4.6rem)] md:col-span-7"
        >
          Early, and honest
          <br />
          about it.
        </h2>
        <p className="max-w-[34rem] text-sterling md:col-span-5">
          Each step ends with working evidence, not a date. After these come
          team handoff and dependent tasks.{" "}
          <a
            href={ROADMAP_URL}
            target="_blank"
            rel="noreferrer"
            className="text-polished underline underline-offset-4"
          >
            Read the full roadmap
          </a>
          .
        </p>
      </div>

      <div
        data-light
        className="silver-surface mt-12 rounded-3xl px-6 py-10 md:px-10"
      >
        <ol
          ref={rail}
          data-lit={lit}
          className="roadmap-rail grid gap-10 md:grid-cols-3 md:gap-8 xl:grid-cols-6 xl:gap-6"
        >
          {MILESTONES.map((milestone) => (
            <li
              key={milestone.title}
              className="roadmap-stop"
              data-state={milestone.state}
            >
              <span aria-hidden className="roadmap-node">
                {milestone.state === "now" && (
                  <span className="roadmap-here">You are here</span>
                )}
              </span>
              <p className="roadmap-label">
                {milestone.state === "done"
                  ? "Works today"
                  : milestone.state === "now"
                    ? "Planned · next milestone"
                    : "Planned"}
              </p>
              <h3 className="display mt-2 text-[1.35rem] leading-tight tracking-[-0.04em]">
                {milestone.title}
              </h3>
              <p className="mt-3 text-sm leading-relaxed text-sterling">
                {milestone.body}
              </p>
            </li>
          ))}
        </ol>
      </div>

      <p className="mt-6 max-w-[60rem] text-sm leading-relaxed text-sterling">
        Planned checked links warn when two workspaces change the same paths and
        run approved tests on a trial merge of their exact commits. The result
        becomes stale when either commit changes. A link grants no access and
        carries no messages between agents.
      </p>

      <div className="mt-6 grid gap-5 md:grid-cols-2">
        <div className="rounded-3xl border border-hairline p-7">
          <h3
            id="roadmap-today"
            className="flex items-center gap-2 text-base font-medium text-polished"
          >
            <span aria-hidden className="size-1.5 rounded-full bg-verified" />
            Works today
          </h3>
          <ul
            aria-labelledby="roadmap-today"
            className="mt-4 grid gap-2.5 text-[0.9375rem] text-sterling"
          >
            {TODAY.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
        <div className="rounded-3xl border border-hairline p-7">
          <h3 className="flex items-center gap-2 text-base font-medium text-polished">
            <span
              aria-hidden
              className="size-1.5 rounded-full bg-sterling-dim"
            />
            Not yet
          </h3>
          <ul className="mt-4 grid gap-2.5 text-[0.9375rem] text-sterling">
            {NOT_YET.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
