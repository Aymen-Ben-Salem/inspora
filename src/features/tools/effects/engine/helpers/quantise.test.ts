import { describe, expect, it } from "vitest";
import type { Rgb } from "../colour";
import { mulberry32 } from "../random";
import { labGap, quantise } from "./quantise";

const PAPER: Rgb = [242, 237, 227], NAVY: Rgb = [23, 48, 94], RED: Rgb = [214, 40, 40], BLUE: Rgb = [40, 70, 200], WHITE: Rgb = [255, 255, 255];

/** Cells of the given colours, each `count` times, a few bytes of noise on every channel. */
function cells(...groups: [Rgb, number][]) {
  const random = mulberry32(7), out: number[] = [];
  for (const [c, count] of groups) for (let i = 0; i < count; i++) for (const v of c) out.push(Math.min(255, Math.max(0, v + (random() - 0.5) * 8)));
  return Float32Array.from(out);
}

describe("quantise", () => {
  it("keeps the fixed colours first and gives the cells near them their index", () => {
    const q = quantise(cells([PAPER, 60], [NAVY, 40]), 2, [PAPER]);
    expect(q.cols[0]).toEqual(PAPER);
    expect(labGap(q.cols[1], NAVY)).toBeLessThan(0.02);
    expect([...q.lab.subarray(0, 60)].every((l) => l === 0)).toBe(true);
    expect([...q.lab.subarray(60)].every((l) => l === 1)).toBe(true);
  });

  it("gives every cell the nearest colour of a given palette, without a search", () => {
    const q = quantise(cells([[225, 80, 80], 5], [[80, 100, 225], 5], [[250, 250, 248], 5]), 6, [WHITE], [RED, BLUE]);
    expect(q.cols).toEqual([WHITE, RED, BLUE]);
    expect([...q.lab]).toEqual([1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 0, 0, 0, 0, 0]);
  });

  it("finds a small accent a colour of its own", () => {
    const q = quantise(cells([[128, 128, 128], 190], [[110, 110, 110], 190], [RED, 6]), 3);
    expect(Math.min(...q.cols.map((c) => labGap(c, RED)))).toBeLessThan(0.03);
    expect(new Set(q.lab.subarray(380)).size).toBe(1);
  });

  it("chooses the same colours for the same picture", () => {
    const px = cells([PAPER, 30], [NAVY, 30], [RED, 30], [BLUE, 30]);
    expect(quantise(px, 4)).toEqual(quantise(px, 4));
  });
});
