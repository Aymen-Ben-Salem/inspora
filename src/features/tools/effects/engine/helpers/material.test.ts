import { describe, expect, it } from "vitest";
import { ghash } from "../random";
import { colourGround, liftOffGround, nudgeOffGround, ownColours, quantiseApart } from "./material";

// The Material effects' own colours and their plain ground: a dull picture is levelled without losing its hue, and a
// subject on a plain backdrop gets colours of its own, while a busy photo is left as it is.

const COLS = 60, ROWS = 40, PLAIN = { contrast: 1, light: 0, invert: false };

/** A grid of RGBA bytes: a ground, and a disc in the middle in its own colour. */
function scene(ground: (x: number, y: number) => readonly number[], disc: readonly number[], radius = 9): Uint8Array {
  const g = new Uint8Array(COLS * ROWS * 4);
  for (let y = 0; y < ROWS; y++)
    for (let x = 0; x < COLS; x++) {
      const c = Math.hypot(x + 0.5 - COLS / 2, y + 0.5 - ROWS / 2) < radius ? disc : ground(x, y);
      g.set([c[0], c[1], c[2], 255], (y * COLS + x) * 4);
    }
  return g;
}
const rgbOfCell = (P: ArrayLike<number>, x: number, y: number) => [0, 1, 2].map((c) => P[(y * COLS + x) * 3 + c]);
const asColours = (rgba: Uint8Array) => Float32Array.from({ length: COLS * ROWS * 3 }, (_, i) => rgba[Math.floor(i / 3) * 4 + (i % 3)]);

describe("ownColours", () => {
  it("levels a dull picture toward the full range, keeping each colour's hue", () => {
    const dull = scene(() => [120, 130, 140], [150, 120, 110]), P = ownColours(dull, COLS, ROWS, PLAIN);
    const ground = rgbOfCell(P, 3, 3), disc = rgbOfCell(P, 30, 20);
    expect(Math.abs(disc[0] - ground[0])).toBeGreaterThan(30); // stretched apart from 30 levels
    expect(ground[2]).toBeGreaterThan(ground[0]); // the ground stays blue-grey
    expect(disc[0]).toBeGreaterThan(disc[2]); // and the disc warm
  });

  it("applies Contrast, Light and Invert after levelling", () => {
    const g = scene(() => [200, 200, 200], [40, 40, 40]), plain = ownColours(g, COLS, ROWS, PLAIN), inverted = ownColours(g, COLS, ROWS, { ...PLAIN, invert: true });
    for (let i = 0; i < plain.length; i++) expect(inverted[i]).toBeCloseTo(255 - plain[i], 3);
    const lit = ownColours(g, COLS, ROWS, { ...PLAIN, light: 0.1 });
    expect(rgbOfCell(lit, 30, 20)[0]).toBeCloseTo(rgbOfCell(plain, 30, 20)[0] + 25.5, 3);
  });
});

describe("the plain ground", () => {
  const studio = scene((x, y) => [222 - x * 0.3, 220 - y * 0.2, 216], [210, 206, 202]), busy = scene((x, y) => [80 + 150 * ghash(x, y, 3), 90 + 140 * ghash(x, y, 5), 100], [210, 206, 202]);

  it("is a sweep modelled from the frame's edge, the subject far from it", () => {
    const { off, busy: b } = colourGround(asColours(studio), COLS, ROWS);
    expect(b).toBeLessThan(0.035);
    expect(off[20 * COLS + 30]).toBeGreaterThan(off[3 * COLS + 3]);
    expect(off[3 * COLS + 3]).toBeLessThan(0.01);
  });

  it("gives a pale subject on a pale sweep colours of its own", () => {
    const Q = quantiseApart(asColours(studio), COLS, ROWS, 6), at = (x: number, y: number) => Q.lab[y * COLS + x];
    expect(at(30, 20)).not.toBe(at(3, 3));
    expect(Q.cols.length).toBe(6);
  });

  it("leaves a busy photo as it is", () => {
    const P = asColours(busy);
    expect(colourGround(P, COLS, ROWS).busy).toBeGreaterThan(0.035);
    expect(liftOffGround(P.slice(), COLS, ROWS)).toEqual(P);
    expect(nudgeOffGround(P.slice(), COLS, ROWS)).toEqual(P);
  });

  it("lifts the subject off a plain ground, the ground untouched, and only nudges it for tiles", () => {
    const P = asColours(scene(() => [200, 200, 200], [150, 150, 150])), lifted = liftOffGround(P.slice(), COLS, ROWS), nudged = nudgeOffGround(P.slice(), COLS, ROWS);
    expect(rgbOfCell(lifted, 30, 20)[0]).toBeCloseTo(150 - 0.35 * 50, 0);
    expect(rgbOfCell(lifted, 3, 3)[0]).toBe(200);
    expect(rgbOfCell(nudged, 30, 20)[0]).toBe(150 - 16); // at most 16 levels darker
  });
});
