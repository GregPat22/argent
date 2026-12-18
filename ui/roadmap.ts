// The roadmap card's parser and comparison (spec 0020, "Parsing", "What now
// means", "On this branch"). The file is untrusted repository content: it is
// read as plain text, shown, never executed, never obeyed and never used to
// decide anything. Nothing here touches the DOM.
import type {
  RoadmapReading,
  RoadmapRefusal,
} from "../src/desktop/contracts.js";
import type { WorkspaceChange } from "../src/domain.js";
import type { Line, Notch, Part, Track } from "./cards.js";
import { plural } from "./model.js";

export const ROADMAP_BOUNDS = Object.freeze({
  /** The service's bound, applied again to the branch's text. */
  bytes: 256 << 10,
  lines: 2000,
  items: 500,
  itemText: 300,
  /** The progress track draws one notch per item up to this many. */
  notches: 24,
});

export interface RoadmapItem {
  /** As written, cut at 300 characters. */
  text: string;
  /** The text with white space collapsed: what matches across versions. */
  key: string;
  checked: boolean;
  /** Literal fields from a recognised work queue, never inferred dependencies. */
  queue?: {
    number: string;
    status: string;
    dependencies: string;
    criteria: string;
  };
  level: 1 | 2;
  /** The heading it falls under, as an index of `headings`, or -1. */
  heading: number;
}
export interface RoadmapHeading {
  text: string;
  level: number;
}
export type ParsedRoadmap =
  | { kind: "items"; items: RoadmapItem[]; headings: RoadmapHeading[] }
  | { kind: "sections"; sections: RoadmapHeading[] }
  | { kind: "empty" }
  | { kind: "over"; bound: "bytes" | "lines" | "items" };

const cut = (text: string): string => {
  const characters = Array.from(text);
  return characters.length > ROADMAP_BOUNDS.itemText
    ? characters.slice(0, ROADMAP_BOUNDS.itemText).join("") + "…"
    : text;
};
export const collapse = (text: string): string =>
  text.replace(/\s+/gu, " ").trim();

// The rest of a line is matched with [\s\S]*, never with ".": "." stops at
// U+2028 and U+2029, which are not line breaks here, and a pattern that
// cannot reach the end of a long line would backtrack over it.
const CHECKBOX =
  /^([ \t]*)(?:[-*+]|[0-9]{1,9}[.)]) {1,4}\[([ xX])\](?:[ \t]+([\s\S]*))?$/u;
// Only the opening is matched by an expression; the rest is trimmed by hand,
// so no line, however long, makes a pattern backtrack.
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]|$)/u;
const FENCE = /^ {0,3}(`{3,}|~{3,})([\s\S]*)$/u;

/** UTF-8 bytes of a text, counted without encoding it. */
function utf8Bytes(text: string): number {
  let bytes = 0;
  for (let index = 0; index < text.length; index++) {
    const unit = text.charCodeAt(index);
    if (unit < 0x80) bytes += 1;
    else if (unit < 0x800) bytes += 2;
    else if (
      unit >= 0xd800 &&
      unit < 0xdc00 &&
      index + 1 < text.length &&
      text.charCodeAt(index + 1) >= 0xdc00 &&
      text.charCodeAt(index + 1) < 0xe000
    ) {
      bytes += 4;
      index++;
    } else bytes += 3;
  }
  return bytes;
}

/** A heading's text without its optional closing run of #, in linear time. */
function headingText(rest: string): string {
  const text = rest.trim();
  let end = text.length;
  while (end > 0 && text[end - 1] === "#") end--;
  if (end === 0) return "";
  if (end < text.length && (text[end - 1] === " " || text[end - 1] === "\t"))
    return text.slice(0, end).trimEnd();
  return text;
}

/** Indentation width, with a tab as four columns. */
function indent(space: string): number {
  let width = 0;
  for (const character of space) width += character === "\t" ? 4 : 1;
  return width;
}

// A "Work queue" table has the repository's five columns. Keep escaped
// pipes inside their cell so prose cannot shift an item into the status column.
function queueCells(line: string): string[] | null {
  if (!/^ {0,3}\|/u.test(line)) return null;
  const row = line.trim();
  if (!row.endsWith("|")) return null;
  const cells: string[] = [];
  let cell = "";
  for (let i = 1; i < row.length; i++) {
    const char = row[i]!;
    if (char === "\\" && (row[i + 1] === "|" || row[i + 1] === "\\")) {
      cell += row[++i];
    } else if (char === "|") {
      cells.push(cell.trim());
      if (cells.length > 5) return null;
      cell = "";
    } else cell += char;
  }
  return cells.length === 5 && !cell ? cells : null;
}

/** Parses a roadmap file's text. Bounds are checked before anything is kept. */
export function parseRoadmap(text: string): ParsedRoadmap {
  if (utf8Bytes(text) > ROADMAP_BOUNDS.bytes)
    return { kind: "over", bound: "bytes" };
  const lines = text.split(/\r\n|\n|\r/u);
  if (lines.at(-1) === "") lines.pop();
  if (lines.length > ROADMAP_BOUNDS.lines)
    return { kind: "over", bound: "lines" };
  const items: RoadmapItem[] = [];
  const headings: RoadmapHeading[] = [];
  const queue: RoadmapItem[] = [];
  let table: "header" | "divider" | "rows" = "header";
  let start = 0;
  // A leading front-matter block between two --- lines is skipped.
  if (lines[0]?.trimEnd() === "---") {
    const end = lines.findIndex(
      (line, index) => index > 0 && /^(?:---|\.\.\.)[ \t]*$/u.test(line),
    );
    if (end > 0) start = end + 1;
  }
  let fence: { mark: string; length: number } | null = null;
  let comment = false;
  for (let index = start; index < lines.length; index++) {
    let line = lines[index]!;
    if (fence) {
      const close = FENCE.exec(line);
      if (
        close &&
        close[1]![0] === fence.mark &&
        close[1]!.length >= fence.length &&
        !close[2]!.trim()
      )
        fence = null;
      continue;
    }
    // HTML comments: the text outside them is kept.
    let visible = "";
    while (line) {
      if (comment) {
        const end = line.indexOf("-->");
        if (end < 0) {
          line = "";
          break;
        }
        comment = false;
        line = line.slice(end + 3);
      } else {
        const begin = line.indexOf("<!--");
        if (begin < 0) {
          visible += line;
          break;
        }
        visible += line.slice(0, begin);
        comment = true;
        line = line.slice(begin + 4);
      }
    }
    if (!visible.trim()) {
      table = "header";
      continue;
    }
    const opening = FENCE.exec(visible);
    if (opening && !(opening[1]![0] === "`" && opening[2]!.includes("`"))) {
      table = "header";
      fence = { mark: opening[1]![0]!, length: opening[1]!.length };
      continue;
    }
    const heading = HEADING.exec(visible);
    if (heading) {
      table = "header";
      headings.push({
        text: cut(collapse(headingText(visible.slice(heading[0].length)))),
        level: heading[1]!.length,
      });
      continue;
    }
    if (headings.at(-1)?.text.toLowerCase() === "work queue") {
      const cells = queueCells(visible);
      if (
        cells?.map((cell) => cell.toLowerCase()).join("|") ===
        "#|item|status|depends on|done when"
      ) {
        table = "divider";
        continue;
      }
      if (
        table === "divider" &&
        cells?.every((cell) => /^:?-{3,}:?$/u.test(cell))
      ) {
        table = "rows";
        continue;
      }
      if (table === "rows" && cells && /^\d+$/u.test(cells[0]!) && cells[1]) {
        if (queue.length === ROADMAP_BOUNDS.items)
          return { kind: "over", bound: "items" };
        const written = cells[1];
        const status = cells[2]!.replace(/^\*\*([^*]+)\*\*/u, "$1");
        queue.push({
          text: cut(written),
          key: collapse(written),
          queue: {
            number: cut(cells[0]!),
            status: cut(status),
            dependencies: cut(cells[3]!),
            criteria: cut(cells[4]!),
          },
          checked: /^done(?:$| \([^)]*\)$)/iu.test(status),
          level: 1,
          heading: headings.length - 1,
        });
        continue;
      }
      // A malformed pipe row cannot hide the remaining tasks in this table.
      if (table === "rows" && /^ {0,3}\|/u.test(visible)) continue;
      table = "header";
    }
    const item = CHECKBOX.exec(visible);
    if (!item) continue;
    const written = (item[3] ?? "").trim();
    if (!written) continue;
    if (items.length === ROADMAP_BOUNDS.items)
      return { kind: "over", bound: "items" };
    items.push({
      text: cut(written),
      key: collapse(written),
      checked: item[2] !== " ",
      level: indent(item[1]!) >= 2 ? 2 : 1,
      heading: headings.length - 1,
    });
  }
  if (queue.length) return { kind: "items", items: queue, headings };
  if (items.length) return { kind: "items", items, headings };
  // No checkbox items: the headings of the shallowest level with more than one.
  for (let level = 1; level <= 6; level++) {
    const sections = headings.filter(
      (heading) => heading.level === level && heading.text,
    );
    if (sections.length > 1) return { kind: "sections", sections };
  }
  return { kind: "empty" };
}

/** Now and next: the first unchecked item in document order, and the one after. */
export function nowAndNext(items: readonly RoadmapItem[]): {
  now: number;
  next: number;
} {
  const now = items.findIndex((item) => !item.checked);
  const next =
    now < 0
      ? -1
      : items.findIndex((item, index) => index > now && !item.checked);
  return { now, next };
}

/** A checked item after an unchecked one: Argent does not reorder the file. */
export function outOfOrder(
  items: readonly RoadmapItem[],
  index: number,
): boolean {
  const { now } = nowAndNext(items);
  return items[index]!.checked && now >= 0 && index > now;
}

export type BranchStatus =
  "same" | "checked" | "unchecked" | "added" | "reworded" | "removed";
export interface ComparedItem {
  /** The item at the base; null for one added on this branch. */
  base: RoadmapItem | null;
  /** The item on this branch; null for one removed on it. */
  branch: RoadmapItem | null;
  status: BranchStatus;
}

/**
 * Matches items between the base and the branch by their text after
 * collapsing white space, in order for duplicates. An unmatched base item and
 * an unmatched branch item under the same heading text, in order, are one
 * rewording; the others are removed or added. Base order is kept, with
 * branch-only items placed after the item they follow on the branch.
 */
export function compareRoadmap(
  base: readonly RoadmapItem[],
  baseHeadings: readonly RoadmapHeading[],
  branch: readonly RoadmapItem[],
  branchHeadings: readonly RoadmapHeading[],
): ComparedItem[] {
  const waiting = new Map<string, number[]>();
  branch.forEach((item, index) => {
    const list = waiting.get(item.key) ?? [];
    list.push(index);
    waiting.set(item.key, list);
  });
  const matchOf = new Map<number, number>();
  const matched = new Set<number>();
  base.forEach((item, index) => {
    const found = waiting.get(item.key)?.shift();
    if (found !== undefined) {
      matchOf.set(index, found);
      matched.add(found);
    }
  });
  // Each heading's text is collapsed once, and unmatched branch items wait
  // in order under it: pairing is linear, whatever the two files hold.
  const sections = (headings: readonly RoadmapHeading[]) =>
    headings.map((heading) => collapse(heading.text));
  const baseSections = sections(baseHeadings);
  const branchSections = sections(branchHeadings);
  const section = (names: readonly string[], item: RoadmapItem) =>
    item.heading < 0 ? "" : names[item.heading]!;
  const added = new Map<string, number[]>();
  branch.forEach((item, index) => {
    if (matched.has(index)) return;
    const key = section(branchSections, item);
    const list = added.get(key) ?? [];
    list.push(index);
    added.set(key, list);
  });
  const rewordOf = new Map<number, RoadmapItem>();
  const reworded = new Set<number>();
  base.forEach((item, index) => {
    if (matchOf.has(index)) return;
    const pair = added.get(section(baseSections, item))?.shift();
    if (pair !== undefined) {
      rewordOf.set(pair, item);
      reworded.add(index);
    }
  });
  const result: ComparedItem[] = [];
  const placed = new Set<number>();
  const placeAfter = (branchIndex: number) => {
    for (let next = branchIndex + 1; next < branch.length; next++) {
      if (matched.has(next) || placed.has(next)) break;
      placed.add(next);
      const was = rewordOf.get(next);
      result.push({
        base: was ?? null,
        branch: branch[next]!,
        status: was ? "reworded" : "added",
      });
    }
  };
  placeAfter(-1);
  base.forEach((item, index) => {
    const found = matchOf.get(index);
    if (found === undefined) {
      if (!reworded.has(index))
        result.push({ base: item, branch: null, status: "removed" });
      return;
    }
    const now = branch[found]!;
    result.push({
      base: item,
      branch: now,
      status:
        now.checked === item.checked
          ? "same"
          : now.checked
            ? "checked"
            : "unchecked",
    });
    placeAfter(found);
  });
  return result;
}

/** Inline text for display: code spans, link labels and image text. */
export type Segment = { text: string } | { code: string };
export function inline(text: string): Segment[] {
  const segments: Segment[] = [];
  const push = (value: string) => {
    if (!value) return;
    const last = segments.at(-1);
    if (last && "text" in last) last.text += value;
    else segments.push({ text: value });
  };
  let rest = text;
  while (rest) {
    const code = /^(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/u.exec(rest);
    if (code) {
      segments.push({ code: code[2]! });
      rest = rest.slice(code[0].length);
      continue;
    }
    // Links show their label and never navigate; images never load.
    const link = /^!?\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/u.exec(rest);
    if (link) {
      push(link[1]!);
      rest = rest.slice(link[0].length);
      continue;
    }
    const next = rest.slice(1).search(/[`[!]/u);
    const end = next < 0 ? rest.length : next + 1;
    push(rest.slice(0, end));
    rest = rest.slice(end);
  }
  return segments;
}

/** Inline text as plain words, for a glance line or an accessible name. */
export function plain(text: string): string {
  return inline(text)
    .map((segment) => ("code" in segment ? segment.code : segment.text))
    .join("");
}

/**
 * The branch version of a file from a changes reading's whole-file hunk:
 * its added lines. Null when the reading has no text for it.
 */
export function branchText(diff: string): string | null {
  const lines = diff.split("\n");
  if (lines.at(-1) === "") lines.pop();
  const hunk = lines.findIndex((line) => line.startsWith("@@ "));
  if (hunk < 0) return null;
  const added: string[] = [];
  let noNewline = false;
  let last = "";
  for (const line of lines.slice(hunk + 1)) {
    if (line.startsWith("+")) added.push(line.slice(1));
    else if (line.startsWith("\\")) noNewline ||= last === "+";
    else if (!line.startsWith("-")) return null;
    last = line[0]!;
  }
  if (!added.length) return "";
  return added.join("\n") + (noNewline ? "" : "\n");
}

/**
 * The roadmap file's side of one changes reading. The service writes a hunk
 * whenever the two versions' bytes differ, so a text change without one has
 * the same bytes on both sides: a mode-only change leaves the text as it is
 * at the base (null: nothing to compare), and a file added without a hunk is
 * empty. An exact rename's text is the old path's, which this reading does
 * not carry.
 */
export function branchSide(
  change: WorkspaceChange,
  at: number,
): BranchSide | null {
  const { status } = change;
  if (status === "deleted" || change.binary) return { status, text: null, at };
  if (!/^@@ /m.test(change.diff)) {
    if (status === "modified") return null;
    if (status === "added") return { status, text: "", at };
  }
  return { status, text: branchText(change.diff), at };
}

/* ---------- The card ---------- */

/** The roadmap file in the latest changes reading, if it is among its files. */
export interface BranchSide {
  status: "added" | "modified" | "deleted" | "renamed" | "typechanged";
  /** The file's new text, or null when the reading has none (binary). */
  text: string | null;
  /** When the changes reading arrived. */
  at: number;
}
export interface RoadmapInput {
  archived: boolean;
  /** Undefined until the first reading in this window. */
  reading: RoadmapReading | undefined;
  /** The reason the latest reading failed, while it is the newest. */
  error: string;
  branch: BranchSide | null;
}
export interface RoadmapView {
  line: Line;
  /** The chosen file, once there is one. */
  path: string | null;
  baseSha: string | null;
  /** Which version the items come from. */
  source: "base" | "branch" | null;
  parsed: ParsedRoadmap | null;
  /** Items in document order with what changed on this branch. */
  items: ComparedItem[];
  headings: RoadmapHeading[];
  /** What the changes reading says about the file as a whole. */
  branchNote: "deleted" | "unreadable" | null;
}

const REASONS: Record<RoadmapRefusal | "bytes" | "lines" | "items", string> = {
  "too-large": "over 256 KiB",
  "not-utf8": "not UTF-8 text",
  link: "a symbolic link",
  submodule: "a submodule",
  directory: "a folder",
  bytes: "over 256 KiB",
  lines: "more than 2,000 lines",
  items: "more than 500 items",
};

export function roadmapView(input: RoadmapInput): RoadmapView {
  const view: RoadmapView = {
    line: { parts: [], tone: "silver" },
    path: null,
    baseSha: input.reading?.baseSha ?? null,
    source: null,
    parsed: null,
    items: [],
    headings: [],
    branchNote: null,
  };
  const say = (...parts: Part[]): RoadmapView => ({
    ...view,
    line: { parts, tone: "silver" },
  });
  const refuse = (...parts: Part[]): RoadmapView => ({
    ...view,
    line: { parts, tone: "silver", retry: true },
  });
  if (input.archived) return say("Archived · the roadmap is not read");
  const reading = input.reading;
  if (input.error) return refuse(input.error);
  if (!reading) return say("Reading the roadmap…");
  if (!reading.choice || !reading.file)
    return reading.suggestion
      ? say("Follow ", { file: reading.suggestion }, "?")
      : say("Choose a file to follow");
  const file = reading.file;
  const path = file.path;
  view.path = path;
  if (file.state === "refused")
    return refuse({ file: path }, " could not be read: ", REASONS[file.reason]);
  const branch = input.branch;
  let text: string;
  if (file.state === "absent") {
    // A file absent at the base but added on this branch, by name or by a
    // rename, is parsed from the changes reading.
    if (
      (branch?.status !== "added" && branch?.status !== "renamed") ||
      branch.text === null
    )
      return say({ file: path }, " is not in base ", {
        commit: reading.baseSha,
      });
    view.source = "branch";
    text = branch.text;
  } else {
    view.source = "base";
    text = file.text;
  }
  const parsed = parseRoadmap(text);
  view.parsed = parsed;
  if (parsed.kind === "over")
    return refuse(
      { file: path },
      " could not be read: ",
      REASONS[parsed.bound],
    );
  if (parsed.kind === "empty")
    return say("No checkboxes or headings in ", { file: path });
  if (parsed.kind === "sections")
    return say(
      { file: path },
      ` · ${plural(parsed.sections.length, "section")}, no checkboxes`,
    );
  view.headings = parsed.headings;
  view.items = parsed.items.map((item) =>
    view.source === "branch"
      ? { base: null, branch: item, status: "added" as const }
      : { base: item, branch: item, status: "same" as const },
  );
  if (view.source === "base" && branch) {
    if (branch.status === "deleted") view.branchNote = "deleted";
    else if (branch.text === null) view.branchNote = "unreadable";
    else {
      const other = parseRoadmap(branch.text);
      if (other.kind === "items")
        view.items = compareRoadmap(
          parsed.items,
          parsed.headings,
          other.items,
          other.headings,
        );
      else if (other.kind === "over") view.branchNote = "unreadable";
      else
        view.items = parsed.items.map((item) => ({
          base: item,
          branch: null,
          status: "removed" as const,
        }));
    }
  }
  // The track and "now" follow the version shown: the base, or the branch
  // for a file that exists only there. A box checked on this branch is
  // marked, never counted as done.
  const shown = parsed.items;
  const changed = new Set(
    view.items
      .filter((entry) => entry.status !== "same" && entry.base)
      .map((entry) => entry.base),
  );
  const { now } = nowAndNext(shown);
  const done = shown.filter((item) => item.checked).length;
  const track: Track = {
    notches:
      shown.length > ROADMAP_BOUNDS.notches
        ? null
        : shown.map((item, index): Notch => ({
            state: item.checked ? "done" : index === now ? "now" : "open",
            changed: view.source === "base" && changed.has(item),
          })),
    done,
    total: shown.length,
  };
  const lead: Part[] = [
    ...(view.source === "branch" ? ["Added on this branch · "] : []),
    ...(track.notches ? [] : [`${done} of ${shown.length} · `]),
  ];
  return {
    ...view,
    line: {
      parts:
        now < 0
          ? [...lead, `All ${plural(shown.length, "item")} checked`]
          : [
              ...lead,
              shown[now]!.queue ? "First open · " : "Now · ",
              { written: plain(shown[now]!.text) },
            ],
      tone: "silver",
      track,
    },
  };
}
