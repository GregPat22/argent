import { agentName } from "./agent.js";
// The workspace conversation: every run is one turn, oldest first.
import type { RunEvent, RunView } from "../src/domain.js";
import { actions } from "./actions.js";
import {
  assign,
  byId,
  enable,
  h,
  icon,
  setClass,
  setText,
  show,
} from "./dom.js";
import { markdown } from "./markdown.js";
import {
  clock,
  duration,
  displayText,
  isWorking,
  limitLabel,
  plural,
  statusLabels,
  turnFrom,
  type Step,
  type Turn,
} from "./model.js";
import { recordCard } from "./record.js";
import {
  lineKey,
  lineText,
  shortCommit,
  type Line,
  type Part,
} from "./cards.js";
import { conversationRecords } from "./cockpit.js";
import { recordLine, runLine, toolCounts } from "./progress.js";
import { state, turnRecord } from "./state.js";

/** Turns shown before "Show earlier messages". */
export const VISIBLE_TURNS = 6;
const EVENT_PAGE_SIZE = 500;

interface Rendered {
  signature: string;
  element: HTMLElement;
  /** The status text, and while working its lit copy for the light band. */
  status: HTMLElement;
  light?: HTMLElement | undefined;
  eventControls: HTMLButtonElement[];
  /** A working turn's step list, extended in place as events arrive. */
  live?:
    | {
        list: HTMLElement;
        count: number;
        key: string;
        commentary?: Commentary;
        start: number;
        range: HTMLElement | undefined;
      }
    | undefined;
  /** The check and publication lines placed after this turn. */
  tail: HTMLElement;
  tailKey: string;
}
const rendered = new Map<string, Rendered>();
let renderedWorkspace = "";

/** Runs the conversation shows, oldest first. */
export function visibleRuns(): RunView[] {
  const newestFirst = state.showEarlier.has(state.selectedWorkspace)
    ? state.runs
    : state.runs.slice(0, VISIBLE_TURNS);
  return [...newestFirst].reverse();
}

interface Commentary {
  quote: HTMLElement;
  activity: HTMLElement;
  errors: HTMLElement;
}

// Only the CLI's typed requests describe activity. A request may be denied.
// Keep prose separate and attributed, even when it claims a check passed.
function updateCommentary(
  view: Commentary,
  events: readonly RunEvent[],
  said: string | undefined,
) {
  const counts = toolCounts(events);
  const last = events.findLast(
    (event) => event.type === "agent.log" && event.data.kind === "tool",
  );
  const latest = last?.data.request;
  const label =
    latest === "command"
      ? "Command requested"
      : latest === "edit"
        ? "Edit requested"
        : latest === "read"
          ? "Read requested"
          : latest === "web"
            ? "Web request"
            : last
              ? "Tool requested"
              : "Activity";
  const prefix = counts.atLeast ? "at least " : "";
  assign(
    view.activity,
    "textContent",
    counts.calls
      ? `${label} · ${prefix}${plural(counts.calls, "tool call")}`
      : label,
  );
  assign(
    view.errors,
    "textContent",
    counts.errors ? prefix + plural(counts.errors, "tool error") : "",
  );
  assign(view.quote, "hidden", !said);
  assign(
    view.quote,
    "textContent",
    said ? "“" + displayText(said.trim()) + "”" : "",
  );
}

/** Says that a reply is incomplete in Argent's own voice, outside its text. */
function cutNote(step: Step): HTMLElement | null {
  if (step.kind !== "say" || !step.cut) return null;
  const kept = (step.text.length - 1).toLocaleString("en-US");
  return h("p", {
    class: "says-cut",
    text: `This reply was longer. Argent recorded its first ${kept} characters. Ask the agent for the rest.`,
  });
}

function stepRow(step: Step): HTMLElement {
  // A note cannot expand, so it gets a quiet dot rather than a chevron.
  const marker =
    step.kind === "note"
      ? h("span", {
          class: "step-icon step-dot",
          attrs: { "aria-hidden": "true" },
        })
      : icon(
          step.kind === "say"
            ? "message-square"
            : step.error
              ? "triangle-alert"
              : "terminal",
          "step-icon",
        );
  const time = h("time", { text: clock(step.at) });
  time.dateTime = new Date(step.at).toISOString();
  return h(
    "li",
    {
      class: `step step-${step.kind}${step.kind === "tool" && step.error ? " step-error" : ""}`,
    },
    marker,
    h("span", { class: "step-text", text: step.text }),
    time,
    cutNote(step),
  );
}

/**
 * The turn's progress line (spec 0020, "Progress lines"): its state, its
 * time from start to end, and for a real completed run the tool requests
 * its CLI reported. A scripted demo keeps its plain state.
 */
function statusText(run: RunView): string {
  if (isWorking(run.status) && !state.connected)
    return `${statusLabels[run.status]} when last seen`;
  if (run.permissionRequest) return "Waiting for permission";
  const events = turnRecord(run.id).events;
  if (run.simulation) {
    if (isWorking(run.status))
      return `${statusLabels[run.status]} · ${duration(Date.now() - run.createdAt)}`;
    const lastAt = turnFrom(events).lastAt;
    const took =
      lastAt > run.createdAt ? ` in ${duration(lastAt - run.createdAt)}` : "";
    return `${statusLabels[run.status]}${run.status === "completed" ? took : ""}`;
  }
  return lineText(runLine(run, events, Date.now()).parts);
}

/** Text with each commit short, in the mono face, its full value titled. */
function partNodes(parts: readonly Part[]): (HTMLElement | string)[] {
  return parts.map((part) =>
    typeof part === "string"
      ? part
      : "commit" in part
        ? h("code", {
            class: "commit",
            text: shortCommit(part.commit),
            title: part.commit,
          })
        : "clock" in part
          ? part.clock
          : lineText([part]),
  );
}

/** A progress line: a tone dot and its text. */
function progressElement(line: Line): HTMLElement {
  return h(
    "p",
    { class: "progress-line", data: { tone: line.tone } },
    h("span", { class: "tone-dot", attrs: { "aria-hidden": "true" } }),
    h("span", { class: "progress-text" }, ...partNodes(line.parts)),
  );
}

function end(
  run: RunView,
  { reason, reported }: Pick<Turn, "reason" | "reported">,
): HTMLElement | null {
  const record = turnRecord(run.id);
  if (run.status === "completed") {
    if (record.artifact) {
      const card = recordCard(run, record.artifact, state.struck.has(run.id));
      const evidence = record.artifact.evidence;
      if (run.simulation || evidence.kind !== "worktree-record") return card;
      // The record line expands into Argent's hallmark record.
      const line = recordLine(evidence.headSha, evidence.changedFiles);
      return h(
        "details",
        { class: "record-disclosure" },
        h("summary", {}, progressElement(line)),
        card,
      );
    }
    return h("p", {
      class: "end",
      text: record.artifactError
        ? `The record could not be read: ${record.artifactError}`
        : "Reading Argent’s record…",
    });
  }
  if (run.status === "failed")
    return h(
      "div",
      { class: "end end-fault" },
      icon("circle-x"),
      h(
        "div",
        {},
        h("p", { text: `Failed. ${reason || "No record was made."}` }),
        ...(reported
          ? [
              h("p", {
                class: "end-reported-label",
                text: `${agentName(run.agent)} reported:`,
              }),
              h("p", { class: "end-reported", text: reported }),
            ]
          : []),
      ),
    );
  if (run.status === "cancelled")
    return h(
      "p",
      { class: "end" },
      icon("ban"),
      h("span", {
        text: "Cancelled before it finished. Nothing was recorded.",
      }),
    );
  if (run.status === "needs_attention")
    return h(
      "div",
      { class: "end end-attention", attrs: { role: "group" } },
      icon("triangle-alert"),
      h(
        "div",
        {},
        h("strong", { text: "This run stopped without a clear outcome." }),
        h("p", {
          text: run.simulation
            ? "Argent did not retry it, in case part of it already happened. Look over what it did, then mark it reviewed."
            : "After restarting the service, check whether the original agent process group still exists. If the group is gone, Argent marks this run failed and lets you send another task. Inspect any processes that left the group separately.",
        }),
        !run.simulation &&
          h("button", {
            class: "button",
            text: "Check agent process group",
            attrs: {
              type: "button",
              "data-action": "reconcile-agent",
              disabled: !state.connected,
            },
            on: { click: () => actions.reconcileAgent(run.id) },
          }),
        run.simulation &&
          h("button", {
            class: "button",
            text: "Review and abandon",
            attrs: { type: "button", "data-action": "resolve" },
            on: { click: () => actions.resolveRun(run.id) },
          }),
      ),
    );
  return null;
}

/** Everything a working turn shows apart from how many events it has. */
function liveKey(run: RunView): string {
  const record = turnRecord(run.id);
  return JSON.stringify([
    run.status,
    run.permissionMode,
    run.simulation,
    product(run)?.icon,
    requestedModel(run),
    state.connected,
    run.task,
    record.eventPageStart,
    !!record.artifact,
    record.artifactError,
    state.struck.has(run.id),
  ]);
}

function eventRange(start: number, total: number) {
  return `Events ${start + 1}–${Math.min(start + EVENT_PAGE_SIZE, total)} of ${total}`;
}

/** Update a working turn without replacing the open log or earlier rows. */
function extendLive(run: RunView, item: Rendered): boolean {
  const record = turnRecord(run.id);
  if (
    !item.live ||
    !isWorking(run.status) ||
    item.live.key !== liveKey(run) ||
    (!item.live.range && record.events.length > EVENT_PAGE_SIZE)
  )
    return false;
  const live = item.live;
  const events = record.events;
  const start =
    record.eventPageStart ?? Math.max(0, events.length - EVENT_PAGE_SIZE);
  if (live.range) {
    // Drop just the rows that slid off the page. A pinned earlier page
    // keeps all its nodes and selection while the total advances.
    if (start > live.start) {
      const dropped = turnFrom(events.slice(live.start, start)).steps.length;
      if (dropped >= live.count) return false;
      for (let i = 0; i < dropped; i++) live.list.firstElementChild?.remove();
      live.count -= dropped;
      live.start = start;
    }
    assign(live.range, "textContent", eventRange(start, events.length));
  }
  const { steps, says } = turnFrom(
    live.range ? events.slice(start, start + EVENT_PAGE_SIZE) : events,
  );
  if (live.commentary) {
    const comment = live.range
      ? events.findLast(
          (event) =>
            event.type === "agent.log" &&
            event.data.kind === "text" &&
            typeof event.data.message === "string" &&
            event.data.message,
        )?.data.message
      : says.at(-1);
    updateCommentary(
      live.commentary,
      events,
      typeof comment === "string" ? comment : undefined,
    );
  }
  if (steps.length < item.live.count) return false;
  if (steps.length > item.live.count) {
    if (item.live.count === 0) item.live.list.replaceChildren();
    for (const step of steps.slice(item.live.count)) {
      const row = stepRow(step);
      row.className += " step-enter";
      item.live.list.append(row);
    }
    item.live.count = steps.length;
  }
  item.signature = signature(run);
  // Removing the class never replays an entrance that already ran.
  setClass(item.element, "turn-enter", false);
  return true;
}

/**
 * A rebuilt turn keeps the disclosures a person opened (its steps, the raw
 * record). They are set before insertion, so they appear open without
 * replaying the opening transition.
 */
function keepDisclosures(from: HTMLElement, to: HTMLElement): void {
  const opened = new Set(
    Array.from(from.querySelectorAll?.("details[open]") ?? []).map(
      (details) => details.className,
    ),
  );
  if (!opened.size) return;
  for (const details of to.querySelectorAll?.<HTMLDetailsElement>("details") ??
    [])
    if (opened.has(details.className)) details.open = true;
}

function product(run: RunView) {
  return run.simulation
    ? undefined
    : state.catalog?.[run.agent ?? "claude-code"];
}
function requestedModel(run: RunView) {
  return (
    product(run)?.models.find((m) => m.id === run.model)?.label ?? run.model
  );
}

function turnElement(run: RunView): Rendered {
  const record = turnRecord(run.id);
  const eventControls: HTMLButtonElement[] = [];
  let liveList: Rendered["live"];
  const start =
    record.eventPageStart ??
    Math.max(0, record.events.length - EVENT_PAGE_SIZE);
  const summary = turnFrom(record.events);
  const turn =
    record.events.length <= EVENT_PAGE_SIZE
      ? summary
      : turnFrom(record.events.slice(start, start + EVENT_PAGE_SIZE));
  const agent = run.simulation ? "Scripted demo" : agentName(run.agent);
  const working = isWorking(run.status);
  const meta = h(
    "div",
    { class: "message-meta" },
    h("time", { text: clock(run.createdAt) }),
  );
  if (!run.simulation && (run.model || run.effort)) {
    const effort = run.effort === "xhigh" ? "extra high" : run.effort;
    const request = [requestedModel(run), effort && effort + " effort"]
      .filter(Boolean)
      .join(" · ");
    meta.append(
      h("span", {
        class: "message-request",
        text: "Requested " + request,
        title: run.model ?? "",
      }),
    );
  }
  if (!run.simulation && run.permissionMode === "full")
    meta.append(h("span", { class: "tag tag-attention", text: "Full access" }));
  meta.append(h("span", { text: `${limitLabel(run.maxRuntimeMs)} limit` }));
  const label = statusText(run);
  const status = h("span", { class: "status-text", text: label });
  // While working, a light band crosses a lit copy of the status, drawn from
  // its data attribute so the text exists once for assistive technology.
  const light = working
    ? h("span", {
        class: "status-light",
        data: { label },
        attrs: { "aria-hidden": "true" },
      })
    : undefined;
  const statusBox = h(
    "span",
    { class: `status status-${run.status}` },
    status,
    light,
  );
  const logo = product(run)?.icon;
  const reply = h(
    "div",
    { class: "reply" },
    h(
      "div",
      { class: "reply-head" },
      logo
        ? h("img", { attrs: { src: logo, alt: "", width: 22, height: 22 } })
        : h(
            "span",
            { class: `agent-mark${run.simulation ? " demo" : ""}` },
            icon(run.simulation ? "flask-conical" : "terminal"),
          ),
      h("span", { class: "agent-name", text: agent }),
      statusBox,
    ),
  );
  let pages: HTMLElement | undefined;
  let range: HTMLElement | undefined;
  if (record.events.length > EVENT_PAGE_SIZE) {
    const pageButton = (earlier: boolean) => {
      const button = h("button", {
        class: "button",
        text: earlier ? "Earlier events" : "Later events",
        attrs: { type: "button" },
        data: { action: earlier ? "earlier-events" : "later-events" },
        on: {
          click: () => {
            const start =
              record.eventPageStart ??
              Math.max(0, record.events.length - EVENT_PAGE_SIZE);
            if (earlier)
              record.eventPageStart = Math.max(0, start - EVENT_PAGE_SIZE);
            else {
              const next = start + EVENT_PAGE_SIZE;
              record.eventPageStart =
                next >= record.events.length - EVENT_PAGE_SIZE ? null : next;
            }
            actions.render();
            // Rebuilding this turn replaces the focused button. Keep keyboard
            // navigation on the same control, or its enabled neighbor at an end.
            const controls = rendered.get(run.id)?.eventControls;
            const preferred = controls?.[earlier ? 0 : 1];
            const focus = preferred?.disabled
              ? controls?.find((control) => !control.disabled)
              : preferred;
            focus?.focus();
          },
        },
      });
      button.disabled = earlier
        ? start === 0
        : start + EVENT_PAGE_SIZE >= record.events.length;
      eventControls.push(button);
      return button;
    };
    range = h("span", { text: eventRange(start, record.events.length) });
    pages = h(
      "nav",
      {
        class: "event-pages",
        attrs: { "aria-label": `Activity history for ${run.task}` },
      },
      pageButton(true),
      range,
      pageButton(false),
    );
  }
  if (working) {
    const live = h("ol", { class: "steps live" });
    liveList = {
      list: live,
      count: turn.steps.length,
      key: liveKey(run),
      start,
      range,
    };
    for (const step of turn.steps) live.append(stepRow(step));
    if (!turn.steps.length)
      live.append(
        h("li", {
          class: "step step-note waiting",
          text:
            run.status === "queued"
              ? "Waiting for the local worker…"
              : "Starting…",
        }),
      );
    if (run.simulation) {
      if (pages) reply.append(pages);
      reply.append(live);
    } else {
      const commentary = {
        quote: h("p", {
          class: "live-quote",
          attrs: { "aria-label": `Latest comment from ${agent}` },
        }),
        activity: h("span", { class: "live-activity" }),
        errors: h("span", { class: "live-errors" }),
      };
      liveList.commentary = commentary;
      updateCommentary(commentary, record.events, summary.says.at(-1));
      const log = h(
        "details",
        { class: "steps-disclosure" },
        h(
          "summary",
          {},
          icon("chevron-right", "disclosure-icon"),
          commentary.activity,
          commentary.errors,
        ),
        pages,
        live,
      );
      if (record.eventPageStart !== null) log.open = true;
      reply.append(commentary.quote, log);
    }
  } else {
    if (pages) reply.append(pages);
    // Keep consecutive reply blocks together. Earlier comments preceding
    // a tool call stay in chronological order with that call.
    const lastTool = turn.steps.findLastIndex((step) => step.kind === "tool");
    const split =
      !run.simulation &&
      turn.steps.slice(lastTool + 1).some((step) => step.kind === "say")
        ? lastTool + 1
        : 0;
    const replies = turn.steps
      .slice(split)
      .filter((step) => step.kind === "say");
    if (replies.length)
      reply.append(
        h(
          "div",
          { class: "says" },
          h("span", { class: "says-label", text: `${agent} says` }),
          ...replies.flatMap((said) => [
            h("div", { class: "says-text" }, ...markdown(said.text)),
            cutNote(said),
          ]),
        ),
      );
    const others = turn.steps.filter(
      (step, index) => step.kind !== "say" || index < split,
    );
    if (others.length) {
      const list = h("ol", { class: "steps" });
      for (const step of others) list.append(stepRow(step));
      reply.append(
        h(
          "details",
          { class: "steps-disclosure" },
          h(
            "summary",
            {},
            icon("chevron-right", "disclosure-icon"),
            h("span", { text: plural(others.length, "step") }),
          ),
          list,
        ),
      );
    }
    const ending = end(run, summary);
    if (ending) reply.append(ending);
  }
  const element = h(
    "article",
    {
      class: `turn${working && state.connected ? " is-working" : ""}`,
      data: { runId: run.id },
      attrs: { "aria-label": `Message: ${run.task}` },
    },
    h(
      "div",
      { class: "message" },
      h("p", { class: "message-text", text: run.task }),
      meta,
    ),
    reply,
  );
  const tail = h("div", { class: "turn-tail" });
  element.append(tail);
  return {
    signature: signature(run),
    element,
    status,
    light,
    eventControls,
    live: liveList,
    tail,
    tailKey: "",
  };
}

/** The elapsed time moves on; the text and its lit copy change together. */
function updateStatus(run: RunView, item: Rendered): void {
  const text = statusText(run);
  assign(item.status, "textContent", text);
  if (item.light && item.light.dataset.label !== text)
    item.light.dataset.label = text;
}

function signature(run: RunView): string {
  const record = turnRecord(run.id);
  return JSON.stringify([
    run.status,
    run.permissionMode,
    run.simulation,
    product(run)?.icon,
    requestedModel(run),
    state.connected,
    run.task,
    record.events.length,
    record.eventPageStart,
    !!record.artifact,
    record.artifactError,
    state.struck.has(run.id),
  ]);
}

/** Where each workspace's conversation was left, for this window only. */
const scrollMemory = new Map<string, { top: number; atBottom: boolean }>();
/** The opened workspace's messages have not been shown yet. */
let arriving = false;

/** Records the open conversation's position before another workspace opens. */
export function rememberScroll(): void {
  if (!renderedWorkspace) return;
  const scroller = byId("conversation");
  scrollMemory.set(renderedWorkspace, {
    top: scroller.scrollTop,
    atBottom:
      scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80,
  });
}

export function renderTranscript(): void {
  const list = byId("transcript");
  const scroller = byId("conversation");
  if (renderedWorkspace !== state.selectedWorkspace) {
    rendered.clear();
    list.replaceChildren();
    renderedWorkspace = state.selectedWorkspace;
    arriving = true;
  }
  // The first reading of an opened workspace fades in as a whole and returns
  // to where it was left; only turns that arrive later rise in one by one.
  const arrived = arriving && state.runsLoaded === state.selectedWorkspace;
  const runs = visibleRuns();
  const nearBottom =
    scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80;
  const wanted = new Set(runs.map((run) => run.id));
  for (const [id, item] of rendered)
    if (!wanted.has(id)) {
      item.element.remove();
      rendered.delete(id);
    }
  let previous: HTMLElement | null = null;
  let added = false;
  for (const run of runs) {
    let item = rendered.get(run.id);
    if (item && item.signature !== signature(run) && extendLive(run, item))
      updateStatus(run, item);
    else if (!item || item.signature !== signature(run)) {
      const fresh = turnElement(run);
      // The marks strike in once; later renders show them at rest.
      if (state.struck.delete(run.id)) fresh.signature = signature(run);
      if (item) {
        keepDisclosures(item.element, fresh.element);
        item.element.replaceWith(fresh.element);
      } else if (!arrived) {
        fresh.element.className += " turn-enter";
        added = true;
      }
      item = fresh;
      rendered.set(run.id, item);
    } else if (isWorking(run.status)) updateStatus(run, item);
    const expected: Element | null = previous
      ? previous.nextElementSibling
      : list.firstElementChild;
    if (expected !== item.element) {
      if (previous) previous.after(item.element);
      else list.prepend(item.element);
    }
    previous = item.element;
  }
  paintRecords(runs);
  const hidden = state.runs.length - runs.length;
  show("show-earlier", hidden > 0);
  setText("show-earlier", `Show ${plural(hidden, "earlier message")}`);
  show(
    "more-runs",
    state.showEarlier.has(state.selectedWorkspace) && !!state.runCursor,
  );
  enable("more-runs", state.connected && !state.mutationBusy);
  if (arrived) {
    arriving = false;
    const memory = scrollMemory.get(state.selectedWorkspace);
    scroller.scrollTop =
      memory && !memory.atBottom ? memory.top : scroller.scrollHeight;
    const column = byId("conversation-column");
    setClass(column, "conversation-arrive", false);
    void column.offsetWidth;
    setClass(column, "conversation-arrive", true);
  } else if (added || nearBottom) scroller.scrollTop = scroller.scrollHeight;
}

/**
 * The latest check and receipt follow the turn whose recorded head they
 * name, or the last turn. Each is
 * written only when it changes.
 */
function paintRecords(runs: readonly RunView[]): void {
  const records = conversationRecords();
  const target = (sha: string): string => {
    for (const run of [...runs].reverse()) {
      const evidence = turnRecord(run.id).artifact?.evidence;
      if (evidence?.kind === "worktree-record" && evidence.headSha === sha)
        return run.id;
    }
    return runs.at(-1)?.id ?? "";
  };
  const lines = new Map<string, Line[]>();
  for (const item of [records.check, records.publication])
    if (item) {
      const id = target(item.sha);
      lines.set(id, [...(lines.get(id) ?? []), item.line]);
    }
  for (const run of runs) {
    const item = rendered.get(run.id);
    if (!item) continue;
    const list = lines.get(run.id) ?? [];
    const key = list
      .map((line) => `${lineKey(line)}|${lineText(line.parts)}`)
      .join("\n");
    if (item.tailKey === key) continue;
    item.tailKey = key;
    item.tail.replaceChildren(...list.map((line) => progressElement(line)));
  }
}

export function resetTranscript(): void {
  renderedWorkspace = "";
}
