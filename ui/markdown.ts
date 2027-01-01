// Draws the Markdown subset Claude Code writes in its replies. Every piece of
// reply text reaches the page through `textContent`: the parser only chooses
// which of Argent's own elements hold it, so HTML in a reply stays literal
// text. Links and images never load or navigate; their address is shown.
import { h } from "./dom.js";

/** Longer paragraphs keep their text but skip inline formatting. */
const INLINE_LIMIT = 8_000;
/** Lists and quotes nest at most this deep; deeper marks stay in the last. */
const DEPTH_LIMIT = 4;
/** Short table rows get at most this many empty cells in one reply. */
const PADDED_CELLS = 5_000;
let padding = 0;

type Inline = HTMLElement | string;

/** Finds `marker` at or after `from` that can close a span opened before it. */
function closing(text: string, marker: string, from: number): number {
  let at = text.indexOf(marker, from);
  while (at !== -1 && (at === from || text[at - 1] === " "))
    at = text.indexOf(marker, at + 1);
  return at;
}

const word = (character: string | undefined) =>
  !!character && /[\p{L}\p{N}]/u.test(character);

/** Inline code, emphasis, strikethrough and links, as text-only elements. */
function inline(text: string): Inline[] {
  if (text.length > INLINE_LIMIT) return [text];
  const out: Inline[] = [];
  let plain = "";
  const flush = () => {
    if (plain) out.push(plain);
    plain = "";
  };
  let i = 0;
  while (i < text.length) {
    const rest = text.slice(i);
    const character = text[i]!;
    // A backslash keeps the next punctuation literal.
    if (character === "\\" && /^\\[\\`*_~[\]()#>!|-]/.test(rest)) {
      plain += text[i + 1];
      i += 2;
      continue;
    }
    if (character === "`") {
      const run = /^`+/.exec(rest)![0];
      const end = text.indexOf(run, i + run.length);
      if (end !== -1) {
        flush();
        // Soft line breaks in a code span are spaces, not empty fragments.
        let code = text.slice(i + run.length, end).replaceAll("\n", " ");
        if (code.trim() && /^ .* $/.test(code)) code = code.slice(1, -1);
        out.push(h("code", { class: "md-code", text: code }));
        i = end + run.length;
        continue;
      }
      plain += run;
      i += run.length;
      continue;
    }
    const pair = /^(\*\*|__|~~)/.exec(rest)?.[0];
    if (pair && text[i + 2] && text[i + 2] !== " ") {
      const end = closing(text, pair, i + 2);
      const underscore = pair === "__";
      if (
        end !== -1 &&
        (!underscore || (!word(text[i - 1]) && !word(text[end + 2])))
      ) {
        flush();
        out.push(
          h(
            pair === "~~" ? "s" : "strong",
            { class: pair === "~~" ? "md-strike" : "md-strong" },
            ...inline(text.slice(i + 2, end)),
          ),
        );
        i = end + 2;
        continue;
      }
    }
    if (
      (character === "*" || character === "_") &&
      text[i + 1] &&
      text[i + 1] !== " " &&
      text[i + 1] !== character
    ) {
      const end = closing(text, character, i + 1);
      const underscore = character === "_";
      if (
        end !== -1 &&
        text[end + 1] !== character &&
        (!underscore || (!word(text[i - 1]) && !word(text[end + 1])))
      ) {
        flush();
        out.push(
          h("em", { class: "md-em" }, ...inline(text.slice(i + 1, end))),
        );
        i = end + 1;
        continue;
      }
    }
    const link = /^(!?)\[([^\]\n]{0,1000})\]\(([^()\s]*)\)/.exec(rest);
    if (link) {
      flush();
      const [whole, image, label, address] = link;
      const shown = image
        ? [h("span", { class: "md-image", text: `Image: ${label || address}` })]
        : label && label !== address
          ? inline(label)
          : [];
      out.push(
        h(
          "span",
          { class: "md-link" },
          ...shown,
          shown.length && address ? " " : null,
          address ? h("span", { class: "md-address", text: address }) : null,
        ),
      );
      i += whole.length;
      continue;
    }
    plain += character;
    i++;
  }
  flush();
  return out;
}

const fence = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})\s*([^`\s]*)/;
const heading = /^ {0,3}(#{1,6})\s(.*)$/;
/** A heading's text without its closing marks, which follow a space. */
function headingText(text: string): string {
  const body = text.trim();
  let end = body.length;
  while (body[end - 1] === "#") end--;
  return end === 0 || /\s/.test(body[end - 1]!)
    ? body.slice(0, end).trimEnd()
    : body;
}
const rule = /^ {0,3}([-*_])(\s*\1){2,}\s*$/;
// `s`: a line separator inside the line must not make the gap backtrack.
const item = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/s;
const quote = /^ {0,3}>\s?(.*)$/;
const cells = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, "")
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replace(/\\\|/g, "|"));
// Tested on a trimmed line, so no two parts can claim the same spaces.
const tableRule = /^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?$/;

/** Consume the body before interpreting any of its lines as list markers. */
function codeBlock(
  lines: string[],
  from: number,
  open: RegExpExecArray,
  indent: number,
) {
  const marker = open[1]!;
  const close = new RegExp(
    `^ {0,${indent + 3}}${marker[0]}{${marker.length},}\\s*$`,
  );
  const body: string[] = [];
  let end = from + 1;
  while (end < lines.length) {
    const line = lines[end++]!;
    if (close.test(line)) break;
    const spaces = line.length - line.trimStart().length;
    body.push(line.slice(Math.min(spaces, indent)));
  }
  const element = h(
    "div",
    { class: "md-fence" },
    open[2] ? h("span", { class: "md-fence-label", text: open[2] }) : null,
    h("pre", { class: "md-pre", text: body.join("\n") }),
  );
  return { element, end };
}

/** Block structure: headings, fences, lists, quotes, tables, rules, paragraphs. */
function blocks(lines: string[], depth = 0): HTMLElement[] {
  const out: HTMLElement[] = [];
  let i = 0;
  const quotes = (line: string) => depth < DEPTH_LIMIT && quote.test(line);
  const starts = (line: string) =>
    fence.test(line) ||
    heading.test(line) ||
    rule.test(line) ||
    item.test(line) ||
    quotes(line);
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) {
      i++;
      continue;
    }
    const open = fence.exec(line);
    if (open) {
      const code = codeBlock(lines, i, open, 0);
      out.push(code.element);
      i = code.end;
      continue;
    }
    const title = heading.exec(line);
    if (title) {
      const level = Math.min(title[1]!.length, 3);
      out.push(
        h(
          level === 1 ? "h3" : level === 2 ? "h4" : "h5",
          { class: `md-heading md-h${level}` },
          ...inline(headingText(title[2]!)),
        ),
      );
      i++;
      continue;
    }
    if (rule.test(line)) {
      out.push(h("hr", { class: "md-rule" }));
      i++;
      continue;
    }
    if (quotes(line)) {
      const body: string[] = [];
      while (i < lines.length && quote.test(lines[i]!))
        body.push(quote.exec(lines[i++]!)![1]!);
      out.push(
        h("blockquote", { class: "md-quote" }, ...blocks(body, depth + 1)),
      );
      continue;
    }
    if (item.test(line)) {
      const group = list(lines, i, 0);
      out.push(group.element);
      i = group.end;
      continue;
    }
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      tableRule.test(lines[i + 1]!.trim()) &&
      lines[i + 1]!.includes("-")
    ) {
      const head = cells(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i]!.includes("|") && lines[i]!.trim())
        rows.push(cells(lines[i++]!));
      const missing = rows.reduce(
        (sum, row) => sum + Math.max(0, head.length - row.length),
        0,
      );
      const padded = missing <= padding;
      if (padded) padding -= missing;
      out.push(
        h(
          "div",
          { class: "md-table-wrap" },
          h(
            "table",
            { class: "md-table" },
            h(
              "thead",
              {},
              h("tr", {}, ...head.map((cell) => h("th", {}, ...inline(cell)))),
            ),
            h(
              "tbody",
              {},
              ...rows.map((row) =>
                h(
                  "tr",
                  {},
                  ...(padded
                    ? head.map((_, k) => row[k] ?? "")
                    : row.slice(0, head.length)
                  ).map((cell) => h("td", {}, ...inline(cell))),
                ),
              ),
            ),
          ),
        ),
      );
      continue;
    }
    const body: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !starts(lines[i]!))
      body.push(lines[i++]!.trim());
    if (!body.length) body.push(lines[i++]!.trim());
    out.push(h("p", { class: "md-p" }, ...inline(body.join("\n"))));
  }
  return out;
}

/** Read a level in order so text, code and nested lists stay in their step. */
function list(
  lines: string[],
  from: number,
  depth: number,
): { element: HTMLElement; end: number } {
  const first = item.exec(lines[from]!)!;
  const indent = first[1]!.length;
  const ordered = /\d/.test(first[2]!);
  const element = h(ordered ? "ol" : "ul", { class: "md-list" });
  if (ordered) {
    const start = parseInt(first[2]!, 10);
    if (start !== 1) element.setAttribute("start", String(start));
  }
  let i = from;
  while (i < lines.length) {
    const match = item.exec(lines[i]!);
    if (
      !match ||
      match[1]!.length !== indent ||
      /\d/.test(match[2]!) !== ordered
    )
      break;
    const li = h("li", {});
    element.append(li);
    const text: string[] = [];
    const flush = () => {
      if (text.length) li.append(...inline(text.join("\n")));
      text.length = 0;
    };
    const contentIndent = lines[i]!.length - match[3]!.length;
    const start = i;
    while (i < lines.length) {
      const line = i === start ? match[3]! : lines[i]!;
      if (!line.trim()) {
        i++;
        continue;
      }
      const spaces = line.length - line.trimStart().length;
      if (i !== start) {
        if (spaces <= indent) break;
        if (item.test(line) && depth + 1 < DEPTH_LIMIT) {
          flush();
          const nested = list(lines, i, depth + 1);
          li.append(nested.element);
          i = nested.end;
          continue;
        }
      }
      const open = fence.exec(line.trimStart());
      if (open) {
        flush();
        const code = codeBlock(
          lines,
          i,
          open,
          i === start ? contentIndent : spaces,
        );
        li.append(code.element);
        i = code.end;
      } else {
        text.push(line.trim());
        i++;
      }
    }
    flush();
  }
  return { element, end: i };
}

/** The reply as Markdown blocks built only from text nodes. */
export function markdown(text: string): HTMLElement[] {
  padding = PADDED_CELLS;
  return blocks(text.replace(/\r\n?/g, "\n").split("\n"));
}
