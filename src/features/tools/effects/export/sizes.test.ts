import { describe, expect, it } from "vitest";
import { SPLIT_GAP, frameRatio } from "../design";
import { clipRenderScale, clipSize, exportLimits, imageSize, imageSizes, splitStrip } from "./sizes";

const PICTURE = { w: 1600, h: 1000 };
const COMPUTER = exportLimits({ device: "computer", maxSide: 8192, safari: false });
const PHONE = exportLimits({ device: "handheld", maxSide: 4096, safari: true });

describe("image sizes", () => {
  it("makes the frame's shape with 1080, 2048 or 3840 pixels on its long side", () => {
    expect(imageSize("4:5", PICTURE, 1, "1080", COMPUTER)).toMatchObject({ width: 864, height: 1080, reduced: false });
    expect(imageSize("16:9", PICTURE, 1, "2k", COMPUTER)).toMatchObject({ width: 2048, height: 1152 });
    expect(imageSize("original", PICTURE, 1, "4k", COMPUTER)).toMatchObject({ width: 3840, height: 2400 });
    // Fill takes the stage's shape
    expect(imageSize("fill", PICTURE, 2, "1080", COMPUTER)).toMatchObject({ width: 1080, height: 540 });
  });

  it("offers a size the device can't make at the largest it can, in the same shape, and says so", () => {
    const square = imageSize("1:1", PICTURE, 1, "4k", PHONE);
    expect(square.reduced).toBe(true);
    expect(square.width).toBe(square.height);
    expect(square.width * square.height).toBeLessThanOrEqual(PHONE.maxPixels);
    expect(square.width).toBeGreaterThan(2900);
    // the same size fits a computer
    expect(imageSize("1:1", PICTURE, 1, "4k", COMPUTER)).toMatchObject({ width: 3840, height: 3840, reduced: false });
  });

  it("never goes past the GPU's largest side", () => {
    const tall = exportLimits({ device: "computer", maxSide: 2048, safari: false });
    expect(imageSize("9:16", PICTURE, 1, "4k", tall)).toMatchObject({ width: 1152, height: 2048, reduced: true });
  });

  it("lists the three sizes", () => {
    expect(imageSizes("16:9", PICTURE, 1, COMPUTER).map((s) => s.size)).toEqual(["1080", "2k", "4k"]);
  });
});

describe("Split for X", () => {
  it("cuts parts of 1:2, the same width, with X's 6 px gap at 336 px between them", () => {
    const strip = splitStrip(3, "x", COMPUTER);
    expect(strip.part).toEqual({ width: 1200, height: 2400 });
    expect(strip.gap).toBe(Math.round(1200 * SPLIT_GAP));
    expect(strip.lefts).toEqual([0, 1200 + strip.gap, 2 * (1200 + strip.gap)]);
    expect(strip.width).toBe(3 * 1200 + 2 * strip.gap);
    expect(strip.height).toBe(2400);
  });

  it("keeps the stage's shape for the whole strip, so the seams fall where the stage shows them", () => {
    for (const parts of [2, 3, 4] as const) {
      const strip = splitStrip(parts, "x", COMPUTER);
      const ratio = frameRatio(`x${parts}`, PICTURE)!;
      expect(Math.abs(strip.width / strip.height - ratio)).toBeLessThan(0.002);
    }
  });

  it("makes its largest parts as large as the device holds", () => {
    const largest = splitStrip(2, "largest", COMPUTER);
    expect(largest.part).toEqual({ width: 2048, height: 4096 });
    expect(largest.reduced).toBe(false);
    const phone = splitStrip(4, "largest", PHONE);
    expect(phone.reduced).toBe(true);
    expect(phone.width * phone.height).toBeLessThanOrEqual(PHONE.maxPixels);
    expect(phone.width).toBeLessThanOrEqual(PHONE.maxSide);
    expect(phone.part.height).toBe(phone.part.width * 2);
  });
});

describe("the zoom clip", () => {
  it("names its shorter side, in even pixels, the long side at most 3840", () => {
    expect(clipSize("16:9", PICTURE, 1, "1080")).toEqual({ width: 1920, height: 1080 });
    expect(clipSize("9:16", PICTURE, 1, "1080")).toEqual({ width: 1080, height: 1920 });
    expect(clipSize("9:16", PICTURE, 1, "4k")).toEqual({ width: 2160, height: 3840 });
    expect(clipSize("1:1", PICTURE, 1, "4k")).toEqual({ width: 2160, height: 2160 });
    // a split's clip is its whole strip, as the stage shows it (three parts of 1:2 and X's two gaps)
    expect(clipSize("x3", PICTURE, 1, "1080")).toEqual({ width: 1640, height: 1080 });
    const odd = clipSize("original", { w: 1001, h: 997 }, 1, "1080");
    expect(odd.width % 2 + (odd.height % 2)).toBe(0);
  });

  it("draws the design once as much larger as the zoom goes in, within what the device holds", () => {
    expect(clipRenderScale({ width: 1920, height: 1080 }, 2.5, COMPUTER)).toBeCloseTo(2.5);
    const fourK = clipRenderScale({ width: 3840, height: 2160 }, 4, COMPUTER);
    expect(3840 * fourK).toBeLessThanOrEqual(COMPUTER.maxSide);
    expect(3840 * 2160 * fourK * fourK).toBeLessThanOrEqual(COMPUTER.clipPixels);
    expect(clipRenderScale({ width: 1920, height: 1080 }, 4, PHONE) ** 2 * 1920 * 1080).toBeLessThanOrEqual(PHONE.clipPixels);
    // never smaller than the clip
    expect(clipRenderScale({ width: 3840, height: 3840 }, 4, PHONE)).toBe(1);
  });
});
