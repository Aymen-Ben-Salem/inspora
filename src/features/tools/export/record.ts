import { ExportError, wait } from "./job";

// Where WebCodecs is missing, a WebM is recorded from a canvas in real time: each frame is drawn when its moment
// comes and handed to the browser's recorder, so the clip takes as long to make as it lasts (30 fps, long side at
// most 2560, so an ordinary computer keeps up). The tab has to stay open while it records. The tool draws the frames.

/** The frame rate and the longest side a recording is made at. */
export const RECORD_FPS = 30;
export const RECORD_LONG_SIDE = 2560;

/** The recorder's WebM type here, or null where the browser can't record a canvas. */
export function recorderType(): string | null {
  if (typeof MediaRecorder === "undefined" || typeof HTMLCanvasElement === "undefined" || typeof HTMLCanvasElement.prototype.captureStream !== "function") return null;
  return ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"].find((type) => MediaRecorder.isTypeSupported(type)) ?? null;
}

type FrameRequester = { requestFrame?: () => void };

/**
 * The canvas as a video track that takes a frame when asked: through the track in Chrome and Safari, through the
 * stream in Firefox (its older form of the API). Where neither can be asked, the browser takes frames by itself at
 * `fps`, as the canvas changes.
 */
function captureFrames(canvas: HTMLCanvasElement, fps: number): { stream: MediaStream; track: MediaStreamTrack; takeFrame: () => void } {
  const asked = canvas.captureStream(0) as MediaStream & FrameRequester;
  const track = asked.getVideoTracks()[0] as (MediaStreamTrack & FrameRequester) | undefined;
  if (!track) throw new ExportError("This browser can’t record the picture. Try another browser.");
  if (typeof track.requestFrame === "function") return { stream: asked, track, takeFrame: () => track.requestFrame!() };
  if (typeof asked.requestFrame === "function") return { stream: asked, track, takeFrame: () => asked.requestFrame!() };
  track.stop();
  const timed = canvas.captureStream(fps);
  const own = timed.getVideoTracks()[0];
  if (!own) throw new ExportError("This browser can’t record the picture. Try another browser.");
  return { stream: timed, track: own, takeFrame: () => undefined };
}

/**
 * Records `frames` frames from `canvas` at `fps` in real time: `draw(i)` puts frame i on the canvas (frame 0 is drawn
 * before the recorder starts); `onProgress` hears the share done, 0..1.
 */
export async function recordCanvas(
  canvas: HTMLCanvasElement,
  clip: { fps: number; frames: number; bitrate: number },
  draw: (index: number) => Promise<void>,
  onProgress: (done: number) => void,
  signal?: AbortSignal,
): Promise<Blob> {
  const type = recorderType();
  if (!type) throw new ExportError("This browser can’t make videos. Chrome, Edge, Firefox and Safari can.");
  const { fps, frames } = clip;
  await draw(0);
  const { stream, track, takeFrame } = captureFrames(canvas, fps);
  const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: clip.bitrate });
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
    for (let i = 0; i < frames; i++) {
      signal?.throwIfAborted();
      const ahead = started + (i * 1000) / fps - performance.now();
      if (ahead > 1) await wait(ahead, signal);
      // A frame already a whole frame late is skipped: drawn in a burst to catch up, the recorder would keep only
      // one of the burst anyway, and the drawing would hold up the frames after it. The last is always drawn.
      else if (-ahead > 1000 / fps && i < frames - 1) continue;
      if (i > 0) await draw(i);
      takeFrame();
      onProgress((i + 1) / frames);
    }
    // the last frame lasts its frame's time too
    await wait(1000 / fps, signal);
  } finally {
    if (recorder.state !== "inactive") recorder.stop();
    track.stop();
  }
  await stopped;
  return new Blob(parts, { type: "video/webm" });
}
