import { MAX_SHARE_IMAGE_BYTES, SHARE_IMAGE } from "../../shares/limits";
import type { BackgroundDesign } from "../renderer";
import { ExportError, canvas2d, freeCanvas } from "../../export/job";
import { drawFrame, withEngine } from "./engine";

// A short link's preview: the design's first loop frame at 1200×630, as a JPEG small enough for the server to take.
// Drawn on the export canvas like an image export, so the stage keeps playing meanwhile.

const QUALITIES = [0.86, 0.76, 0.64, 0.5];

function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
}

export async function sharePreview(design: BackgroundDesign, signal?: AbortSignal): Promise<Blob> {
  const { width, height } = SHARE_IMAGE;
  const picture = await withEngine(async (engine) => {
    await drawFrame(engine, design, { width, height, phase: 0, frame: 0, supersample: 1, dither: 2 }, signal);
    const [canvas, g] = canvas2d(width, height);
    g.drawImage(engine.canvas, 0, 0, width, height, 0, 0, width, height);
    return canvas;
  });
  try {
    for (const quality of QUALITIES) {
      signal?.throwIfAborted();
      const jpeg = await toJpeg(picture, quality);
      if (jpeg && jpeg.type === "image/jpeg" && jpeg.size <= MAX_SHARE_IMAGE_BYTES) return jpeg;
    }
    throw new ExportError("The link’s preview couldn’t be made small enough.");
  } finally {
    freeCanvas(picture);
  }
}
