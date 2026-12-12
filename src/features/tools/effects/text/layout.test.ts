import { describe, expect, it } from "vitest";
import type { TextBlock } from "../design";
import { estimateBox, layoutText, type Measure, placeAt, POSITIONS, snapText, turnedHalf, turnedShare } from "./layout";
import { LOOK_DEFAULTS } from "./look";

// Text layout, measured with a stand-in for the canvas: every character is half the type's size wide, a space too,
// so widths can be worked out by hand.

const block = (patch: Partial<TextBlock> = {}): TextBlock => ({
  id: "t1",
  ...LOOK_DEFAULTS,
  text: "Hello",
  font: "inter",
  weight: 400,
  size: 0.1,
  spacing: 0,
  line: 1.2,
  align: "center",
  rotate: 0,
  opacity: 1,
  colour: "#ffffff",
  x: 0.5,
  y: 0.5,
  width: 0.5,
  placement: "over",
  ...patch,
});
const FRAME = { width: 1000, height: 500 };
/** Half the type size a character: at size 0.1 of 500 px, 25 px. */
const half: (px: number) => Measure = (px) => (text) => [...text].length * px * 0.5;

describe("layoutText", () => {
  it("lays a block set in capitals out in capitals, so its box fits what is drawn", () => {
    const measure: Measure = (text) => [...text].reduce((w, c) => w + (c === c.toUpperCase() ? 10 : 5), 0);
    const layout = layoutText(block({ text: "abc\nde", upper: true }), FRAME, measure);
    expect(layout.lines.map((l) => [l.text, l.width])).toEqual([["ABC", 30], ["DE", 20]]);
  });

  it("sets the type at its share of the frame's height and lays its lines out at the line height", () => {
    const layout = layoutText(block(), FRAME, half(50));
    expect(layout.fontPx).toBe(50);
    expect(layout.linePx).toBe(60);
    expect(layout.lines).toEqual([{ text: "Hello", width: 125, x: -62.5, y: 0 }]);
    expect(layout.width).toBe(500); // the block's width, 0.5 of the frame's
    expect(layout.height).toBe(60);
  });

  it("wraps words at the block's width and keeps a line the person broke", () => {
    // 500 px holds 20 characters at 25 px
    const layout = layoutText(block({ text: "one two three four five six\nseven" }), FRAME, half(50));
    expect(layout.lines.map((l) => l.text)).toEqual(["one two three four", "five six", "seven"]);
    expect(layout.height).toBe(180);
    expect(layout.lines.map((l) => l.y)).toEqual([-60, 0, 60]);
  });

  it("breaks a word longer than the block across lines, and text with no spaces at all", () => {
    const long = layoutText(block({ text: `a ${"x".repeat(45)} b` }), FRAME, half(50));
    expect(long.lines.map((l) => l.text)).toEqual(["a", "x".repeat(20), "x".repeat(20), "xxxxx b"]);
    const chinese = layoutText(block({ text: "汉".repeat(25) }), FRAME, half(50));
    expect(chinese.lines.map((l) => [...l.text].length)).toEqual([20, 5]);
    // a character pair that is one letter on screen stays whole
    const flags = layoutText(block({ text: "🇫🇷".repeat(30), width: 0.05 }), FRAME, (t) => [...new Intl.Segmenter().segment(t)].length * 25);
    expect(flags.lines.every((l) => l.text === "🇫🇷" || l.text === "🇫🇷🇫🇷")).toBe(true);
  });

  it("keeps empty lines, and gives an empty block one line's height", () => {
    expect(layoutText(block({ text: "a\n\nb" }), FRAME, half(50)).lines.map((l) => l.text)).toEqual(["a", "", "b"]);
    const empty = layoutText(block({ text: "" }), FRAME, half(50));
    expect(empty.lines).toEqual([{ text: "", width: 0, x: 0, y: 0 }]);
    expect(empty.height).toBe(60);
  });

  it("aligns each line to the box's left edge, its middle or its right edge", () => {
    const text = "a long line here\nshort";
    const at = (align: TextBlock["align"]) => layoutText(block({ text, align }), FRAME, half(50)).lines.map((l) => [l.x, l.x + l.width]);
    expect(at("left")).toEqual([[-250, 150], [-250, -125]]);
    expect(at("center")).toEqual([[-200, 200], [-62.5, 62.5]]);
    expect(at("right")).toEqual([[-150, 250], [125, 250]]);
  });

  it("asks the measure for whole lines only, so letter spacing and kerning count as the canvas draws them", () => {
    const asked: string[] = [];
    layoutText(block({ text: "ab cd" }), FRAME, (t) => (asked.push(t), t.length * 10));
    expect(asked).toContain("ab cd");
  });
});

describe("the turned box", () => {
  it("covers a turned block's corners", () => {
    expect(turnedHalf({ width: 200, height: 100 }, 0)).toEqual({ x: 100, y: 50 });
    const turned = turnedHalf({ width: 200, height: 100 }, 90);
    expect(turned.x).toBeCloseTo(50);
    expect(turned.y).toBeCloseTo(100);
    const diagonal = turnedHalf({ width: 100, height: 100 }, 45);
    expect(diagonal.x).toBeCloseTo(Math.SQRT2 * 50);
  });

  it("gives the turned half as shares of a frame of any shape", () => {
    expect(turnedShare({ width: 0.5, height: 0.2 }, 0, 2)).toEqual({ x: 0.25, y: 0.1 });
    const turned = turnedShare({ width: 0.5, height: 0.2 }, 90, 2); // a 1-height-wide box on a frame twice as wide as high
    expect(turned.x).toBeCloseTo(0.05);
    expect(turned.y).toBeCloseTo(0.5);
  });

  it("guesses a box a line a given line until the engine lays it out", () => {
    expect(estimateBox(block({ text: "a\nb", size: 0.1, line: 1.5, width: 0.4 }))).toEqual({ width: 0.4, height: expect.closeTo(0.3) as number });
  });
});

describe("snapText", () => {
  const frame = { width: 1000, height: 500 };
  const halfOf = { x: 0.1, y: 0.05 };

  it("holds the centre to the frame's middle and thirds within 6 pixels, with a guide where it holds", () => {
    expect(snapText({ x: 0.504, y: 0.3 }, halfOf, [], frame)).toEqual({ x: 0.5, y: 0.3, guides: { x: 0.5, y: null } });
    expect(snapText({ x: 0.3, y: 1 / 3 + 0.01 }, halfOf, [], frame)).toEqual({ x: 0.3, y: 1 / 3, guides: { x: null, y: 1 / 3 } });
    expect(snapText({ x: 0.52, y: 0.3 }, halfOf, [], frame).guides).toEqual({ x: null, y: null });
  });

  it("holds an edge to the 5% margin, the guide on the margin", () => {
    const snapped = snapText({ x: 0.153, y: 0.3 }, halfOf, [], frame);
    expect(snapped.x).toBeCloseTo(0.15);
    expect(snapped.guides.x).toBeCloseTo(0.05);
    const right = snapText({ x: 0.848, y: 0.9 }, halfOf, [], frame);
    expect(right.x).toBeCloseTo(0.85);
    expect(right.guides.x).toBeCloseTo(0.95);
    expect(right.y).toBeCloseTo(0.9);
    expect(right.guides.y).toBeCloseTo(0.95);
  });

  it("lines up with another block's middle and edges", () => {
    const other = { x: 0.7, y: 0.2, half: { x: 0.15, y: 0.05 } };
    const middle = snapText({ x: 0.703, y: 0.6 }, halfOf, [other], frame);
    expect(middle.x).toBeCloseTo(0.7);
    const left = snapText({ x: 0.652, y: 0.6 }, halfOf, [other], frame); // left edges: 0.55
    expect(left.x).toBeCloseTo(0.65);
    expect(left.guides.x).toBeCloseTo(0.55);
  });

  it("takes the nearest of several holds", () => {
    const other = { x: 0.505, y: 0.9, half: { x: 0.1, y: 0.05 } };
    expect(snapText({ x: 0.506, y: 0.6 }, halfOf, [other], frame).x).toBeCloseTo(0.505);
  });
});

describe("the position row", () => {
  it("puts the block's turned box inside the 5% margin, aligned to its side", () => {
    expect(POSITIONS).toHaveLength(9);
    const halfOf = { x: 0.3, y: 0.1 };
    expect(placeAt("top-left", halfOf)).toEqual({ x: 0.35, y: expect.closeTo(0.15) as number, align: "left" });
    expect(placeAt("centre", halfOf)).toEqual({ x: 0.5, y: 0.5, align: "center" });
    const bottomRight = placeAt("bottom-right", halfOf);
    expect(bottomRight.x).toBeCloseTo(0.65);
    expect(bottomRight.y).toBeCloseTo(0.85);
    expect(bottomRight.align).toBe("right");
  });

  it("keeps a block wider than the frame's middle on its centre", () => {
    expect(placeAt("left", { x: 0.6, y: 0.1 }).x).toBe(0.5);
  });
});
