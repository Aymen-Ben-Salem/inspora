import { describe, expect, it } from "vitest";
import { type Design, initialDesign, newLayer, newText } from "../design";
import { clipPlan, clipSummary, EXPORT_DEFAULT, type ExportChoice, imageFormats, imagePlan, imageSummary, sizeText } from "./plan";
import { exportLimits } from "./sizes";

const computer = exportLimits({ device: "computer", maxSide: 8192, safari: false });
const phone = exportLimits({ device: "handheld", maxSide: 4096, safari: true });
const picture = { w: 1600, h: 1000 };
const design = (patch: Partial<Design> = {}): Design => ({ ...initialDesign(), ...patch });
const choice = (patch: Partial<ExportChoice> = {}): ExportChoice => ({ ...EXPORT_DEFAULT, ...patch });

describe("the image export's plan", () => {
  it("makes the frame's shape at the size's long side, one file", () => {
    const plan = imagePlan(design({ frame: "4:5" }), choice({ size: "4k" }), picture, 16 / 9, computer);
    expect(plan).toMatchObject({ kind: "raster", format: "png", file: { width: 3072, height: 3840 }, render: { width: 3072, height: 3840 }, parts: null, reduced: false });
    expect(imageSummary(plan, 12.3e6)).toBe("3072 × 3840 · PNG · about 12 MB");
    expect(imageSummary(plan, undefined)).toBe("3072 × 3840 · PNG · measuring…");
  });

  it("offers a size the device can't make at the largest it can", () => {
    const plan = imagePlan(design({ frame: "1:1" }), choice({ size: "4k" }), picture, 1, phone);
    expect(plan).toMatchObject({ kind: "raster", file: { width: 3000, height: 3000 }, reduced: true });
    expect(imageSummary(plan, null)).toBe("3000 × 3000 (the largest here) · PNG");
  });

  it("puts before and after in one frame of the same size", () => {
    const plan = imagePlan(design({ frame: "16:9" }), choice({ show: "compare", size: "1080" }), picture, 1, computer);
    expect(plan).toMatchObject({ compare: true, file: { width: 1080, height: 608 } });
  });

  it("cuts a Split for X into parts of 1:2 from one strip", () => {
    const plan = imagePlan(design({ frame: "x3" }), choice({ show: "compare" }), picture, 1, computer);
    expect(plan).toMatchObject({ kind: "raster", compare: false, file: { width: 1200, height: 2400 }, parts: { lefts: [0, 1221, 2442] }, render: { width: 3642, height: 2400 } });
    expect(imageSummary(plan, 9e6)).toBe("3 images · 1200 × 2400 each · PNG · about 9.0 MB");
  });

  it("offers SVG always and TXT with ASCII, and says why a design can't be a vector", () => {
    expect(imageFormats(design())).toEqual(["png", "jpg", "webp", "svg"]);
    expect(imageFormats(design({ layers: [newLayer("ascii")] }))).toEqual(["png", "jpg", "webp", "svg", "txt"]);
    const pixel = imagePlan(design({ layers: [newLayer("pixel")] }), choice({ format: "svg" }), picture, 1, computer);
    expect(pixel).toMatchObject({ kind: "blocked", reason: expect.stringMatching(/^Pixel is made of pixels/) });
    expect(imageSummary(pixel, undefined)).toMatch(/^Pixel is made of pixels/);
    const withText = design({ layers: [newLayer("halftone")] });
    expect(imagePlan({ ...withText, texts: [newText(withText)] }, choice({ format: "svg" }), picture, 1, computer)).toMatchObject({ kind: "blocked" });
    const svg = imagePlan(design({ frame: "1:1", layers: [newLayer("halftone")] }), choice({ format: "svg", size: "1080" }), picture, 1, computer);
    expect(svg).toMatchObject({ kind: "vector", format: "svg", render: { width: 1080, height: 1080 } });
    expect(imageSummary(svg, 2.1e6)).toBe("SVG · 1080 × 1080 · about 2.1 MB");
    // TXT chosen, then ASCII taken out: PNG
    expect(imagePlan(design({ layers: [newLayer("halftone")] }), choice({ format: "txt" }), picture, 1, computer)).toMatchObject({ kind: "raster", format: "png" });
    expect(imageSummary(imagePlan(design({ layers: [newLayer("ascii")] }), choice({ format: "txt" }), picture, 1, computer), 4000, 46)).toBe("TXT · 46 lines · about 4 KB");
  });
});

describe("the zoom clip's plan", () => {
  it("makes MP4 at 60 fps, its length within 5 to 60 seconds", () => {
    const plan = clipPlan(design({ frame: "4:5" }), choice({ seconds: 90, clip: "4k" }), picture, 1, computer, "encode");
    expect(plan).toMatchObject({ format: "mp4", width: 2160, height: 2700, fps: 60, seconds: 60, frames: 3600 });
    expect(clipSummary(plan, 120e6)).toBe("2160 × 2700 · MP4 · 60 fps · 60 s · about 120 MB");
    expect(clipPlan(design(), choice({ seconds: 2 }), picture, 16 / 9, computer, "encode")).toMatchObject({ seconds: 5, frames: 300 });
  });

  it("makes 1080p on a phone, and records WebM at 30 fps within 2560 pixels where it can't encode", () => {
    expect(clipPlan(design({ frame: "16:9" }), choice({ clip: "4k" }), picture, 1, phone, "encode")).toMatchObject({ width: 1920, height: 1080 });
    expect(clipPlan(design({ frame: "16:9" }), choice({ clip: "4k" }), picture, 1, computer, "record")).toMatchObject({ format: "webm", fps: 30, width: 2560, height: 1440 });
  });
});

it("says a file's size in words", () => {
  expect([sizeText(840e3), sizeText(3.24e6), sizeText(41.2e6), sizeText(10)]).toEqual(["840 KB", "3.2 MB", "41 MB", "1 KB"]);
});
