import { BackgroundRenderer, SITE_CATALOG, supportsWebGL2, type BackgroundDesign, type FrameRequest } from "../renderer";
import { DEFAULT_LIMITS, type DeviceLimits } from "./sizes";

// Exports draw on a canvas of their own, never the stage's: the stage keeps its size and its place in the loop
// while a file is made at another size. One hidden canvas and its renderer serve every export and every size
// estimate, one job at a time; after each job its large pictures are freed.

/** An export that can't be made, with words for the person making it. */
export class ExportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExportError";
  }
}

/** Whether an error is the export being cancelled. */
export const isCancel = (error: unknown) => (error instanceof DOMException || error instanceof Error) && error.name === "AbortError";

/** Said when a part of the exporter that downloads on first use (a muxer, an encoder) couldn't be fetched. */
export const PART_FAILED = "Part of the exporter didn’t download. Check the connection and try again.";

/** Loads a part of the exporter that downloads on first use; a failed download says so, rather than a general failure. */
export async function loadPart<T>(load: () => Promise<T>): Promise<T> {
  try {
    return await load();
  } catch (error) {
    console.error(error);
    throw new ExportError(PART_FAILED);
  }
}

export type Engine = { canvas: HTMLCanvasElement; renderer: BackgroundRenderer };

let shared: Engine | null = null;
let queue: Promise<unknown> = Promise.resolve();

/** A phone or tablet: touch first, no hover. */
export function isTouchDevice(): boolean {
  return typeof matchMedia === "function" && matchMedia("(hover: none) and (pointer: coarse)").matches;
}

function engine(): Engine {
  if (shared && !shared.renderer.lost) return shared;
  if (!supportsWebGL2()) throw new ExportError("This browser can’t draw the backgrounds, so there’s nothing to export here.");
  if (shared) {
    // a context lost for good can't come back on its canvas: start again on a new one
    shared.renderer.release();
    shared = null;
  }
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const renderer = BackgroundRenderer.create(canvas, { catalog: SITE_CATALOG, preserveDrawingBuffer: true });
  if (!renderer) throw new ExportError("The graphics card wouldn’t draw here. Close other tabs that use 3D and try again.");
  shared = { canvas, renderer };
  return shared;
}

/** What this device can make: its GPU's largest side, and smaller pictures on a phone or tablet. */
export function deviceLimits(): DeviceLimits {
  const touch = isTouchDevice();
  let maxSide = DEFAULT_LIMITS.maxSide;
  try {
    maxSide = Math.min(16384, engine().renderer.maxSide);
  } catch {
    // no WebGL2: the panel says so; the sizes stay as they are
  }
  return { maxSide, maxPixels: touch ? 16.7e6 : DEFAULT_LIMITS.maxPixels, touch };
}

/**
 * Runs `job` with the export canvas once the jobs before it are done. Afterwards the renderer's large pictures are
 * freed and the canvas shrinks, so an export's memory goes with it.
 */
export function withEngine<T>(job: (engine: Engine) => Promise<T>): Promise<T> {
  const run = queue.then(async () => {
    const current = engine();
    try {
      return await job(current);
    } finally {
      current.renderer.trim();
      current.canvas.width = 1;
      current.canvas.height = 1;
    }
  });
  queue = run.catch(() => undefined);
  return run;
}

export const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal!.reason);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });

/**
 * Lets the page catch up between frames: the panel's progress renders and paints, and clicks are answered. A message
 * rather than a timer, which a background tab slows; and not scheduler.yield(), whose continuation goes ahead of
 * ordinary tasks, React's renders among them, so a GIF's progress stood at 0% until the file was done.
 */
export function yieldToPage(): Promise<void> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(null);
  });
}

/** How long a design may take to get ready (its programs link, the ASCII font loads) or a lost GPU to come back. */
const READY_MS = 30_000;

/**
 * Draws one frame on the export canvas, waiting while the design's programs link. Fails when the design can't be
 * drawn, or when the browser made the canvas smaller than asked (a size beyond what it can hold).
 */
export async function drawFrame({ renderer }: Engine, design: BackgroundDesign, request: FrameRequest, signal?: AbortSignal): Promise<void> {
  const started = performance.now();
  for (;;) {
    signal?.throwIfAborted();
    const result = renderer.draw(design, request);
    if (result === "drawn") break;
    if (result === "failed") throw new ExportError("This design couldn’t be drawn here.");
    if (performance.now() - started > READY_MS) {
      throw new ExportError(result === "lost" ? "The graphics card stopped drawing. Try again in a moment." : "The design took too long to get ready. Try again.");
    }
    await wait(result === "lost" ? 100 : 16, signal);
  }
  const [width, height] = renderer.drawingSize;
  if (width !== Math.round(request.width) || height !== Math.round(request.height)) {
    throw new ExportError(`This browser can’t make a picture of ${Math.round(request.width)} × ${Math.round(request.height)}. Choose a smaller size.`);
  }
}

/** A 2D canvas of this size. */
export function canvas2d(width: number, height: number, options?: CanvasRenderingContext2DSettings): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext("2d", { alpha: false, ...options });
  if (!g) throw new ExportError("This browser ran out of room for the picture. Choose a smaller size.");
  return [canvas, g];
}

/** Gives a canvas's memory back at once (Safari holds it until the canvas is collected otherwise). */
export function freeCanvas(canvas: HTMLCanvasElement) {
  canvas.width = 0;
  canvas.height = 0;
}

let reader: [HTMLCanvasElement, CanvasRenderingContext2D] | null = null;

/** The export canvas's pixels, read back (RGBA). */
export function readPixels({ canvas }: Engine): Uint8ClampedArray {
  const { width, height } = canvas;
  if (!reader || reader[0].width !== width || reader[0].height !== height) {
    if (reader) freeCanvas(reader[0]);
    reader = canvas2d(width, height, { willReadFrequently: true });
  }
  const g = reader[1];
  g.drawImage(canvas, 0, 0);
  return g.getImageData(0, 0, width, height).data;
}

/** Lets the read-back canvas go once a GIF is done. */
export function releaseReader() {
  if (reader) freeCanvas(reader[0]);
  reader = null;
}
