import { type Frame, SPLIT_GAP, frameRatio, splitParts } from "../design";
import type { DeviceClass } from "../engine/limits";

// What an Image Effects export comes out as: an image's pixels at each size, the strip a Split for X is cut from,
// the zoom clip's pixels and how much larger its design is drawn, all within what the device can hold. Pure, so the
// panel, the export and the tests read the same numbers.

export type ImageSize = "1080" | "2k" | "4k";
/** Split for X: parts at the size X shows sharpest, or as large as this device makes them. */
export type SplitSize = "x" | "largest";
export type ClipSize = "1080" | "4k";

/** The long side of each image size. */
export const LONG_SIDE: Record<ImageSize, number> = { "1080": 1080, "2k": 2048, "4k": 3840 };
export const SIZE_NAME: Record<ImageSize, string> = { "1080": "1080", "2k": "2K", "4k": "4K" };
/** A part's height at X's size: X shows a picture in a 1200 px box, so a 1200 × 2400 part halves to it exactly. */
const X_PART = 2400;
/** A part's height at most, where the device allows it. */
const LARGEST_PART = 4096;

/**
 * What this device can make. `maxSide`: the most pixels a side (the engine's limit, its GPU's at most); `maxPixels`:
 * the most a picture may have (a phone runs out of memory sooner, and Safari refuses canvases past 16.7 MP);
 * `clipPixels`: the most the zoom clip's design may be drawn at, once.
 */
export type ExportLimits = { maxSide: number; maxPixels: number; clipPixels: number; handheld: boolean };

export function exportLimits({ device, maxSide, safari }: { device: DeviceClass; maxSide: number; safari: boolean }): ExportLimits {
  if (device === "handheld") return { maxSide: Math.min(maxSide, 4096), maxPixels: 9e6, clipPixels: 12e6, handheld: true };
  return { maxSide, maxPixels: safari ? 16e6 : 36e6, clipPixels: safari ? 16e6 : 36e6, handheld: false };
}

/** The frame's width over its height: Fill takes the stage's (what you see). */
export function exportRatio(frame: Frame, picture: { w: number; h: number }, stageRatio: number): number {
  const ratio = frameRatio(frame, picture) ?? stageRatio;
  return Number.isFinite(ratio) && ratio > 0 ? ratio : 16 / 9;
}

/** How much a size must shrink to fit the device (1 where it fits): its sides and its pixels. */
function fitScale(width: number, height: number, limits: ExportLimits): number {
  return Math.min(1, limits.maxSide / Math.max(width, height), Math.sqrt(limits.maxPixels / (width * height)));
}

export type SizedImage = { size: ImageSize; width: number; height: number; reduced: boolean };

/** An image of the frame's shape with the size's long side, or the largest this device makes in that shape. */
export function imageSize(frame: Frame, picture: { w: number; h: number }, stageRatio: number, size: ImageSize, limits: ExportLimits): SizedImage {
  const ratio = exportRatio(frame, picture, stageRatio);
  const long = LONG_SIDE[size];
  const [w, h] = ratio >= 1 ? [long, long / ratio] : [long * ratio, long];
  const k = fitScale(w, h, limits);
  // shrunk to fit, rounded down so it still fits
  const side = (v: number) => Math.max(1, k < 1 ? Math.floor(v * k + 1e-6) : Math.round(v));
  return { size, width: side(w), height: side(h), reduced: k < 1 };
}

export const imageSizes = (frame: Frame, picture: { w: number; h: number }, stageRatio: number, limits: ExportLimits) =>
  (Object.keys(LONG_SIDE) as ImageSize[]).map((size) => imageSize(frame, picture, stageRatio, size, limits));

/**
 * The strip a Split for X is cut from: `parts` parts of 1:2, all the same width, with X's gap between them (the strip
 * between two parts is what X's gap hides, so a line runs on across it). `lefts` is where each part starts.
 */
export type SplitStrip = { parts: number; part: { width: number; height: number }; gap: number; lefts: number[]; width: number; height: number; reduced: boolean };

export function splitStrip(parts: number, size: SplitSize, limits: ExportLimits): SplitStrip {
  const strip = (w: number) => {
    const gap = Math.round(w * SPLIT_GAP);
    return { gap, width: parts * w + (parts - 1) * gap, height: 2 * w };
  };
  const wanted = (size === "x" ? X_PART : LARGEST_PART) / 2;
  let w = wanted;
  // the largest part width that fits the device's side and pixels
  while (w > 1) {
    const s = strip(w);
    if (Math.max(s.width, s.height) <= limits.maxSide && s.width * s.height <= limits.maxPixels) break;
    w = Math.max(1, Math.floor(w * Math.min(0.99, fitScale(s.width, s.height, limits))));
  }
  const { gap, width, height } = strip(w);
  return { parts, part: { width: w, height: 2 * w }, gap, lefts: Array.from({ length: parts }, (_, i) => i * (w + gap)), width, height, reduced: w < wanted };
}

/** A Split for X frame's strip, or null for any other frame. */
export const splitOf = (frame: Frame, size: SplitSize, limits: ExportLimits) => {
  const parts = splitParts(frame);
  return parts ? splitStrip(parts, size, limits) : null;
};

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/**
 * The zoom clip's pixels: 1080p and 4K name its shorter side (1080 or 2160) at the frame's shape, in even pixels
 * (encoders need them), the longer side at most 3840. A Split for X's clip is its whole strip, as the stage shows it.
 */
export function clipSize(frame: Frame, picture: { w: number; h: number }, stageRatio: number, size: ClipSize): { width: number; height: number } {
  const ratio = exportRatio(frame, picture, stageRatio);
  const short = size === "4k" ? 2160 : 1080;
  const [w, h] = ratio >= 1 ? [short * ratio, short] : [short, short / ratio];
  const k = Math.min(1, 3840 / Math.max(w, h));
  return { width: even(w * k), height: even(h * k) };
}

/**
 * How many times the clip's size its design is drawn at, once, so the camera goes into the marks themselves (dots
 * grow as under a loupe) instead of into a blur: the zoom, within what the device holds, and never less than 1.
 */
export function clipRenderScale(clip: { width: number; height: number }, zoom: number, limits: ExportLimits): number {
  const k = Math.min(zoom, limits.maxSide / Math.max(clip.width, clip.height), Math.sqrt(limits.clipPixels / (clip.width * clip.height)));
  return Math.max(1, k);
}
