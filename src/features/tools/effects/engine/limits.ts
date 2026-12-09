// How much a device is asked to hold, from ADR 0001 (docs/adr/0001-image-effects-gpu-in-a-worker.md): pictures are
// decoded to at most 8192 px a side on computers and 4096 on phones and tablets.

export type DeviceClass = "computer" | "handheld";

/** What the page knows about the device (a worker can't read touch points): enough to tell a phone or tablet. */
export type DeviceHints = { userAgent: string; maxTouchPoints: number; mobile?: boolean };

/** A phone or tablet: a mobile browser, or an iPad, which says it is a Mac but has a touch screen. */
export function deviceClass(hints: DeviceHints): DeviceClass {
  if (hints.mobile) return "handheld";
  if (/Android|iPhone|iPad|iPod|Mobile|Silk|Kindle/i.test(hints.userAgent)) return "handheld";
  if (/Macintosh/.test(hints.userAgent) && hints.maxTouchPoints > 1) return "handheld";
  return "computer";
}

export type Limits = {
  /** A picture is decoded to fit within this many pixels a side, and nothing is drawn larger. */
  readonly maxSide: number;
  /** A picture whose file says it has more pixels than this is refused before it is decoded. */
  readonly maxSourcePixels: number;
  /** The largest file taken (the spec: up to 40 MB). */
  readonly maxFileBytes: number;
  /** Memory the layer cache keeps finished layers in. */
  readonly cacheBytes: number;
  /**
   * Memory kept between renders in spare textures; also the largest frame after which the engine's canvas keeps its
   * buffers for the next frame (past it, it lets them go: runtime.ts, show).
   */
  readonly spareBytes: number;
};

export const MAX_FILE_BYTES = 40 * 1024 * 1024;

const SIDES: Record<DeviceClass, number> = { computer: 8192, handheld: 4096 };
// Decoding happens at the file's full size before the picture is scaled down, so a picture's own size is capped too: a
// 200-megapixel camera file would take 800 MB on a phone, which ends the tab rather than failing. 50 megapixels covers
// the default of every phone camera; computers go to 16384 × 16384.
const SOURCE: Record<DeviceClass, number> = { computer: 16384 * 16384, handheld: 50_000_000 };
const CACHE: Record<DeviceClass, number> = { computer: 320 * 2 ** 20, handheld: 128 * 2 ** 20 };
const SPARE: Record<DeviceClass, number> = { computer: 96 * 2 ** 20, handheld: 32 * 2 ** 20 };

/** The device's limits, never past what its GPU can hold. */
export function limitsFor(device: DeviceClass, gpu?: { maxTexture: number; maxRenderbuffer: number; maxViewport: readonly [number, number] }): Limits {
  const gpuSide = gpu ? Math.min(gpu.maxTexture, gpu.maxRenderbuffer, gpu.maxViewport[0], gpu.maxViewport[1]) : Infinity;
  return { maxSide: Math.min(SIDES[device], gpuSide), maxSourcePixels: SOURCE[device], maxFileBytes: MAX_FILE_BYTES, cacheBytes: CACHE[device], spareBytes: SPARE[device] };
}

/** A size scaled down, never up, to fit within maxSide a side; at least 1 × 1. */
export function fitWithin(width: number, height: number, maxSide: number): { width: number; height: number } {
  const k = Math.min(1, maxSide / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}
