import type { BackgroundDesign } from "../renderer";
import { ExportError, canvas2d, freeCanvas, loadPart, wait } from "../../export/job";
import { drawFrame, withEngine } from "./engine";
import { type FileCredits, creditComment, withJpegComment, withPngCredits, withWebpCredits } from "../../export/metadata";
import { type DeviceLimits, type ImageFormat, type ImageLayout, type SizeOption, renderSize, stillSupersample } from "./sizes";

// Images: one picture, or a pair for one X post, from a single render. PNG is exact; JPG and WebP are lossy, so
// their pictures carry a stronger dither (lossy encoders smooth a 1-step dither away and the bands come back).
// Every file carries its credits and the design's link; a PNG also says it's sRGB.

export const IMAGE_TYPE: Record<ImageFormat, string> = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" };
export const IMAGE_EXT: Record<ImageFormat, string> = { png: "png", jpg: "jpg", webp: "webp" };
const JPG_QUALITY = 0.97;
const WEBP_QUALITY = 0.95;
/** The finished picture's dither, in 8-bit steps. */
const DITHER: Record<ImageFormat, number> = { png: 1, jpg: 2, webp: 2 };

export type ImageRequest = {
  design: BackgroundDesign;
  /** Where in the loop: the stage's moment. */
  phase: number;
  format: ImageFormat;
  layout: ImageLayout;
  size: SizeOption;
  limits: DeviceLimits;
};

/**
 * The pictures, as 2D canvases at the size chosen: one, or a pair's left and right. A mirror pair's right one is
 * the left turned over left to right; a turned pair's, turned half round; a split pair is one picture twice as
 * wide, cut in two.
 */
export function renderImages(request: ImageRequest, signal?: AbortSignal): Promise<HTMLCanvasElement[]> {
  return withEngine(async (engine) => {
    const [width, height] = renderSize(request.layout, request.size);
    const supersample = stillSupersample(width, height, request.limits);
    await drawFrame(engine, request.design, { width, height, phase: request.phase, frame: 0, supersample, dither: DITHER[request.format] }, signal);
    const { width: w, height: h } = request.size;
    const [left, g] = canvas2d(w, h);
    g.drawImage(engine.canvas, 0, 0, w, h, 0, 0, w, h);
    if (request.layout === "one") return [left];
    const [right, r] = canvas2d(w, h);
    if (request.layout === "split") r.drawImage(engine.canvas, w, 0, w, h, 0, 0, w, h);
    else {
      if (request.layout === "mirror") r.setTransform(-1, 0, 0, 1, w, 0);
      else r.setTransform(-1, 0, 0, -1, w, h);
      r.drawImage(left, 0, 0);
    }
    return [left, right];
  });
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new ExportError("This browser couldn’t save a picture this large. Choose a smaller size."))), type, quality),
  );
}

/** WebP from the bundled encoder, for a browser that can't write WebP itself (Safari writes a PNG instead). */
async function bundledWebp(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const { default: encode } = await loadPart(() => import("@jsquash/webp/encode.js"));
  const g = canvas.getContext("2d")!;
  const pixels = g.getImageData(0, 0, canvas.width, canvas.height);
  return new Uint8Array(await encode(pixels, { quality: WEBP_QUALITY * 100 }));
}

/** The picture as a file's bytes, credits and all. */
export async function encodeImage(canvas: HTMLCanvasElement, format: ImageFormat, file: FileCredits | null): Promise<Uint8Array> {
  const quality = format === "jpg" ? JPG_QUALITY : format === "webp" ? WEBP_QUALITY : undefined;
  const blob = await toBlob(canvas, IMAGE_TYPE[format], quality);
  let bytes: Uint8Array = new Uint8Array(await blob.arrayBuffer());
  if (format === "webp" && blob.type !== "image/webp") bytes = await bundledWebp(canvas);
  if (!file) return bytes;
  if (format === "png") return withPngCredits(bytes, file);
  if (format === "jpg") return withJpegComment(bytes, creditComment(file));
  return withWebpCredits(bytes, file);
}

/** Makes the image files: one, or a pair's two (named -left and -right). */
export async function makeImages(request: ImageRequest, file: FileCredits, name: (side?: "left" | "right") => string, signal?: AbortSignal): Promise<File[]> {
  const pictures = await renderImages(request, signal);
  try {
    const files: File[] = [];
    for (const [i, picture] of pictures.entries()) {
      signal?.throwIfAborted();
      const bytes = await encodeImage(picture, request.format, file);
      const side = pictures.length > 1 ? (i === 0 ? "left" : "right") : undefined;
      files.push(new File([bytes as Uint8Array<ArrayBuffer>], name(side), { type: IMAGE_TYPE[request.format] }));
    }
    return files;
  } finally {
    pictures.forEach(freeCanvas);
  }
}

/** How long Copy image waits for the clipboard before saying so. */
export const COPY_TIMEOUT_MS = 8000;

/**
 * Copies the picture to the clipboard as a PNG. The clipboard is asked at once, with the picture still to come
 * (Safari allows a copy only straight from the click), and the answer is waited for up to eight seconds.
 */
export async function copyImage(request: ImageRequest): Promise<"copied" | "timeout" | "refused"> {
  if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) return "refused";
  const png = (async () => {
    const [picture] = await renderImages({ ...request, layout: "one", format: "png" });
    try {
      return new Blob([(await encodeImage(picture, "png", null)) as Uint8Array<ArrayBuffer>], { type: "image/png" });
    } finally {
      freeCanvas(picture);
    }
  })();
  png.catch(() => undefined); // its failure is the write's
  try {
    const written = navigator.clipboard.write([new ClipboardItem({ "image/png": png })]).then(() => "copied" as const);
    return await Promise.race([written, wait(COPY_TIMEOUT_MS).then(() => "timeout" as const)]);
  } catch {
    return "refused";
  }
}
