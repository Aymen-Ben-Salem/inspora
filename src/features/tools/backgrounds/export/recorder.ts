import { changesEveryFrame } from "../effects";
import { recordCanvas } from "../../export/record";
import { drawFrame, withEngine } from "./engine";
import { type VideoRequest, frameRequest } from "./video";
import { videoBitrate } from "../../export/video-config";

export { recorderType } from "../../export/record";

// Where WebCodecs is missing, a WebM is recorded from the export canvas in real time (../../export/record.ts).

/** Records the clip in real time; `onProgress` hears the share done, 0..1. */
export function recordVideo(request: VideoRequest, onProgress: (done: number) => void, signal?: AbortSignal): Promise<Blob> {
  return withEngine((engine) => {
    const { plan, width, height } = request;
    const bitrate = videoBitrate(request.quality, width, height, plan.fps, { vp9: true, grain: changesEveryFrame(request.design.effects) });
    return recordCanvas(engine.canvas, { fps: plan.fps, frames: plan.frames, bitrate }, (i) => drawFrame(engine, request.design, frameRequest(request, i), signal), onProgress, signal);
  });
}
