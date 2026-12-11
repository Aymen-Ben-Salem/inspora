import { describe, expect, it } from "vitest";
import { type AsciiLayout, asciiText, cleanWord, edgeChars, FALLBACK_WORD, pick } from "./ascii";

describe("cleanWord", () => {
  it("keeps letters, digits and plain punctuation, in any script, at most 24", () => {
    expect(cleanWord("Ink & paper!").join("")).toBe("Ink&paper!");
    expect(cleanWord("مرحبا").join("")).toBe("مرحبا");
    expect(cleanWord("x".repeat(30))).toHaveLength(24);
  });

  it("falls back to its own word when nothing can be typed", () => {
    expect(cleanWord("  <> []  ").join("")).toBe(FALLBACK_WORD);
    expect(cleanWord("ㅤᅟ").join("")).toBe(FALLBACK_WORD); // invisible fillers count as nothing
  });
});

describe("pick", () => {
  const ramp = [
    { ch: " ", v: 0 },
    { ch: ".", v: 0.2 },
    { ch: "+", v: 0.55 },
    { ch: "@", v: 1 },
  ];

  it("takes the character whose ink is nearest", () => {
    expect(pick(ramp, 0)).toBe(" ");
    expect(pick(ramp, 0.12)).toBe(".");
    expect(pick(ramp, 0.4)).toBe("+");
    expect(pick(ramp, 0.9)).toBe("@");
  });
});

describe("edgeChars", () => {
  /** A tone at 4 × 4 samples a cell over cols × rows cells. */
  const tone = (cols: number, rows: number, at: (x: number, y: number) => number) => {
    const w = cols * 4, h = rows * 4, T = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) T[y * w + x] = at(x, y);
    return T;
  };

  /** A soft edge (the layout blurs the tone first): from 0 to `to` over six samples across the line between cells 2 and 3. */
  const ramp = (v: number, to = 1) => Math.min(1, Math.max(0, (v - 8.5) / 6)) * to;

  it("types a vertical edge as | and a level one as - or _, and nothing on flat ground", () => {
    const vertical = edgeChars(tone(6, 4, (x) => ramp(x)), 6, 4, 0.4);
    expect(vertical[1 * 6 + 2]).toBe("|");
    expect(vertical[1 * 6 + 0]).toBeNull();
    const level = edgeChars(tone(4, 6, (_, y) => ramp(y)), 4, 6, 0.4);
    expect(["-", "_"]).toContain(level[2 * 4 + 1]);
    expect(level[0]).toBeNull();
  });

  it("finds no edges in a gentle gradient, and more with more Edges", () => {
    const gentle = tone(6, 6, (x) => x / 24);
    expect(edgeChars(gentle, 6, 6, 0.4).every((c) => c === null)).toBe(true);
    const soft = tone(6, 4, (x) => ramp(x, 0.5));
    const few = edgeChars(soft, 6, 4, 0.1).filter(Boolean).length, many = edgeChars(soft, 6, 4, 1).filter(Boolean).length;
    expect(many).toBeGreaterThan(few);
  });
});

describe("asciiText", () => {
  it("writes a line a row, each character in its cell, trailing spaces trimmed", () => {
    const layout: AsciiLayout = {
      cols: 4,
      rows: 2,
      cw: 10,
      ch: 16,
      size: 15,
      paper: [255, 255, 255],
      marks: [
        { x: 5, y: 8, ch: "@", colour: [0, 0, 0], alpha: 1 },
        { x: 25, y: 8, ch: "+", colour: [0, 0, 0], alpha: 1 },
        { x: 15, y: 24, ch: ".", colour: [0, 0, 0], alpha: 1 },
      ],
    };
    expect(asciiText(layout)).toBe("@ +\n .\n");
  });
});
