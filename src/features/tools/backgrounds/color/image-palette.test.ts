import { describe, expect, it } from "vitest";
import { paletteFromPixels } from "./image-palette";
import { hexToOklab, hexToSrgb } from "./oklab";

/** RGBA pixels: `parts` colours in proportion, then `transparent` invisible pixels. */
function picture(parts: [hex: string, pixels: number][], transparent = 0): Uint8ClampedArray {
  const total = parts.reduce((n, [, count]) => n + count, 0) + transparent;
  const data = new Uint8ClampedArray(total * 4);
  let at = 0;
  for (const [hex, count] of parts) {
    const [r, g, b] = hexToSrgb(hex)!.map((v) => Math.round(v * 255));
    for (let i = 0; i < count; i++, at += 4) data.set([r, g, b, 255], at);
  }
  for (let i = 0; i < transparent; i++, at += 4) data.set([255, 0, 0, 0], at); // red, but invisible
  return data;
}
const close = (a: string, b: string) => {
  const [p, q] = [hexToOklab(a), hexToOklab(b)];
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 0.02;
};

describe("colours from an image", () => {
  it("finds a picture's colours, darkest first, ignoring transparent pixels", () => {
    const colours = paletteFromPixels(picture([["#1c3526", 4000], ["#ff3d8b", 2500], ["#a9d6ff", 2000], ["#fbfaf6", 1500]], 6000), 5)!;
    expect(colours).toHaveLength(4);
    ["#1c3526", "#ff3d8b", "#a9d6ff", "#fbfaf6"].forEach((hex) => expect(colours.some((c) => close(c, hex)), hex).toBe(true));
    const lightness = colours.map((c) => hexToOklab(c)[0]);
    expect(lightness).toEqual([...lightness].sort((a, b) => a - b));
  });

  it("gives at most the colours asked for, the ones covering most of the picture (colourful ones weigh more)", () => {
    const colours = paletteFromPixels(picture([["#111111", 3000], ["#e04a20", 2000], ["#2bb5ff", 1500], ["#fbfaf6", 1500], ["#6a6a6a", 200], ["#28e07a", 150]]), 4)!;
    expect(colours).toHaveLength(4);
    expect(colours.some((c) => close(c, "#6a6a6a"))).toBe(false); // the smallest grey goes first
  });

  it("merges near-identical colours, and makes a one-colour picture into three", () => {
    const flat = paletteFromPixels(picture([["#3188f7", 5000], ["#3289f7", 3000]]), 5)!;
    expect(flat).toHaveLength(3);
    expect(flat.some((c) => close(c, "#3188f7"))).toBe(true);
    const [dark, , light] = flat.map((c) => hexToOklab(c)[0]);
    expect(dark).toBeLessThan(light);
  });

  it("gives the same colours every time, and nothing for a picture with nothing visible", () => {
    const data = picture([["#0b0420", 3000], ["#5b1bd6", 2000], ["#ffb03a", 2000], ["#fff1d6", 1000]]);
    expect(paletteFromPixels(data)).toEqual(paletteFromPixels(data));
    expect(paletteFromPixels(picture([], 500))).toBeNull();
    expect(paletteFromPixels(new Uint8ClampedArray(0))).toBeNull();
  });
});
