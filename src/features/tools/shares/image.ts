import sharp from "sharp";
import { MAX_SHARE_IMAGE_BYTES, SHARE_IMAGE } from "./limits";

// A short link's preview picture: what X, WhatsApp and Slack show. The editor draws it (the design's first loop
// frame at 1200×630) and sends it as a JPEG; the server reads it as hostile: a real JPEG of exactly that size,
// small enough, decoded in full, then written again by the server, so nothing but the picture is ever stored.

const QUALITIES = [82, 72, 62] as const;

const startsLikeJpeg = (bytes: Uint8Array) => bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;

/** The preview as stored (the server's JPEG of the same pixels), or null when the upload isn't a fitting JPEG. */
export async function sharePreviewJpeg(bytes: Uint8Array): Promise<Buffer | null> {
  if (!bytes.length || bytes.length > MAX_SHARE_IMAGE_BYTES || !startsLikeJpeg(bytes)) return null;
  const pixels = SHARE_IMAGE.width * SHARE_IMAGE.height;
  try {
    const image = sharp(bytes, { limitInputPixels: pixels, failOn: "error", pages: 1 });
    const metadata = await image.metadata();
    if (metadata.format !== "jpeg" || metadata.width !== SHARE_IMAGE.width || metadata.height !== SHARE_IMAGE.height) return null;
    // Decoding the whole stream proves it is a picture; the server's encoding carries nothing else from the upload.
    const { data, info } = await image.removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
    if (info.width !== SHARE_IMAGE.width || info.height !== SHARE_IMAGE.height || info.channels !== 3) return null;
    for (const quality of QUALITIES) {
      const jpeg = await sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } }).jpeg({ quality, mozjpeg: true }).toBuffer();
      if (jpeg.length <= MAX_SHARE_IMAGE_BYTES) return jpeg;
    }
    return null;
  } catch {
    return null;
  }
}
