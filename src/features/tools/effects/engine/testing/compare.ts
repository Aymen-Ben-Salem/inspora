import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import sharp from "sharp";

// Stored results: a render's pixels kept as a PNG beside the tests and compared within a small tolerance (the tests
// run on SwiftShader, the same on any machine; the tolerance absorbs a new Chromium's rounding). UPDATE_RESULTS=1
// writes them again; a missing one is written and the test passes, so look at a new one before committing it.

export type Rgba = { readonly width: number; readonly height: number; readonly data: Uint8Array };

/** How far two pictures of one size are apart: the mean difference a channel (0..255), and the share of pixels off by more than 24 in some channel. */
export function difference(a: Rgba, b: Rgba): { mean: number; off: number } {
  if (a.width !== b.width || a.height !== b.height) return { mean: 255, off: 1 };
  let sum = 0, off = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    let worst = 0;
    for (let c = 0; c < 3; c++) {
      const d = Math.abs(a.data[i + c] - b.data[i + c]);
      sum += d;
      worst = Math.max(worst, d);
    }
    if (worst > 24) off++;
  }
  const n = a.data.length / 4;
  return { mean: sum / (n * 3), off: off / n };
}

export async function readPng(path: string): Promise<Rgba> {
  const { data, info } = await sharp(path).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data: new Uint8Array(data) };
}

export async function writePng(path: string, picture: Rgba) {
  mkdirSync(dirname(path), { recursive: true });
  await sharp(Buffer.from(picture.data), { raw: { width: picture.width, height: picture.height, channels: 4 } }).png().toFile(path);
}

/** The stored result for `path`, written from `actual` when asked to or when there is none yet. */
export async function stored(path: string, actual: Rgba): Promise<Rgba> {
  if (process.env.UPDATE_RESULTS || !existsSync(path)) {
    await writePng(path, actual);
    return actual;
  }
  return readPng(path);
}

/**
 * The share of a draft's pixels that lie, within `tolerance` a channel, between the darkest and lightest of the four
 * pixels of the full render they stand for: a draft laid out at the full size picks one of them on a hard edge and
 * blends them on a smooth one; a draft laid out at its own size puts marks where the full render has none.
 */
export function draftMatch(draft: Rgba, full: Rgba, tolerance = 24): number {
  let match = 0;
  for (let y = 0; y < draft.height; y++) {
    for (let x = 0; x < draft.width; x++) {
      const d = (y * draft.width + x) * 4;
      let inside = true;
      for (let c = 0; c < 3 && inside; c++) {
        let lo = 255, hi = 0;
        for (let dy = 0; dy < 2; dy++) {
          for (let dx = 0; dx < 2; dx++) {
            const v = full.data[((2 * y + dy) * full.width + 2 * x + dx) * 4 + c];
            lo = Math.min(lo, v);
            hi = Math.max(hi, v);
          }
        }
        inside = draft.data[d + c] >= lo - tolerance && draft.data[d + c] <= hi + tolerance;
      }
      if (inside) match++;
    }
  }
  return match / (draft.width * draft.height);
}
