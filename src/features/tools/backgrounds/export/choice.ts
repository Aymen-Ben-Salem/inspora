import type { Design } from "../editor-state";
import type { Placement } from "./prompt";
import { type ClipPlan, clipPlan, loopCounts } from "./clip";
import {
  DEFAULT_LIMITS,
  type DeviceLimits,
  type ImageFormat,
  type ImageLayout,
  type Quality,
  type SizeOption,
  type VideoFormat,
  type VideoShape,
  clipRatio,
  durationText,
  gifSize,
  imageSizes,
  videoResolutions,
  videoSize,
} from "./sizes";

// The export panel's choices, and what they come to: the image's size, or the clip's pixels, frame rate and
// frames. Pure, so the panel, the export and the tests read the same plan.

export type ExportKind = "image" | "video" | "code" | "prompt";

export type ExportChoice = {
  kind: ExportKind;
  format: ImageFormat;
  layout: ImageLayout;
  /** The size's place in the list the frame offers. */
  size: number;
  video: VideoFormat;
  shape: VideoShape;
  resolution: "720" | "1080" | "1440" | "2160";
  fps: "24" | "30" | "60";
  quality: Quality;
  gifWidth: "480" | "640" | "800" | "1080";
  gifFps: "15" | "20" | "25";
  colours: "64" | "128" | "256";
  loops: "1" | "2" | "3" | "4";
  code: "html" | "react" | "css" | "embed";
  /** The embed's options: one still frame (?still), and drawn at 1× pixels to spare the battery (?dpr=1). */
  embedStill: boolean;
  embedDpr1: boolean;
  where: Placement;
};

export const EXPORT_DEFAULT: ExportChoice = {
  kind: "image",
  format: "png",
  layout: "one",
  size: 0,
  video: "mp4",
  shape: "frame",
  resolution: "1080",
  fps: "30",
  quality: "high",
  gifWidth: "480",
  gifFps: "20",
  colours: "256",
  loops: "1",
  code: "html",
  embedStill: false,
  embedDpr1: false,
  where: "Hero",
};

/** What an image export comes to: the sizes offered and the one chosen. */
export type ImagePlan = { format: ImageFormat; layout: ImageLayout; sizes: SizeOption[]; index: number; size: SizeOption };

export function imagePlan(design: Pick<Design, "frame">, choice: ExportChoice, stageRatio: number, limits: DeviceLimits = DEFAULT_LIMITS): ImagePlan {
  const sizes = imageSizes(design.frame, choice.layout, stageRatio, limits);
  const index = Math.max(0, Math.min(choice.size, sizes.length - 1));
  return { format: choice.format, layout: choice.layout, sizes, index, size: sizes[index] };
}

/** How a video is made: encoded frame by frame (WebCodecs), or recorded in real time where that's missing. */
export type ClipMethod = "encode" | "record";

/** A real-time recording's frame rate and longest side. */
export const RECORD_FPS = 30;
export const RECORD_LONGEST = 2560;

/** What a clip export comes to. */
export type ClipChoicePlan = {
  format: VideoFormat;
  width: number;
  height: number;
  fps: number;
  /** The loop counts offered, and the one chosen. */
  counts: number[];
  loops: number;
  plan: ClipPlan;
  quality: Quality;
  colours: number;
  method: ClipMethod;
};

/**
 * The clip the choices come to, starting at `start` in the loop; null at speed 0, where nothing moves. A GIF is
 * always encoded here; a recorded video runs at 30 fps, its long side at most 2560.
 */
export function clipChoicePlan(
  design: Pick<Design, "frame" | "speed">,
  choice: ExportChoice,
  stageRatio: number,
  limits: DeviceLimits = DEFAULT_LIMITS,
  method: ClipMethod = "encode",
  start = 0,
): ClipChoicePlan | null {
  const counts = loopCounts(design.speed);
  if (!counts.length) return null;
  const loops = Math.max(1, Math.min(Number(choice.loops), counts.length));
  const ratio = clipRatio(design.frame, choice.shape, stageRatio);
  const gif = choice.video === "gif";
  const record = !gif && method === "record";
  let width: number;
  let height: number;
  let fps: number;
  if (gif) {
    [width, height] = gifSize(ratio, Number(choice.gifWidth));
    fps = Number(choice.gifFps);
  } else {
    const offered = videoResolutions(limits);
    const resolution = Math.min(Number(choice.resolution), offered[offered.length - 1]);
    [width, height] = videoSize(ratio, resolution, record ? RECORD_LONGEST : 3840);
    fps = record ? RECORD_FPS : Number(choice.fps);
  }
  return {
    format: choice.video,
    width,
    height,
    fps,
    counts,
    loops,
    plan: clipPlan(design.speed, loops, fps, start),
    quality: choice.quality,
    colours: Number(choice.colours),
    method: record ? "record" : "encode",
  };
}

/**
 * The line over the main button: the pixels (a pair's each), and for a clip its frame rate and length, then about
 * how big the file is: "…" while it's measured (`about` undefined), nothing when it couldn't be (null).
 */
export function summaryLine(kind: ExportKind, image: ImagePlan | null, clip: ClipChoicePlan | null, about?: string | null): string | null {
  const size = about === undefined ? " · about …" : about === null ? "" : ` · about ${about}`;
  if (kind === "image" && image) {
    const { width, height } = image.size;
    return image.layout === "one" ? `${width}×${height}${size}` : `${width}×${height} ×2${size}${about ? " each" : ""}`;
  }
  if (kind === "video" && clip) return `${clip.width}×${clip.height} · ${clip.fps} fps · ${durationText(clip.plan.seconds)}${size}`;
  return null;
}
