import { type Design, splitParts } from "../design";
import { type ClipSize, clipSize, type ExportLimits, type ImageSize, imageSize, SIZE_NAME, type SplitSize, splitOf } from "./sizes";
import { vectorCheck } from "./files";
import { CLIP_FPS, CLIP_SECONDS, type ZoomMove } from "./zoom";
import { type ExportKind, FORMAT_NAME } from "../../export/kinds";
import { RECORD_FPS, RECORD_LONG_SIDE } from "../../export/record";

// What the Export tab's choices make: the files, their pixels, and the line at the panel's foot. Pure, so the panel,
// the export and the tests agree.

/** The Image tab's formats (the shared FileFormat names every tool's files). */
export type ImageFileFormat = "png" | "jpg" | "webp" | "svg" | "txt";
export type RasterFormat = "png" | "jpg" | "webp";

export type ExportChoice = {
  kind: ExportKind;
  format: ImageFileFormat;
  /** The effect alone, or your picture and the effect as halves of one frame. */
  show: "effect" | "compare";
  size: ImageSize;
  /** Split for X: parts at X's size, or as large as this device makes them. */
  split: SplitSize;
  move: ZoomMove;
  seconds: number;
  clip: ClipSize;
  code: "html" | "react";
};

export const EXPORT_DEFAULT: ExportChoice = { kind: "image", format: "png", show: "effect", size: "2k", split: "x", move: "in", seconds: CLIP_SECONDS.start, clip: "1080", code: "html" };

const NAME = FORMAT_NAME;

export type ImagePlan =
  | {
      kind: "raster";
      format: RasterFormat;
      /** The size asked for, and the size made: smaller where the device can't make it. */
      size: ImageSize;
      reduced: boolean;
      /** What is rendered: the picture, or the strip a Split for X is cut from. */
      render: { width: number; height: number };
      /** Each file's pixels. */
      file: { width: number; height: number };
      compare: boolean;
      parts: { width: number; height: number; lefts: number[] } | null;
    }
  | { kind: "vector"; format: "svg" | "txt"; size: ImageSize; reduced: boolean; render: { width: number; height: number } }
  /** SVG or TXT chosen for a design that can't be one: why, in a line. */
  | { kind: "blocked"; format: "svg" | "txt"; reason: string };

/** The formats the Image tab offers: SVG always (a design that can't be one says why), TXT while ASCII is in the design. */
export function imageFormats(design: Pick<Design, "layers">): ImageFileFormat[] {
  const ascii = design.layers.some((l) => !l.hidden && l.effect === "ascii");
  return ["png", "jpg", "webp", "svg", ...(ascii ? (["txt"] as const) : [])];
}

export function imagePlan(design: Pick<Design, "frame" | "layers" | "texts">, choice: ExportChoice, picture: { w: number; h: number }, stageRatio: number, limits: ExportLimits): ImagePlan {
  const format = imageFormats(design).includes(choice.format) ? choice.format : "png";
  const sized = imageSize(design.frame, picture, stageRatio, choice.size, limits);
  if (format === "svg" || format === "txt") {
    const check = vectorCheck(design);
    if (!check.ok) return { kind: "blocked", format, reason: check.reason };
    if (!check.formats.includes(format)) return { kind: "blocked", format, reason: `${NAME[format]} comes from ASCII alone.` };
    return { kind: "vector", format, size: choice.size, reduced: sized.reduced, render: { width: sized.width, height: sized.height } };
  }
  const strip = splitOf(design.frame, choice.split, limits);
  if (strip) {
    return { kind: "raster", format, size: choice.size, reduced: strip.reduced, render: { width: strip.width, height: strip.height }, file: strip.part, compare: false, parts: { ...strip.part, lefts: strip.lefts } };
  }
  const size = { width: sized.width, height: sized.height };
  return { kind: "raster", format, size: choice.size, reduced: sized.reduced, render: size, file: size, compare: choice.show === "compare", parts: null };
}

export type ClipPlan = {
  format: "mp4" | "webm";
  /** Encoded frame by frame (WebCodecs), or recorded as it plays where the browser can't encode. */
  method: "encode" | "record";
  width: number;
  height: number;
  fps: number;
  frames: number;
  seconds: number;
  move: ZoomMove;
};

/** The zoom clip: MP4 at 60 fps, 5 to 60 seconds; recorded as WebM at 30 fps, at most 2560 pixels long, where it can't be encoded. 4K only on a computer. */
export function clipPlan(design: Pick<Design, "frame">, choice: ExportChoice, picture: { w: number; h: number }, stageRatio: number, limits: ExportLimits, method: "encode" | "record"): ClipPlan {
  const size = limits.handheld ? "1080" : choice.clip;
  let { width, height } = clipSize(design.frame, picture, stageRatio, size);
  if (method === "record" && Math.max(width, height) > RECORD_LONG_SIDE) {
    const k = RECORD_LONG_SIDE / Math.max(width, height);
    width = Math.max(2, Math.round((width * k) / 2) * 2);
    height = Math.max(2, Math.round((height * k) / 2) * 2);
  }
  const seconds = Math.min(CLIP_SECONDS.max, Math.max(CLIP_SECONDS.min, Math.round(choice.seconds)));
  const fps = method === "record" ? RECORD_FPS : CLIP_FPS;
  return { format: method === "record" ? "webm" : "mp4", method, width, height, fps, frames: Math.round(seconds * fps), seconds, move: choice.move };
}

/** A file's size in words: "840 KB", "3.2 MB", "41 MB". */
export function sizeText(bytes: number): string {
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(bytes >= 1e7 ? 0 : 1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
}

/**
 * The foot's line: pixels, format, files and about how big. `bytes` is the measured size (undefined while it's
 * measured, null when it couldn't be); for TXT, `lines` the rows it types.
 */
export function imageSummary(plan: ImagePlan, bytes: number | null | undefined, lines?: number): string {
  if (plan.kind === "blocked") return plan.reason;
  const about = bytes === undefined ? " · measuring…" : bytes === null ? "" : ` · about ${sizeText(bytes)}`;
  if (plan.kind === "vector") {
    if (plan.format === "txt") return `TXT${lines ? ` · ${lines} lines` : ""}${about}`;
    return `SVG · ${plan.render.width} × ${plan.render.height}${plan.reduced ? " (the largest here)" : ""}${about}`;
  }
  const largest = plan.reduced ? " (the largest here)" : "";
  if (plan.parts) return `${plan.parts.lefts.length} images · ${plan.file.width} × ${plan.file.height} each${largest} · ${NAME[plan.format]}${about}`;
  return `${plan.file.width} × ${plan.file.height}${largest} · ${NAME[plan.format]}${about}`;
}

export function clipSummary(plan: ClipPlan, bytes: number | null): string {
  return `${plan.width} × ${plan.height} · ${NAME[plan.format]} · ${plan.fps} fps · ${plan.seconds} s${bytes ? ` · about ${sizeText(bytes)}` : ""}`;
}

/** A size's name in the list: "2K", or what it comes to here. */
export const sizeLabel = (size: ImageSize) => SIZE_NAME[size];

/** Whether the frame is a Split for X. */
export const isSplit = (design: Pick<Design, "frame">) => splitParts(design.frame) > 0;
