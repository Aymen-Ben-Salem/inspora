import { describe, expect, it } from "vitest";
import { edgesOf } from "./xdog";

// The edges an ink drawing finds: a line round a dark disc on a light ground, nothing on the flat ground or inside.

const COLS = 120, ROWS = 80, TONE = { contrast: 1, light: 0, invert: false };
const at = (x: number, y: number) => Math.hypot(x + 0.5 - COLS / 2, y + 0.5 - ROWS / 2);
const grid = new Uint8Array(COLS * ROWS * 4);
for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) grid.set(at(x, y) < 20 ? [40, 40, 40, 255] : [220, 220, 220, 255], (y * COLS + x) * 4);

/** The most edge among the cells whose distance from the middle passes a test. */
function most(C: Float32Array, where: (r: number) => boolean) {
  let m = 0;
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) if (where(at(x, y))) m = Math.max(m, C[y * COLS + x]);
  return m;
}

describe("xdog", () => {
  it("draws a line round a dark shape and leaves flat light and shadow bare", () => {
    const { C } = edgesOf(grid, COLS, ROWS, TONE, 0.25, 0.55);
    expect(most(C, (r) => r > 30)).toBe(0);
    expect(most(C, (r) => r < 10)).toBe(0);
    expect(most(C, (r) => Math.abs(r - 20) < 2)).toBeGreaterThan(0.9);
  });

  it("lets fainter edges through as the sensitivity rises", () => {
    const sum = (C: Float32Array) => C.reduce((a, v) => a + v, 0);
    const low = sum(edgesOf(grid, COLS, ROWS, TONE, 0.45, 0.2).C), high = sum(edgesOf(grid, COLS, ROWS, TONE, 0.45, 0.9).C);
    expect(high).toBeGreaterThan(low);
  });
});
