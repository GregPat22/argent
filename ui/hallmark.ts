// The assay mark, one drawing shared by the turn record and the Evidence
// card (spec 0020, "The hallmark"). The record leaves it unstruck as "Not
// verified"; the card strikes it when a passed check matches the latest
// reading, and it wears when the workspace moves on. The drawing is a
// double-struck shield in the same 80 × 52 frame as the record's punches.
import { svg } from "./dom.js";

/** The shield's parts, in paint order. */
export function assayGlyph(): SVGElement[] {
  return [
    svg("path", {
      class: "hm-outline",
      d: "M14 7h52v19c0 12.6-11.8 20.6-26 24.6C25.8 46.6 14 38.6 14 26z",
    }),
    svg("path", {
      class: "hm-inner",
      d: "M18.5 11h43v15c0 10-9.3 16.6-21.5 20.2C27.8 42.6 18.5 36 18.5 26z",
    }),
    svg(
      "text",
      {
        x: 40,
        y: 31.5,
        "text-anchor": "middle",
        "font-size": 17,
        class: "mark-letter hm-letters",
      },
      "Ag",
    ),
  ];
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
