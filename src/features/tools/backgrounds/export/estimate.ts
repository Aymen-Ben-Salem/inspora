import { canvas2d, freeCanvas } from "../../export/job";
import { type ImageRequest, encodeImage, renderImages } from "./image";

// How big an image comes out, measured rather than guessed: the picture is drawn at its size and encoded whole
// when it's small; a large one is encoded as four crops from across it, and the bytes a pixel scaled up.

const WHOLE_PIXELS = 1.2e6;
const CROP = 512;
/** The credits and the sRGB tag a file carries, about. */
const CREDIT_BYTES = 400;

/** About how many bytes each image of the export has. */
export async function sampleImage(request: ImageRequest, signal?: AbortSignal): Promise<number> {
  const pictures = await renderImages(request, signal);
  try {
    const picture = pictures[0];
    const { width, height } = picture;
    if (width * height <= WHOLE_PIXELS) return (await encodeImage(picture, request.format, null)).length + CREDIT_BYTES;
    let bytes = 0;
    let pixels = 0;
    for (const [fx, fy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]] as const) {
      signal?.throwIfAborted();
      const w = Math.min(CROP, width);
      const h = Math.min(CROP, height);
      const x = Math.max(0, Math.min(width - w, Math.round(fx * width - w / 2)));
      const y = Math.max(0, Math.min(height - h, Math.round(fy * height - h / 2)));
      const [crop, g] = canvas2d(w, h);
      try {
        g.drawImage(picture, x, y, w, h, 0, 0, w, h);
        bytes += (await encodeImage(crop, request.format, null)).length;
        pixels += w * h;
      } finally {
        freeCanvas(crop);
      }
    }
    return Math.round((bytes / pixels) * width * height) + CREDIT_BYTES;
  } finally {
    pictures.forEach(freeCanvas);
  }
}
