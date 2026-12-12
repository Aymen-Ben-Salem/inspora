import type { TextAlign, TextBlock } from "../design";

// How a text block is laid out, as plain maths: the same on the page (its box and handles on the stage) and in the
// engine's worker (the letters drawn into the design), so the box always fits what is drawn. Sizes are in pixels of
// the frame the block is laid out on; the block itself keeps fractions of the frame, so every size matches.
//
// A block is a box as wide as its `width`, centred on (x, y) and turned about that centre. Its words wrap at the
// box's width; a line the person breaks stays broken; a word wider than the box, or text in a script that doesn't
// space its words, breaks between letters.

/**
 * How wide a run of text is set, in pixels, as the canvas draws it: its letters' advances with the letter spacing
 * between them, not after the last. The engine measures with its canvas, in the block's font; tests use a stand-in.
 */
export type Measure = (text: string) => number;

export type FrameSize = { readonly width: number; readonly height: number };

/** A line of a block: its text, its width, and where it starts (its left edge, x) and sits (its middle, y), from the box's centre. */
export type TextLine = { readonly text: string; readonly width: number; readonly x: number; readonly y: number };

export type TextLayout = {
  /** The type's size and the distance from one line to the next, in pixels. */
  readonly fontPx: number;
  readonly linePx: number;
  /** The box before it is turned: the block's width, and its lines' height. */
  readonly width: number;
  readonly height: number;
  readonly lines: readonly TextLine[];
};

const segmenter = typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;
/** The letters as a person sees them: a flag or an accented letter made of several characters stays one. */
const letters = (text: string): string[] => (segmenter ? Array.from(segmenter.segment(text), (s) => s.segment) : Array.from(text));

/** One paragraph's lines within `max` pixels. */
function wrap(paragraph: string, max: number, measure: Measure): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of paragraph.split(" ")) {
    if (line && measure(`${line} ${word}`) <= max) {
      line = `${line} ${word}`;
      continue;
    }
    if (line) lines.push(line);
    if (measure(word) <= max) {
      line = word;
      continue;
    }
    // a word wider than the box: as many letters a line as fit, at least one
    let part = "";
    for (const letter of letters(word)) {
      if (part && measure(part + letter) > max) {
        lines.push(part);
        part = "";
      }
      part += letter;
    }
    line = part;
  }
  lines.push(line);
  return lines;
}

/** A block laid out on a frame of `frame` pixels, measured with `measure` in the block's font. */
export function layoutText(block: TextBlock, frame: FrameSize, measure: Measure): TextLayout {
  const fontPx = block.size * frame.height;
  const linePx = fontPx * block.line;
  const width = block.width * frame.width;
  const words = block.upper ? block.text.toUpperCase() : block.text;
  const texts = words.split("\n").flatMap((paragraph) => wrap(paragraph, width, measure));
  const lines = texts.map((text, i): TextLine => {
    const w = text ? measure(text) : 0;
    const x = block.align === "left" ? -width / 2 : block.align === "right" ? width / 2 - w : -w / 2;
    // + 0: no -0
    return { text, width: w, x: x + 0, y: (i - (texts.length - 1) / 2) * linePx + 0 };
  });
  return { fontPx, linePx, width, height: lines.length * linePx, lines };
}

/** Half the box a block covers once turned by `rotate` degrees, along the frame's axes. */
export function turnedHalf(box: { width: number; height: number }, rotate: number): { x: number; y: number } {
  const a = (rotate * Math.PI) / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
  return { x: (box.width * c + box.height * s) / 2, y: (box.width * s + box.height * c) / 2 };
}

/**
 * A block's turned half as shares of the frame, from its box as shares of the frame (as the engine reports it) and
 * the frame's width over its height.
 */
export function turnedShare(box: { width: number; height: number }, rotate: number, aspect: number): { x: number; y: number } {
  const half = turnedHalf({ width: box.width * aspect, height: box.height }, rotate); // in frame heights
  return { x: half.x / aspect, y: half.y };
}

/** A block's box as shares of the frame before the engine has laid it out: its width, and a line per line it was given. */
export const estimateBox = (block: TextBlock) => ({ width: block.width, height: block.size * block.line * block.text.split("\n").length });

/** The space kept around the frame's edges, a share of each side: the margin a block's edge holds to. */
export const TEXT_MARGIN = 0.05;
/** How near, in pixels on screen, a block's centre or edge must come to a line to hold to it. */
const SNAP_PX = 6;

type Hold = { at: number; line: number };

/** The nearest hold within reach on one axis: `v` the centre, `half` the block's half, `size` the frame's pixels. */
function nearest(v: number, half: number, others: readonly { at: number; half: number }[], size: number): Hold | null {
  const holds: Hold[] = [
    { at: 0.5, line: 0.5 },
    { at: 1 / 3, line: 1 / 3 },
    { at: 2 / 3, line: 2 / 3 },
    { at: TEXT_MARGIN + half, line: TEXT_MARGIN },
    { at: 1 - TEXT_MARGIN - half, line: 1 - TEXT_MARGIN },
  ];
  for (const o of others) holds.push({ at: o.at, line: o.at }, { at: o.at - o.half + half, line: o.at - o.half }, { at: o.at + o.half - half, line: o.at + o.half });
  let best: Hold | null = null, bestPx = SNAP_PX;
  for (const hold of holds) {
    const px = Math.abs(v - hold.at) * size;
    if (px < bestPx) [best, bestPx] = [hold, px];
  }
  return best;
}

/**
 * A block being dragged to (x, y): its centre or an edge holds to the frame's middle, its thirds, the margin, or
 * another block's middle or edges, when it comes within a few pixels; the guides are the lines it holds to. All in
 * fractions of the frame; `half` is the block's turned half (turnedHalf over the frame's size).
 */
export function snapText(
  at: { x: number; y: number },
  half: { x: number; y: number },
  others: readonly { x: number; y: number; half: { x: number; y: number } }[],
  frame: FrameSize,
): { x: number; y: number; guides: { x: number | null; y: number | null } } {
  const hx = nearest(at.x, half.x, others.map((o) => ({ at: o.x, half: o.half.x })), frame.width);
  const hy = nearest(at.y, half.y, others.map((o) => ({ at: o.y, half: o.half.y })), frame.height);
  return { x: hx ? hx.at : at.x, y: hy ? hy.at : at.y, guides: { x: hx ? hx.line : null, y: hy ? hy.line : null } };
}

export type TextPosition = "top-left" | "top" | "top-right" | "left" | "centre" | "right" | "bottom-left" | "bottom" | "bottom-right";

/** The position row: the corners, the edges' middles and the centre, in reading order. */
export const POSITIONS: readonly { id: TextPosition; label: string }[] = [
  { id: "top-left", label: "Top left" },
  { id: "top", label: "Top" },
  { id: "top-right", label: "Top right" },
  { id: "left", label: "Left" },
  { id: "centre", label: "Centre" },
  { id: "right", label: "Right" },
  { id: "bottom-left", label: "Bottom left" },
  { id: "bottom", label: "Bottom" },
  { id: "bottom-right", label: "Bottom right" },
];

/**
 * Where a position puts a block: its turned box against the margin on that side (fractions of the frame; `half` is
 * its turned half), its lines aligned to that side. A block too big to keep off the middle stays on it.
 */
export function placeAt(position: TextPosition, half: { x: number; y: number }): { x: number; y: number; align: TextAlign } {
  const [row, column] = position === "centre" ? ["", ""] : position.includes("-") ? position.split("-") : ["top", "bottom"].includes(position) ? [position, ""] : ["", position];
  const side = (to: string, low: string, h: number) => (to === low ? Math.min(0.5, TEXT_MARGIN + h) : to ? Math.max(0.5, 1 - TEXT_MARGIN - h) : 0.5);
  return {
    x: side(column, "left", half.x),
    y: side(row, "top", half.y),
    align: column === "left" ? "left" : column === "right" ? "right" : "center",
  };
}
