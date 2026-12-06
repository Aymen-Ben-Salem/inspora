import { type Frame, customSize, frameRatio } from "../frames";

// What an export comes out as: the image sizes each frame offers, the X pairs, a clip's pixel size, and the words
// for sizes and lengths. Pure, so the panel and the tests share it.

export type ImageFormat = "png" | "jpg" | "webp";
/** One image, or a pair for one X post: the second mirrored, turned, or the other half of one wide picture. */
export type ImageLayout = "one" | "mirror" | "turn" | "split";
export type VideoFormat = "mp4" | "webm" | "gif";
export type Quality = "low" | "medium" | "high" | "max";
/** A clip's shape: the frame's own, or one named by use. */
export type VideoShape = "frame" | "9:16" | "4:5" | "1:1" | "16:9";

export type SizeOption = { width: number; height: number; label: string };

/**
 * What this device can make. `maxSide`: the GPU's largest texture and viewport; `maxPixels`: the most pixels one
 * picture may have (a phone's browser refuses canvases much past 16.7 MP); `touch`: a phone or tablet, which keeps
 * the whole file in memory while it's made, so sizes stay smaller there.
 */
export type DeviceLimits = { maxSide: number; maxPixels: number; touch: boolean };

/** Until the export's own context says otherwise. */
export const DEFAULT_LIMITS: DeviceLimits = { maxSide: 8192, maxPixels: 40e6, touch: false };
/** A touch screen's ceiling: under the 16.7 MP a phone's browser allows a canvas, with room to spare. */
export const TOUCH_PIXELS = 9e6;

/** The sizes each frame offers, smallest first (the export's default is the first). */
export const FRAME_SIZES: Partial<Record<Frame, readonly SizeOption[]>> = {
  hero: [{ width: 1920, height: 1080, label: "Full HD" }, { width: 2560, height: 1440, label: "QHD" }, { width: 3840, height: 2160, label: "4K" }],
  card: [{ width: 1012, height: 638, label: "Card" }, { width: 2024, height: 1276, label: "2×" }, { width: 3036, height: 1914, label: "3×" }],
  phone: [{ width: 1320, height: 2868, label: "iPhone wallpaper" }, { width: 1290, height: 2796, label: "iPhone Max" }, { width: 1080, height: 2340, label: "Android" }],
  xhead: [{ width: 1500, height: 500, label: "X header" }, { width: 3000, height: 1000, label: "2×" }, { width: 4500, height: 1500, label: "3×" }],
  signin: [{ width: 1440, height: 900, label: "Laptop" }, { width: 1920, height: 1200, label: "Desktop" }, { width: 2880, height: 1800, label: "2×" }],
  desktop: [{ width: 2560, height: 1600, label: "MacBook" }, { width: 2880, height: 1800, label: "Retina" }, { width: 5120, height: 3200, label: "5K" }],
  "16:9": [{ width: 1920, height: 1080, label: "Full HD" }, { width: 2560, height: 1440, label: "QHD" }, { width: 3840, height: 2160, label: "4K" }],
  "4:3": [{ width: 1600, height: 1200, label: "Slide" }, { width: 2400, height: 1800, label: "Large" }, { width: 3200, height: 2400, label: "XL" }],
  "1:1": [{ width: 1080, height: 1080, label: "Post" }, { width: 2048, height: 2048, label: "Large" }, { width: 4096, height: 4096, label: "XL" }],
  "4:5": [{ width: 1080, height: 1350, label: "Portrait post" }, { width: 1600, height: 2000, label: "Large" }, { width: 2160, height: 2700, label: "XL" }],
  "9:16": [{ width: 1080, height: 1920, label: "Story, phone" }, { width: 1440, height: 2560, label: "Large" }, { width: 2160, height: 3840, label: "4K" }],
};

/** Each image of an X pair: a 7:8 cell, the shape X gives two images side by side. */
export const PAIR_SIZES: readonly SizeOption[] = [
  { width: 1050, height: 1200, label: "Standard" },
  { width: 1400, height: 1600, label: "Large" },
  { width: 2100, height: 2400, label: "XL" },
];

/** Named sizes Fill offers after its own: they show the design at another shape. */
const FILL_EXTRAS: readonly SizeOption[] = [
  { width: 1200, height: 630, label: "Link preview" },
  { width: 1080, height: 1920, label: "Story" },
  { width: 1080, height: 1080, label: "Square" },
];

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** A size of this shape whose longer side is `long`, in even pixels. */
function atLongSide(ratio: number, long: number): [number, number] {
  return ratio >= 1 ? [long, even(long / ratio)] : [even(long * ratio), long];
}

/** The picture a layout is rendered at for images of `size`: a split pair is one picture two images wide. */
export function renderSize(layout: ImageLayout, size: Pick<SizeOption, "width" | "height">): [number, number] {
  return layout === "split" ? [size.width * 2, size.height] : [size.width, size.height];
}

function fits(layout: ImageLayout, size: SizeOption, limits: DeviceLimits) {
  const [width, height] = renderSize(layout, size);
  const pixels = width * height;
  return Math.max(width, height) <= limits.maxSide && pixels <= limits.maxPixels && (!limits.touch || pixels <= TOUCH_PIXELS);
}

/**
 * The image sizes for this frame. Fill takes the stage's shape (`stageRatio`, what you see) at three sizes, then
 * a few named ones; a custom frame offers its size and twice it; a pair, X's three. Only the sizes this device can
 * make are offered; when none can be, the largest that can, in the frame's shape.
 */
export function imageSizes(frame: Frame, layout: ImageLayout, stageRatio: number, limits: DeviceLimits = DEFAULT_LIMITS): SizeOption[] {
  let sizes: readonly SizeOption[];
  const custom = customSize(frame);
  if (layout !== "one") sizes = PAIR_SIZES;
  else if (FRAME_SIZES[frame]) sizes = FRAME_SIZES[frame]!;
  else if (custom) {
    const [width, height] = custom;
    sizes = [{ width, height, label: "Custom" }, { width: width * 2, height: height * 2, label: "2×" }];
  } else {
    const ratio = Number.isFinite(stageRatio) && stageRatio > 0 ? stageRatio : 16 / 9;
    const own = ([[1920, "Standard"], [2880, "Large"], [3840, "4K"]] as const).map(([long, label]) => {
      const [width, height] = atLongSide(ratio, long);
      return { width, height, label };
    });
    sizes = [...own, ...FILL_EXTRAS.filter((extra) => !own.some((o) => o.width === extra.width && o.height === extra.height))];
  }
  const offered = sizes.filter((size) => fits(layout, size, limits));
  if (offered.length) return offered;
  // Nothing fits (a large custom frame on a phone): the first size, scaled down until it does.
  const first = sizes[0];
  const [w, h] = renderSize(layout, first);
  const cap = Math.min(limits.maxSide / Math.max(w, h), Math.sqrt(Math.min(limits.maxPixels, limits.touch ? TOUCH_PIXELS : Infinity) / (w * h)));
  const width = Math.max(2, Math.floor(first.width * cap));
  const height = Math.max(2, Math.floor(first.height * cap));
  return [{ width, height, label: "Largest here" }];
}

/**
 * Stills are drawn at twice the size each way and averaged down, so edges and fine lines come out smooth, up to
 * 4.6 MP (a large split pair still is; above it the size alone is fine). A touch screen draws them at size: the
 * doubled picture would take four times the memory.
 */
export function stillSupersample(width: number, height: number, limits: DeviceLimits = DEFAULT_LIMITS): 1 | 2 {
  return !limits.touch && width * height <= 4.6e6 && 2 * Math.max(width, height) <= limits.maxSide ? 2 : 1;
}

/**
 * A clip's frames are drawn at twice the size and averaged down when they're small (720p, a GIF): a megapixel at
 * most, where it costs little and fine lines show most. Larger clips and touch screens draw at size.
 */
export function clipSupersample(width: number, height: number, limits: DeviceLimits = DEFAULT_LIMITS): 1 | 2 {
  return !limits.touch && width * height <= 1e6 && 2 * Math.max(width, height) <= limits.maxSide ? 2 : 1;
}

/** The video resolutions offered: 4K only on a computer whose GPU can draw it. */
export function videoResolutions(limits: DeviceLimits = DEFAULT_LIMITS): (720 | 1080 | 1440 | 2160)[] {
  return ([720, 1080, 1440, 2160] as const).filter((r) => r < 2160 || (!limits.touch && limits.maxSide >= 3840));
}

/** The shape a clip comes out at: the frame's (Fill: the stage's), or the one chosen. */
export function clipRatio(frame: Frame, shape: VideoShape, stageRatio: number): number {
  const ratio = shape === "frame" ? (frameRatio(frame) ?? stageRatio) : frameRatio(shape);
  return ratio && Number.isFinite(ratio) && ratio > 0 ? ratio : 16 / 9;
}

/**
 * A video's pixel size: its shorter side at the resolution, in even pixels (encoders need them), with its longer
 * side at most `longest` (a very wide custom frame narrows instead).
 */
export function videoSize(ratio: number, resolution: number, longest = 3840): [number, number] {
  let width = ratio >= 1 ? resolution * ratio : resolution;
  let height = ratio >= 1 ? resolution : resolution / ratio;
  const k = Math.min(1, longest / Math.max(width, height));
  width *= k;
  height *= k;
  return [even(width), even(height)];
}

/** A GIF's pixel size: its width as chosen (narrower for a tall shape, so it stays within 1920 tall). */
export function gifSize(ratio: number, width: number): [number, number] {
  const w = Math.min(width, Math.round(1920 * ratio));
  return [Math.max(2, w), Math.max(2, Math.round(w / ratio))];
}

/** A file size in words: "820 KB", "3.3 MB", "23 MB", "1.2 GB". */
export function fileSizeText(bytes: number): string {
  const mb = bytes / 1e6;
  if (mb >= 1000) return `${(mb / 1000).toFixed(1)} GB`;
  if (mb >= 10) return `${Math.round(mb)} MB`;
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
}

/** A clip's length in words: "7.5 s", "30 s", "2 min", "2.5 min". */
export function durationText(seconds: number): string {
  if (seconds >= 90) return `${(seconds / 60).toFixed(1).replace(/\.0$/, "")} min`;
  if (seconds < 10) return `${seconds.toFixed(1).replace(/\.0$/, "")} s`;
  return `${Math.round(seconds)} s`;
}
