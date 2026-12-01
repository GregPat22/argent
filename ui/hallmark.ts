// The assay mark, one drawing shared by the turn record and the Evidence
// card (spec 0020, "The hallmark"). The record leaves it unstruck as "Not
// verified"; the card strikes it when a passed check matches the latest
// reading, and it wears when the workspace moves on.
//
// Design session: three candidate drawings, each its own group in the same
// 80 × 52 frame as the record's punches. CSS shows one of them, chosen by
// `data-hallmark` on the root element; only the chosen one remains after
// the session.
import { svg } from "./dom.js";

export const HALLMARK_DESIGNS = ["shield", "cartouche", "die"] as const;
export type HallmarkDesign = (typeof HALLMARK_DESIGNS)[number];

function letters(y: number, size: number, extra = ""): SVGElement {
  return svg(
    "text",
    {
      x: 40,
      y,
      "text-anchor": "middle",
      "font-size": size,
      class: `mark-letter hm-letters${extra ? ` ${extra}` : ""}`,
    },
    "Ag",
  );
}

/** The parts of one candidate drawing, in paint order. */
function parts(design: HallmarkDesign): SVGElement[] {
  switch (design) {
    // The record's assay shield, refined: a double-struck outline.
    case "shield":
      return [
        svg("path", {
          class: "hm-outline",
          d: "M14 7h52v19c0 12.6-11.8 20.6-26 24.6C25.8 46.6 14 38.6 14 26z",
        }),
        svg("path", {
          class: "hm-inner",
          d: "M18.5 11h43v15c0 10-9.3 16.6-21.5 20.2C27.8 42.6 18.5 36 18.5 26z",
        }),
        letters(31.5, 17),
      ];
    // The clipped-corner punch of an assay office.
    case "cartouche":
      return [
        svg("path", {
          class: "hm-outline",
          d: "M14 8h52l8 8v20l-8 8H14l-8-8V16z",
        }),
        svg("path", {
          class: "hm-inner",
          d: "M16.5 11.5h47l5.5 5.5v18l-5.5 5.5h-47L11 35V17z",
        }),
        letters(32.2, 18),
      ];
    // An oval die whose field carries the background's engraved lines,
    // with the letters left clear of them.
    case "die": {
      const lines: SVGElement[] = [];
      for (let c = 18; c < 82; c += 3.6)
        lines.push(
          svg("path", {
            d: `M8 ${(c - 3).toFixed(1)}L72 ${(c - 27.3).toFixed(1)}`,
          }),
        );
      return [
        svg("ellipse", { class: "hm-outline", cx: 40, cy: 26, rx: 33, ry: 20 }),
        svg("ellipse", {
          class: "hm-inner",
          cx: 40,
          cy: 26,
          rx: 28.5,
          ry: 16.5,
        }),
        svg(
          "g",
          { class: "hm-field", "clip-path": "url(#hallmark-die-field)" },
          ...lines,
        ),
        letters(33, 19, "hm-knock"),
        letters(33, 19),
      ];
    }
  }
}

/** Every candidate, each in its own group; CSS shows the chosen one. */
export function assayGlyph(): SVGElement[] {
  return HALLMARK_DESIGNS.map((design) =>
    svg("g", { class: `hm-design hm-${design}` }, ...parts(design)),
  );
}

/** The mark as a standalone drawing, for the Evidence card and the chip. */
export function hallmarkArt(): SVGElement {
  return svg(
    "svg",
    {
      viewBox: "0 0 80 52",
      class: "hm-art",
      fill: "none",
      "aria-hidden": "true",
      focusable: "false",
    },
    ...assayGlyph(),
  );
}
