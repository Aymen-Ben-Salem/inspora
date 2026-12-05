import { describe, expect, it } from "vitest";
import { chromaOf, hexToOklab, hexToSrgb, hueOf, isHex, oklabToHex, oklchToHex } from "./oklab";

const close = (actual: readonly number[], expected: readonly number[], digits = 4) =>
  actual.forEach((value, i) => expect(value).toBeCloseTo(expected[i], digits));

describe("OKLab", () => {
  it("matches the reference values for white, black and the sRGB primaries", () => {
    close(hexToOklab("#ffffff"), [1, 0, 0], 3);
    close(hexToOklab("#000000"), [0, 0, 0]);
    // from Björn Ottosson's OKLab post
    close(hexToOklab("#ff0000"), [0.62796, 0.22486, 0.12585], 3);
    close(hexToOklab("#00ff00"), [0.86644, -0.23389, 0.1795], 3);
    close(hexToOklab("#0000ff"), [0.45201, -0.03246, -0.31153], 3);
  });

  it("goes there and back without changing a colour", () => {
    for (const hex of ["#d9d4cb", "#11356f", "#ff3d8b", "#05060d", "#e8a93c", "#ffffff", "#000000"]) expect(oklabToHex(hexToOklab(hex))).toBe(hex);
  });

  it("reads #rgb and #rrggbb, and nothing else", () => {
    expect(hexToSrgb("#fff")).toEqual([1, 1, 1]);
    expect(hexToSrgb("336699")).toEqual([0.2, 0.4, 0.6]);
    expect(hexToSrgb("red")).toBeNull();
    expect(isHex("#12345")).toBe(false);
    close(hexToOklab("not a colour"), [0, 0, 0]);
  });

  it("turns OKLCH into the nearest sRGB colour of the same lightness and hue, giving up chroma to stay in gamut", () => {
    const pink = hexToOklab("#ff3d8b");
    expect(oklchToHex(pink[0], chromaOf(pink), hueOf(pink))).toBe("#ff3d8b");
    for (const [L, C, h] of [[0.9, 0.4, 2.5], [0.3, 0.5, -1.4], [0.97, 0.2, 1]] as const) {
      const lab = hexToOklab(oklchToHex(L, C, h));
      expect(lab[0]).toBeCloseTo(L, 2);
      expect(chromaOf(lab)).toBeLessThan(C);
      expect(Math.abs(hueOf(lab) - h)).toBeLessThan(0.08);
    }
    expect(oklchToHex(1.4, 0.1, 0)).toBe("#ffffff");
    expect(oklchToHex(-1, 0.1, 0)).toBe("#000000");
  });
});
