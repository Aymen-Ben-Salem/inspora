import type { Limits } from "./limits";

// A picture's file checked before any memory is set aside for it: its type from its first bytes (never its name), and
// its size from its header. Runs in the engine's worker; pure, so the tests read real files' headers.

export type PictureType = "png" | "jpeg" | "webp" | "gif" | "avif";
export type PictureHeader = { readonly type: PictureType; readonly width: number; readonly height: number };

export type PictureProblem = { readonly code: "unsupported" | "broken" | "file-too-large" | "too-many-pixels"; readonly message: string };

const be16 = (b: Uint8Array, i: number) => (b[i] << 8) | b[i + 1];
const be32 = (b: Uint8Array, i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const le16 = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);
const le24 = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
const ascii = (b: Uint8Array, i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n));
const sized = (type: PictureType, width: number, height: number): PictureHeader | null => (width > 0 && height > 0 ? { type, width, height } : null);

/** The file's kind, from its first bytes, or null when it is none of the five we open. */
export function pictureType(b: Uint8Array): PictureType | null {
  if (b.length >= 8 && b[0] === 0x89 && ascii(b, 1, 3) === "PNG") return "png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b.length >= 12 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") return "webp";
  if (b.length >= 6 && (ascii(b, 0, 6) === "GIF87a" || ascii(b, 0, 6) === "GIF89a")) return "gif";
  if (b.length >= 12 && ascii(b, 4, 4) === "ftyp") {
    const size = Math.min(b.length, be32(b, 0));
    for (let i = 8; i + 4 <= size; i += 4) if (["avif", "avis"].includes(ascii(b, i, 4))) return "avif"; // the major brand, then the compatible ones
  }
  return null;
}

function jpegSize(b: Uint8Array): PictureHeader | null {
  let p = 2;
  while (p + 4 <= b.length) {
    if (b[p] !== 0xff) return null;
    const m = b[p + 1];
    if (m === 0xff) { p++; continue; } // fill bytes
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { p += 2; continue; } // markers without a length
    if (m === 0xd9 || m === 0xda) return null; // the image ended, or its data began, before its size
    const length = be16(b, p + 2);
    if (length < 2) return null;
    // SOF0–SOF15 carry the size, except DHT (C4), JPG (C8) and DAC (CC)
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return p + 9 <= b.length ? sized("jpeg", be16(b, p + 7), be16(b, p + 5)) : null;
    p += 2 + length;
  }
  return null;
}

function webpSize(b: Uint8Array): PictureHeader | null {
  if (b.length < 30) return null;
  const chunk = ascii(b, 12, 4);
  if (chunk === "VP8 ") return b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a ? sized("webp", le16(b, 26) & 0x3fff, le16(b, 28) & 0x3fff) : null;
  if (chunk === "VP8L") {
    if (b[20] !== 0x2f) return null;
    const bits = (b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24)) >>> 0;
    return sized("webp", (bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
  }
  if (chunk === "VP8X") return sized("webp", le24(b, 24) + 1, le24(b, 27) + 1);
  return null;
}

/** AVIF: the largest image size ('ispe') in the file's boxes, so a grid or a thumbnail never hides the real size. */
function avifSize(b: Uint8Array): PictureHeader | null {
  let width = 0, height = 0;
  const walk = (start: number, end: number, depth: number) => {
    for (let p = start; p + 8 <= end; ) {
      let size = be32(b, p);
      const type = ascii(b, p + 4, 4);
      let head = 8;
      if (size === 1) { // a 64-bit size: only the low half can be real in a file under 4 GB
        if (p + 16 > end) return;
        size = be32(b, p + 12);
        head = 16;
      } else if (size === 0) size = end - p;
      if (size < head || p + size > end) return;
      if (type === "ispe" && size >= head + 12) {
        const w = be32(b, p + head + 4), h = be32(b, p + head + 8);
        if (w * h > width * height) { width = w; height = h; }
      } else if (depth < 4 && (type === "meta" || type === "iprp" || type === "ipco")) {
        walk(p + head + (type === "meta" ? 4 : 0), p + size, depth + 1); // 'meta' is a full box: version and flags first
      }
      p += size;
    }
  };
  walk(0, b.length, 0);
  return sized("avif", width, height);
}

/**
 * GIF: the larger of its logical screen and its first frame's extent, which browsers decode to. The screen alone can
 * say 1 × 1 over a 20000 × 20000 frame. Walks past the global colour table and any extension blocks to the first
 * Image Descriptor; null when the file ends or breaks before it.
 */
function gifSize(b: Uint8Array): PictureHeader | null {
  if (b.length < 13) return null;
  let p = 13;
  if (b[10] & 0x80) p += 3 * 2 ** ((b[10] & 0x07) + 1); // the global colour table
  while (p < b.length) {
    const block = b[p];
    if (block === 0x2c) { // the Image Descriptor: left, top, width, height
      if (p + 9 > b.length) return null;
      return sized("gif", Math.max(le16(b, 6), le16(b, p + 1) + le16(b, p + 5)), Math.max(le16(b, 8), le16(b, p + 3) + le16(b, p + 7)));
    }
    if (block !== 0x21) return null; // the trailer (no frame), or not a block at all
    p += 2; // the introducer and the extension's label, then its sub-blocks, each led by its length, up to an empty one
    for (;;) {
      if (p >= b.length) return null;
      const length = b[p];
      p += 1 + length;
      if (length === 0) break;
    }
  }
  return null;
}

/** The file's type and size in pixels, from its header; null when it is not a picture we open or the header is broken. */
export function readPictureHeader(b: Uint8Array): PictureHeader | null {
  switch (pictureType(b)) {
    case "png":
      return b.length >= 24 && ascii(b, 12, 4) === "IHDR" ? sized("png", be32(b, 16), be32(b, 20)) : null;
    case "gif":
      return gifSize(b);
    case "jpeg":
      return jpegSize(b);
    case "webp":
      return webpSize(b);
    case "avif":
      return avifSize(b);
    default:
      return null;
  }
}

const megapixels = (n: number) => `${Math.round(n / 1e6)} megapixels`;

/** Why a file can't be opened on this device, or null when it can. Messages are for the person who chose the file. */
export function checkPicture(bytes: Uint8Array, limits: Pick<Limits, "maxFileBytes" | "maxSourcePixels">): PictureProblem | null {
  const large = fileTooLarge(bytes.length, limits);
  if (large) return large;
  if (!pictureType(bytes)) return { code: "unsupported", message: "This file isn’t a picture the tool opens. Use a PNG, JPEG, WebP, GIF or AVIF." };
  const header = readPictureHeader(bytes);
  if (!header) return BROKEN;
  if (header.width * header.height > limits.maxSourcePixels) return { code: "too-many-pixels", message: `This picture is too large for this device: over ${megapixels(limits.maxSourcePixels)}. Use a smaller copy.` };
  return null;
}

/** A file over the size limit, which is checked before the file is read. */
export function fileTooLarge(size: number, limits: Pick<Limits, "maxFileBytes">): PictureProblem | null {
  return size > limits.maxFileBytes ? { code: "file-too-large", message: `This picture is over ${Math.round(limits.maxFileBytes / 2 ** 20)} MB. Use a smaller copy.` } : null;
}

/** The answer when a file passes its checks but can't be decoded. */
export const BROKEN: PictureProblem = { code: "broken", message: "This picture couldn’t be read. The file may be damaged." };

/**
 * How long a picture's download may take before it is given up: 20 s, or 60 s on a 2G or 3G connection, as in his
 * build. A stalled connection otherwise leaves the stage loading for good.
 */
export const pictureTimeout = (effectiveType?: string) => (effectiveType && /(^|-)[23]g$/.test(effectiveType) ? 60_000 : 20_000);

/** What a download that didn't come says, by why. */
export const FETCH_FAILED = {
  offline: "You’re offline. Connect and try again.",
  slow: "This picture took too long to load. Check the connection and try again.",
  failed: "This picture couldn’t be loaded. Check the connection and try again.",
} as const;

/**
 * A picture fetched from an address (a library picture), asked for once more when the first try fails or runs past
 * `timeout`; an answer that isn't a picture's (a 404) is not asked for again. Rejects with one of FETCH_FAILED's lines.
 */
export async function fetchPicture(url: string, options: { timeout: number; online?: () => boolean; get?: typeof fetch }): Promise<Blob> {
  const get = options.get ?? fetch;
  const online = options.online ?? (() => true);
  let slow = false;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!online()) throw new Error(FETCH_FAILED.offline);
    try {
      const response = await get(url, { signal: AbortSignal.timeout(options.timeout) });
      if (!response.ok) throw new Error(FETCH_FAILED.failed); // the address answered: trying again won't change it
      return await response.blob();
    } catch (error) {
      if (error instanceof Error && error.message === FETCH_FAILED.failed) throw error;
      slow = error instanceof DOMException && error.name === "TimeoutError";
    }
  }
  throw new Error(!online() ? FETCH_FAILED.offline : slow ? FETCH_FAILED.slow : FETCH_FAILED.failed);
}
