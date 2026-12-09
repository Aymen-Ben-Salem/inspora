import { describe, expect, it } from "vitest";
import type { Rgb } from "../engine/colour";
import { oklabOfBytes } from "../engine/helpers/oklab";
import { comicPlates } from "./comic";

// Comic's inks and plates on the CPU: grey and near-black print in black, each colour in its nearest ink, the pop inks
// standing for the picture's hues or, in Image, its own hues made bold.

const COLS = 60, ROWS = 40, TONE = { contrast: 1, light: 0, invert: false };
const GREY: Rgb = [128, 128, 128], RED: Rgb = [210, 40, 40], BLUE: Rgb = [40, 70, 200];

/** Three upright bands: grey, red, blue. */
const bands = new Uint8Array(COLS * ROWS * 4);
for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) bands.set([...[GREY, RED, BLUE][Math.floor(x / 20)], 255], (y * COLS + x) * 4);
const cell = (x: number) => 20 * COLS + x; // a cell halfway down

describe("Comic's plates", () => {
  it("print grey in black and each colour in its nearest pop ink", () => {
    const { inks, black, plates } = comicPlates(bands, COLS, ROWS, bands, TONE, true, 3);
    expect(inks).toHaveLength(2);
    const red = inks.findIndex((c) => c[0] === 0xff && c[1] === 0x2d), blue = inks.findIndex((c) => c[0] === 0x1f && c[1] === 0x6b);
    expect(red).toBeGreaterThanOrEqual(0);
    expect(blue).toBeGreaterThanOrEqual(0);
    expect(black[cell(10)]).toBeCloseTo(1);
    expect(plates[red][cell(30)]).toBeCloseTo(1);
    expect(plates[blue][cell(50)]).toBeCloseTo(1);
    expect(black[cell(30)] + plates[blue][cell(30)]).toBeCloseTo(0);
  });

  it("in Image, print the picture's own hues made bold", () => {
    const { inks } = comicPlates(bands, COLS, ROWS, bands, TONE, false, 2);
    expect(inks).toHaveLength(2);
    for (const ink of inks) {
      const [L, a, b] = oklabOfBytes(...ink);
      expect(L).toBeGreaterThanOrEqual(0.49);
      expect(L).toBeLessThanOrEqual(0.83);
      expect(Math.hypot(a, b)).toBeGreaterThan(0.14);
    }
    const hue = (c: Rgb) => {
      const [, a, b] = oklabOfBytes(...c);
      return Math.atan2(b, a);
    };
    // each band's hue has an ink near it (the colours were made louder first, which turns a hue a little)
    for (const c of [RED, BLUE]) expect(Math.min(...inks.map((ink) => Math.abs(hue(ink) - hue(c))))).toBeLessThan(0.25);
  });

  it("print a picture with no colour all in black", () => {
    const greys = Uint8Array.from(bands, (v, i) => (i % 4 === 3 ? 255 : 90 + (Math.floor(i / 4) % COLS)));
    const { inks, black } = comicPlates(greys, COLS, ROWS, greys, TONE, true, 3);
    expect(inks).toEqual([]);
    expect(Math.min(...black)).toBeCloseTo(1);
  });
});
