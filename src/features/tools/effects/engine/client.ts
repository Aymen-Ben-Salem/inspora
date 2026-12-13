import type { GpuFacts } from "./gpu/gpu";
import type { DeviceHints, Limits } from "./limits";
import type { FrameRect } from "./framing";
import type { ClipFrame, ExportRequest, ExportResult, FromWorker, PictureResult, PictureSource, RenderJob, RenderResult, ToWorker } from "./protocol";

// The engine as the page sees it: a picture in, designs drawn, frames out as ImageBitmaps for a `bitmaprenderer`
// canvas (ticket 03: in Safari that is the fast way from a worker to the screen). Everything heavy runs in the
// worker; nothing here takes more than a moment on the page's thread.

export type EngineReady = { readonly facts: GpuFacts; readonly limits: Limits };

export type Engine = {
  /** Resolves once the engine can draw; rejects with the message to show when this device can't run it. */
  readonly ready: Promise<EngineReady>;
  /**
   * The picture to draw on (a library picture, or a file of yours), checked and decoded off the page. A render in
   * progress finishes on the picture it started with; every render asked for after this draws on the new one.
   */
  setPicture(source: PictureSource): Promise<PictureResult>;
  /**
   * Draws a design. Ask again whenever it changes: a draft while a control is dragged, `full` when it is let go. A
   * newer request drops an older full render, so it resolves as superseded.
   */
  render(job: RenderJob, onProgress?: (value: number) => void): Promise<RenderResult>;
  /**
   * An export (image files, a vector, or the zoom clip's design kept for its frames), drawn at full quality in the
   * engine's worker. A newer request or a render drops it, so use an engine of its own for exports.
   */
  exportFiles(request: ExportRequest, onProgress?: (value: number) => void): Promise<ExportResult>;
  /** A frame of the zoom clip whose design the last clip export kept: the part `view` of it, at width × height. */
  clipFrame(view: FrameRect, width: number, height: number): Promise<ClipFrame>;
  /** Lets the kept clip design go. */
  closeClip(): void;
  /** Stops the render in progress, and drops the one waiting. */
  cancel(): void;
  /** Called when the GPU context is lost (true) and when it is back (false): draw the design again then. */
  onContext(listener: (lost: boolean) => void): () => void;
  /** Called when something a frame was drawn without has come since (a late font): draw the design again. */
  onRedraw(listener: () => void): () => void;
  /** Tests only: lose the GPU context, as a hidden page can, and get it back after `after` ms. */
  loseContext(after: number): void;
  dispose(): void;
};

/** What the page knows about the device, which the worker can't read for itself. */
export function deviceHints(): DeviceHints {
  const nav = navigator as Navigator & { userAgentData?: { mobile?: boolean } };
  return { userAgent: nav.userAgent, maxTouchPoints: nav.maxTouchPoints ?? 0, mobile: nav.userAgentData?.mobile };
}

const LOST_FRAME = "This browser couldn’t show the design, perhaps for lack of memory. Try a smaller size, or close other tabs.";

/**
 * A render as the page gets it. Safari sends null, with no error, in place of a bitmap it couldn't send (WebKit's
 * ImageBitmap::detach, when it can't serialize the bitmap's image buffer, as on GitHub's virtual Macs). A render done
 * with no frame to show is a failure; a failure's still lost that way is none.
 */
function arrived(result: RenderResult): RenderResult {
  if (result.status === "done" && !result.bitmap) return { status: "failed", message: LOST_FRAME };
  if (result.status === "failed" && "still" in result && !result.still) return { status: "failed", message: result.message };
  return result;
}

/** `media`: the media storage's address, where the text fonts are; without it, text is set in the device's fonts. */
export function createEngine(spawn: () => Worker, hints: DeviceHints = deviceHints(), options: { media?: string } = {}): Engine {
  const worker = spawn();
  const pictures = new Map<number, (result: PictureResult) => void>();
  const renders = new Map<number, { resolve: (result: RenderResult) => void; onProgress?: (value: number) => void }>();
  const exports = new Map<number, { resolve: (result: ExportResult) => void; onProgress?: (value: number) => void }>();
  const frames = new Map<number, (frame: ClipFrame) => void>();
  const listeners = new Set<(lost: boolean) => void>();
  const redraws = new Set<() => void>();
  let next = 1;
  let stopped = "";
  let settleReady: { resolve: (ready: EngineReady) => void; reject: (error: Error) => void };
  const ready = new Promise<EngineReady>((resolve, reject) => (settleReady = { resolve, reject }));
  ready.catch(() => {}); // a caller that never waits on it still gets the message from each render

  const post = (message: ToWorker) => worker.postMessage(message);
  const fail = (message: string) => {
    stopped = message;
    settleReady.reject(new Error(message));
    for (const [, r] of renders) r.resolve({ status: "failed", message });
    for (const [, resolve] of pictures) resolve({ ok: false, code: "unloadable", message });
    for (const [, e] of exports) e.resolve({ status: "failed", message });
    for (const [, resolve] of frames) resolve({ bitmap: null, message });
    renders.clear();
    pictures.clear();
    exports.clear();
    frames.clear();
  };

  worker.onmessage = (event: MessageEvent<FromWorker>) => {
    const m = event.data;
    switch (m.type) {
      case "ready":
        return settleReady.resolve({ facts: m.facts, limits: m.limits });
      case "unsupported":
        return fail(m.message);
      case "picture":
        pictures.get(m.id)?.(m.result);
        return pictures.delete(m.id);
      case "progress":
        return (renders.get(m.id) ?? exports.get(m.id))?.onProgress?.(m.value);
      case "exported":
        exports.get(m.id)?.resolve(m.result);
        return exports.delete(m.id);
      case "clip-frame":
        // Safari can send null in place of a bitmap it couldn't pass between threads
        frames.get(m.id)?.(m.frame.bitmap || "message" in m.frame ? m.frame : { bitmap: null, message: LOST_FRAME });
        return frames.delete(m.id);
      case "rendered":
        renders.get(m.id)?.resolve(arrived(m.result));
        return renders.delete(m.id);
      case "context":
        for (const listener of listeners) listener(m.lost);
        return;
      case "redraw":
        for (const listener of redraws) listener();
    }
  };
  worker.onerror = (event) => {
    event.preventDefault();
    fail("Image Effects stopped working. Reload the page to start it again.");
  };
  post({ type: "init", hints, media: options.media ?? "" });

  return {
    ready,
    setPicture(source) {
      if (stopped) return Promise.resolve({ ok: false, code: "unloadable", message: stopped });
      const id = next++;
      return new Promise((resolve) => {
        pictures.set(id, resolve);
        post({ type: "picture", id, source });
      });
    },
    render(job, onProgress) {
      if (stopped) return Promise.resolve({ status: "failed", message: stopped });
      const id = next++;
      return new Promise((resolve) => {
        renders.set(id, { resolve, onProgress });
        post({ type: "render", id, job });
      });
    },
    exportFiles(request, onProgress) {
      if (stopped) return Promise.resolve({ status: "failed", message: stopped });
      const id = next++;
      return new Promise((resolve) => {
        exports.set(id, { resolve, onProgress });
        post({ type: "export", id, request });
      });
    },
    clipFrame(view, width, height) {
      if (stopped) return Promise.resolve({ bitmap: null, message: stopped });
      const id = next++;
      return new Promise((resolve) => {
        frames.set(id, resolve);
        post({ type: "clip-frame", id, view, width, height });
      });
    },
    closeClip: () => post({ type: "clip-close" }),
    cancel: () => post({ type: "cancel" }),
    onContext(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onRedraw(listener) {
      redraws.add(listener);
      return () => redraws.delete(listener);
    },
    loseContext: (after) => post({ type: "lose-context", restoreAfter: after }),
    dispose() {
      fail("Image Effects was closed.");
      worker.terminate();
    },
  };
}

/** Shows a frame in a canvas set up for it (`bitmaprenderer`), at the frame's size; the bitmap is used up. */
export function showFrame(canvas: HTMLCanvasElement, bitmap: ImageBitmap) {
  if (canvas.width !== bitmap.width) canvas.width = bitmap.width;
  if (canvas.height !== bitmap.height) canvas.height = bitmap.height;
  const context = canvas.getContext("bitmaprenderer");
  if (context) context.transferFromImageBitmap(bitmap);
  else bitmap.close();
}
