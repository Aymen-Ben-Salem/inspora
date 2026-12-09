import * as encoder from "../../export/video";
import type { Quality } from "../../export/video-config";
import { changesEveryFrame } from "../effects";
import type { BackgroundDesign } from "../renderer";
import { type ClipPlan, framePhase, noiseFrame } from "./clip";
import { drawFrame, withEngine } from "./engine";
import { type DeviceLimits, clipSupersample } from "./sizes";

// Moving Backgrounds' clips: each frame drawn on the export engine at its place in the loop, then encoded by the
// shared video encoder (../../export/video). A design with grain has new noise every frame, which gets more bits.

export type VideoRequest = {
  design: BackgroundDesign;
  format: "mp4" | "webm";
  width: number;
  height: number;
  plan: ClipPlan;
  quality: Quality;
  limits: DeviceLimits;
};

type SetupRequest = Pick<VideoRequest, "design" | "format" | "width" | "height" | "quality"> & { plan: Pick<ClipPlan, "fps"> };

/** How this browser encodes the clip, or null where it can't (see the encoder's videoSetup). */
export const videoSetup = (request: SetupRequest) => encoder.videoSetup({ ...request, grain: changesEveryFrame(request.design.effects) });

/** Whether this browser can make the format at all (720p at 30 fps; see the encoder's encodesFormat). */
export const encodesFormat = (format: VideoRequest["format"], design: BackgroundDesign) => encoder.encodesFormat(format, changesEveryFrame(design.effects));

/**
 * Frame `index` of the clip (below 0: the warm-up, from the loop's end). The dither that keeps gradients from
 * banding holds still from frame to frame unless the design has grain: an encoder keeps a still pattern, where a
 * moving one is dropped between keyframes and comes back at each, which shows as a pulse every two seconds and at
 * the loop's seam.
 */
export function frameRequest(request: Pick<VideoRequest, "design" | "plan" | "width" | "height" | "limits">, index: number) {
  const { plan, width, height } = request;
  const looped = ((index % plan.frames) + plan.frames) % plan.frames;
  const frame = changesEveryFrame(request.design.effects) ? noiseFrame(plan.fps, looped) : 0;
  return { width, height, phase: framePhase(plan, index), frame, supersample: clipSupersample(width, height, request.limits), dither: 1 } as const;
}

/** The clip's frames, drawn on the export engine one job at a time. */
const clipOf = (request: VideoRequest): encoder.VideoClip => ({
  ...request,
  source: (job) =>
    withEngine((engine) =>
      job(async (index, signal) => {
        await drawFrame(engine, request.design, frameRequest(request, index), signal);
        return engine.canvas;
      }),
    ),
});

/** Encodes the clip; `onProgress` hears the share done, 0..1. */
export const encodeVideo = (request: VideoRequest, setup: encoder.VideoSetup, onProgress: (done: number) => void, signal?: AbortSignal) =>
  encoder.encodeVideo(clipOf(request), setup, onProgress, signal);

/** Encodes the clip's first two seconds as the clip will be, and measures them (see the encoder's sampleVideo). */
export const sampleVideo = (request: VideoRequest, setup: encoder.VideoSetup, signal?: AbortSignal) => encoder.sampleVideo(clipOf(request), setup, signal);
