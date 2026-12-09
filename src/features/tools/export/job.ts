// What every export runs on, whichever tool makes it: failures in words for the person exporting, cancelling,
// parts of the exporter that download on first use, waits and turns given back to the page between frames, and 2D
// canvases whose memory goes as soon as they're done with.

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

/** A phone or tablet: touch first, no hover. */
export function isTouchDevice(): boolean {
  return typeof matchMedia === "function" && matchMedia("(hover: none) and (pointer: coarse)").matches;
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
