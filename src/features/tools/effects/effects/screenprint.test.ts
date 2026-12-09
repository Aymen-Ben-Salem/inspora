import { describe, expect, it } from "vitest";
import type { Rgb } from "../engine/colour";
import { labGap } from "../engine/helpers/quantise";
import { screenInks } from "./screenprint";

// Screen print's inks, picked on the CPU from a grid of the picture: a plain backdrop prints as one flat ground ink and
// the subject keeps all its inks; a busy picture is split by colour across the frame; a palette is printed as given;
// no stencil keeps a one-cell island.

const COLS = 80, ROWS = 60, TONE = { contrast: 1, light: 0, invert: false }, PAPER: Rgb = [242, 237, 227];
const NAVY: Rgb = [25, 35, 80], RED: Rgb = [200, 50, 50], PINK: Rgb = [240, 170, 170], CREAM: Rgb = [240, 234, 222], BLUE: Rgb = [40, 80, 190], DARK: Rgb = [30, 30, 35];

/** A grid of RGBA bytes with each cell's colour from `at(x, y)`. */
function picture(at: (x: number, y: number) => Rgb) {
  const grid = new Uint8Array(COLS * ROWS * 4);
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) grid.set([...at(x, y), 255], (y * COLS + x) * 4);
  return grid;
}

const fromMiddle = (x: number, y: number) => Math.hypot(x + 0.5 - COLS / 2, y + 0.5 - ROWS / 2);
/** A light blue backdrop shading down the frame, and a disc on it: a navy core, a red ring, a pink rim. */
const subject = picture((x, y) => {
  const r = fromMiddle(x, y), t = y / ROWS;
  return r < 5 ? NAVY : r < 10 ? RED : r < 15 ? PINK : [Math.round(150 + 30 * t), Math.round(180 + 25 * t), Math.round(220 + 10 * t)];
});
/** Four upright stripes across the whole frame. */
const STRIPES = [CREAM, RED, BLUE, DARK], stripes = picture((x) => STRIPES[Math.floor(x / 20)]);
/** The inks of the cells whose place passes a test. */
const labels = (lab: Uint8Array, where: (x: number, y: number) => boolean) => {
  const out = new Set<number>();
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) if (where(x, y)) out.add(lab[y * COLS + x]);
  return out;
};

describe("Screen print's inks", () => {
  it("print a plain backdrop as one flat ink and give the subject inks of its own", () => {
    const { lab, inks } = screenInks(subject, COLS, ROWS, TONE, PAPER, [], 3);
    const ground = labels(lab, (x, y) => fromMiddle(x, y) > 20);
    expect(ground.size).toBe(1);
    const g = [...ground][0];
    expect(labGap(inks[g], [165, 192, 225])).toBeLessThan(0.03); // the backdrop's mean colour
    const bands = [labels(lab, (x, y) => fromMiddle(x, y) < 3), labels(lab, (x, y) => Math.abs(fromMiddle(x, y) - 7.5) < 1), labels(lab, (x, y) => Math.abs(fromMiddle(x, y) - 12.5) < 1)];
    for (const band of bands) expect(band.size).toBe(1);
    const own = bands.map((band) => [...band][0]);
    expect(new Set([...own, g, 0]).size).toBe(5); // three subject inks, the ground ink and the paper, all different
    [NAVY, RED, PINK].forEach((c, i) => expect(labGap(inks[own[i]], c)).toBeLessThan(0.05));
  });

  it("split a busy picture by colour across the whole frame, near-paper colours left bare", () => {
    const { lab, inks } = screenInks(stripes, COLS, ROWS, TONE, PAPER, [], 3);
    const each = STRIPES.map((_, s) => labels(lab, (x) => x >= s * 20 + 3 && x < s * 20 + 17));
    for (const stripe of each) expect(stripe.size).toBe(1);
    const ids = each.map((s) => [...s][0]);
    expect(ids[0]).toBe(0);
    expect(new Set(ids).size).toBe(4);
    [RED, BLUE, DARK].forEach((c, i) => expect(labGap(inks[ids[i + 1]], c)).toBeLessThan(0.05));
  });

  it("print a palette as given, each cell in the nearest of its colours or the paper", () => {
    const { lab, inks } = screenInks(stripes, COLS, ROWS, TONE, PAPER, [RED, BLUE, [244, 238, 226]], 3);
    expect(inks).toEqual([PAPER, RED, BLUE]); // the colour that is all but the paper is dropped
    expect([0, 1, 2].map((s) => [...labels(lab, (x) => x >= s * 20 + 3 && x < s * 20 + 17)])).toEqual([[0], [1], [2]]);
  });

  it("leave no one-cell island in a stencil", () => {
    const speck = picture((x, y) => (x === 10 && y === 30 ? DARK : STRIPES[Math.floor(x / 20)]));
    const { lab } = screenInks(speck, COLS, ROWS, TONE, PAPER, [], 3);
    expect(lab[30 * COLS + 10]).toBe(0);
  });
});
