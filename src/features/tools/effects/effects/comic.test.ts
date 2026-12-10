import { describe, expect, it } from "vitest";
import type { Rgb } from "../engine/colour";
import { oklabOfBytes } from "../engine/helpers/oklab";
import { comicInks } from "./comic";

// Comic's inks, picked on the CPU from the picture's coloured cells: the pop inks standing for the picture's hues or,
// in Image, its own hues made bold; grey and near-black take none (they print in black). The plates are drawn on the
// GPU; print.test.ts holds their results.

const COLS = 60, ROWS = 40, TONE = { contrast: 1, light: 0, invert: false };
const GREY: Rgb = [128, 128, 128], RED: Rgb = [210, 40, 40], BLUE: Rgb = [40, 70, 200];

/** Three upright bands: grey, red, blue. */
const bands = new Uint8Array(COLS * ROWS * 4);
for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) bands.set([...[GREY, RED, BLUE][Math.floor(x / 20)], 255], (y * COLS + x) * 4);
describe("Comic's inks", () => {
  it("are the nearest pop inks to the picture's colours, none for its grey", () => {
    const { inks, centres, inkOf } = comicInks(bands, TONE, true, 3);
    expect(inks).toHaveLength(2);
    const red = inks.findIndex((c) => c[0] === 0xff && c[1] === 0x2d), blue = inks.findIndex((c) => c[0] === 0x1f && c[1] === 0x6b);
    expect(red).toBeGreaterThanOrEqual(0);
    expect(blue).toBeGreaterThanOrEqual(0);
    // each colour found prints in the ink of its hue; none was found in the grey band
    const hueOf = ([, a, b]: readonly number[]) => Math.atan2(b, a), redHue = hueOf(oklabOfBytes(...RED)), blueHue = hueOf(oklabOfBytes(...BLUE));
    centres.forEach((lab, j) => expect(inkOf[j]).toBe(Math.abs(hueOf(lab) - redHue) < Math.abs(hueOf(lab) - blueHue) ? red : blue));
    for (const lab of centres) expect(Math.hypot(lab[1], lab[2])).toBeGreaterThan(0.032);
  });

  it("in Image, are the picture's own hues made bold", () => {
    const { inks } = comicInks(bands, TONE, false, 2);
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

  it("are none for a picture with no colour, which prints all in black", () => {
    const greys = Uint8Array.from(bands, (v, i) => (i % 4 === 3 ? 255 : 90 + (Math.floor(i / 4) % COLS)));
    const { inks, centres } = comicInks(greys, TONE, true, 3);
    expect(inks).toEqual([]);
    expect(centres).toEqual([]);
  });
});
