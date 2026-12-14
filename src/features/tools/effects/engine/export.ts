import { creditComment, type FileCredits, withJpegComment, withPngCredits, withWebpCredits } from "../../export/metadata";
import { RenderError } from "./errors";

// What an export makes of a finished render, in the engine's worker so the page never waits on it (Image Effects
// ticket 15): the parts of a Split for X cut from one strip,
// each encoded with the browser's own encoder (WebP with a bundled one where the browser writes PNG for it, as
// Safari does) and given its credits. Everything here runs on 2D OffscreenCanvases; each is emptied once done with,
// so a 4K export's memory goes as soon as it can.

export type ImageFormat = "png" | "jpg" | "webp";

export const IMAGE_TYPE: Record<ImageFormat, string> = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" };
const QUALITY: Record<ImageFormat, number | undefined> = { png: undefined, jpg: 0.97, webp: 0.95 };

/** An image export: its format, the parts to cut, and the credits each file carries. */
export type ImageExport = {
  readonly format: ImageFormat;
  /** Split for X: the parts' size and where each starts across the strip; null for one picture. */
  readonly parts: { readonly width: number; readonly height: number; readonly lefts: readonly number[] } | null;
  /** Null for a copy to the clipboard, which carries none. */
  readonly credits: FileCredits | null;
};

export type ExportedFile = { readonly bytes: Uint8Array; readonly width: number; readonly height: number };

const NO_ROOM = "This browser ran out of room for a picture this large. Choose a smaller size.";

function canvas2d(width: number, height: number): [OffscreenCanvas, OffscreenCanvasRenderingContext2D] {
  const canvas = new OffscreenCanvas(width, height);
  const g = canvas.getContext("2d", { alpha: false });
  if (!g) throw new RenderError(NO_ROOM);
  return [canvas, g];
}

/** Gives a canvas's memory back at once (Safari holds it until the canvas is collected otherwise). */
const free = (canvas: OffscreenCanvas) => void (canvas.width = canvas.height = 0);

/** WebP from the bundled encoder, for a browser that writes PNG when asked for WebP (Safari). */
async function bundledWebp(canvas: OffscreenCanvas): Promise<Uint8Array> {
  let encode: (data: ImageData, options: { quality: number }) => Promise<ArrayBuffer>;
  try {
    ({ default: encode } = await import("@jsquash/webp/encode.js"));
  } catch (error) {
    console.error(error);
    throw new RenderError("Part of the exporter didn’t download. Check the connection and try again.");
  }
  const pixels = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
  try {
    return new Uint8Array(await encode(pixels, { quality: QUALITY.webp! * 100 }));
  } catch (error) {
    // its code (WebAssembly) didn't load, or the picture was too large for it
    console.error(error);
    throw new RenderError("This browser couldn’t make the WebP. Try again, or choose PNG or JPG.");
  }
}

/** The picture as a file's bytes, credits and all. */
export async function encodeImage(canvas: OffscreenCanvas, format: ImageFormat, credits: FileCredits | null): Promise<Uint8Array> {
  let blob: Blob | null;
  try {
    blob = await canvas.convertToBlob({ type: IMAGE_TYPE[format], quality: QUALITY[format] });
  } catch {
    blob = null;
  }
  // Safari can answer with nothing for a canvas it couldn't hold
  if (!blob || !blob.size) throw new RenderError("This browser couldn’t save a picture this large. Choose a smaller size.");
  let bytes: Uint8Array = new Uint8Array(await blob.arrayBuffer());
  if (format === "webp" && blob.type !== "image/webp") bytes = await bundledWebp(canvas);
  if (!credits) return bytes;
  if (format === "png") return withPngCredits(bytes, credits);
  if (format === "jpg") return withJpegComment(bytes, creditComment(credits));
  return withWebpCredits(bytes, credits);
}

/** The export's files from the finished render (`after`), the full strip's size. The bitmap is the caller's to close. */
export async function exportFiles(after: ImageBitmap, spec: ImageExport, checkpoint: () => Promise<void>): Promise<ExportedFile[]> {
  const { width, height } = after;
  const [canvas, g] = canvas2d(width, height);
  try {
    g.drawImage(after, 0, 0);
    if (!spec.parts) return [{ bytes: await encodeImage(canvas, spec.format, spec.credits), width, height }];
    const files: ExportedFile[] = [];
    for (const left of spec.parts.lefts) {
      await checkpoint();
      const { width: w, height: h } = spec.parts;
      const [part, p] = canvas2d(w, h);
      try {
        p.drawImage(canvas, left, 0, w, h, 0, 0, w, h);
        files.push({ bytes: await encodeImage(part, spec.format, spec.credits), width: w, height: h });
      } finally {
        free(part);
      }
    }
    return files;
  } finally {
    free(canvas);
  }
}
