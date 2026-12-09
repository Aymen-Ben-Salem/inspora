import { changesEveryFrame } from "../effects";
import { ExportError, wait } from "../../export/job";
import { drawFrame, withEngine } from "./engine";
import { type VideoRequest, frameRequest } from "./video";
import { videoBitrate } from "../../export/video-config";

// Where WebCodecs is missing, a WebM is recorded from the export canvas in real time: each frame is drawn when its
// moment comes and handed to the browser's recorder, so the clip takes as long to make as it lasts (30 fps, long
// side at most 2560, so an ordinary computer keeps up). The tab has to stay open while it records.

/** The recorder's WebM type here, or null where the browser can't record a canvas. */
export function recorderType(): string | null {
  if (typeof MediaRecorder === "undefined" || typeof HTMLCanvasElement === "undefined" || typeof HTMLCanvasElement.prototype.captureStream !== "function") return null;
  return ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"].find((type) => MediaRecorder.isTypeSupported(type)) ?? null;
}

type FrameSource = { requestFrame?: () => void };

/**
 * The canvas as a video track that takes a frame when asked: through the track in Chrome and Safari, through the
 * stream in Firefox (its older form of the API). Where neither can be asked, the browser takes frames by itself at
 * `fps`, as the canvas changes.
 */
function captureFrames(canvas: HTMLCanvasElement, fps: number): { stream: MediaStream; track: MediaStreamTrack; takeFrame: () => void } {
  const asked = canvas.captureStream(0) as MediaStream & FrameSource;
  const track = asked.getVideoTracks()[0] as (MediaStreamTrack & FrameSource) | undefined;
  if (!track) throw new ExportError("This browser can’t record the picture. Try another browser.");
  if (typeof track.requestFrame === "function") return { stream: asked, track, takeFrame: () => track.requestFrame!() };
  if (typeof asked.requestFrame === "function") return { stream: asked, track, takeFrame: () => asked.requestFrame!() };
  track.stop();
  const timed = canvas.captureStream(fps);
  const own = timed.getVideoTracks()[0];
  if (!own) throw new ExportError("This browser can’t record the picture. Try another browser.");
  return { stream: timed, track: own, takeFrame: () => undefined };
}

/** Records the clip in real time; `onProgress` hears the share done, 0..1. */
export function recordVideo(request: VideoRequest, onProgress: (done: number) => void, signal?: AbortSignal): Promise<Blob> {
  const type = recorderType();
  if (!type) return Promise.reject(new ExportError("This browser can’t make videos. Chrome, Edge, Firefox and Safari can."));
  return withEngine(async (engine) => {
    const { plan, width, height } = request;
    await drawFrame(engine, request.design, frameRequest(request, 0), signal);
    const { stream, track, takeFrame } = captureFrames(engine.canvas, plan.fps);
    const bitrate = videoBitrate(request.quality, width, height, plan.fps, { vp9: true, grain: changesEveryFrame(request.design.effects) });
    const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: bitrate });
    const parts: Blob[] = [];
    recorder.ondataavailable = (event) => {
      if (event.data.size) parts.push(event.data);
    };
    const stopped = new Promise<void>((resolve, reject) => {
      recorder.onstop = () => resolve();
      recorder.onerror = () => reject(new ExportError("The recording stopped. Try again with the tab in front."));
    });
    stopped.catch(() => undefined);
    recorder.start(1000);
    const started = performance.now();
    try {
      for (let i = 0; i < plan.frames; i++) {
        signal?.throwIfAborted();
        const ahead = started + (i * 1000) / plan.fps - performance.now();
        if (ahead > 1) await wait(ahead, signal);
        // A frame already a whole frame late is skipped: drawn in a burst to catch up, the recorder would keep only
        // one of the burst anyway, and the drawing would hold up the frames after it. The last is always drawn.
        else if (-ahead > 1000 / plan.fps && i < plan.frames - 1) continue;
        if (i > 0) await drawFrame(engine, request.design, frameRequest(request, i), signal);
        takeFrame();
        onProgress((i + 1) / plan.frames);
      }
      // the last frame lasts its frame's time too
      await wait(1000 / plan.fps, signal);
    } finally {
      if (recorder.state !== "inactive") recorder.stop();
      track.stop();
    }
    await stopped;
    return new Blob(parts, { type: "video/webm" });
  });
}
