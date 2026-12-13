import type { FrameRect } from "../engine/framing";

// The zoom clip's camera (his `filmPath`, `filmView` and `detailCentre`, app.js at dd71277, rewritten): the design is
// drawn once, larger, and the camera moves over it, in, out, or in and back out, toward a box on the stage that says
// where it ends and how far it goes. Pure, so the stage's preview, the export and the tests share it.

export type ZoomMove = "in" | "out" | "inout";
export const ZOOM_MOVES: readonly (readonly [ZoomMove, string])[] = [["in", "In"], ["out", "Out"], ["inout", "In and out"]];
export const ZOOM_MIN = 1.5;
export const ZOOM_MAX = 4;
/** The zoom a box starts at. */
const ZOOM_START = 2.5;
export const CLIP_FPS = 60;
export const CLIP_SECONDS = { min: 5, max: 60, start: 8 } as const;

/**
 * Where the camera ends: the box's top left corner and its width, as shares of the frame. The box has the frame's
 * shape, so its height is the same share; its zoom is 1 / w.
 */
export type Aim = { x: number; y: number; w: number };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The box within the frame, its zoom between 1.5× and 4×. */
export function clampAim(aim: Aim): Aim {
  const w = clamp(Number.isFinite(aim.w) ? aim.w : 1 / ZOOM_START, 1 / ZOOM_MAX, 1 / ZOOM_MIN);
  return { w, x: clamp(Number.isFinite(aim.x) ? aim.x : 0, 0, 1 - w) + 0, y: clamp(Number.isFinite(aim.y) ? aim.y : 0, 0, 1 - w) + 0 };
}

export const aimZoom = (aim: Aim) => 1 / aim.w;

/** The box a clip starts with: 2.5×, centred on `centre` where the frame allows. */
export const defaultAim = (centre: { x: number; y: number }): Aim => clampAim({ x: centre.x - 0.5 / ZOOM_START, y: centre.y - 0.5 / ZOOM_START, w: 1 / ZOOM_START });

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const between = (t: number, a: number, b: number) => ease(clamp((t - a) / (b - a), 0, 1));

/**
 * The zoom at a share `t` of the clip: In and Out hold still for its first and last tenth; In and out goes in, holds,
 * and comes back, so its end meets its start. Even steps of scale feel even, so the zoom goes by its logarithm.
 */
export function zoomAt(move: ZoomMove, t: number, zoom: number): number {
  const k = move === "in" ? between(t, 0.1, 0.9) : move === "out" ? 1 - between(t, 0.1, 0.9) : t < 0.5 ? between(t, 0.08, 0.44) : 1 - between(t, 0.56, 0.92);
  return Math.exp(Math.log(zoom) * k);
}

/**
 * The part of the frame on screen at zoom `z`, as shares of the frame: the camera's centre drifts from the frame's to
 * the aim's as it closes in, and the view never leaves the frame.
 */
export function zoomView(aim: Aim, z: number): FrameRect {
  const end = aimZoom(aim);
  const f = end > 1 ? clamp(Math.log(z) / Math.log(end), 0, 1) : 0;
  const w = 1 / Math.max(1, z);
  const cx = 0.5 + (aim.x + aim.w / 2 - 0.5) * f;
  const cy = 0.5 + (aim.y + aim.w / 2 - 0.5) * f;
  return { x: clamp(cx - w / 2, 0, 1 - w) + 0, y: clamp(cy - w / 2, 0, 1 - w) + 0, w, h: w };
}

/**
 * Frame `index` of a clip of `frames` frames. Below 0 is the encoder's warm-up before the clip: In and out's is the
 * loop's end, so its restart shows no seam; In's and Out's hold the first frame.
 */
export function clipFrameView(aim: Aim, move: ZoomMove, index: number, frames: number): FrameRect {
  const at = move === "inout" ? ((index % frames) + frames) % frames : clamp(index, 0, frames);
  return zoomView(aim, zoomAt(move, at / frames, aimZoom(aim)));
}

/**
 * Where a picture has the most detail, as shares of it: the centre of its gradient's energy, weighed toward the
 * middle, and kept off the edges. `grey` holds its lightness, 0..1, rows top first. A picture without detail: its centre.
 */
export function detailCentre(grey: ArrayLike<number>, width: number, height: number): { x: number; y: number } {
  let sx = 0, sy = 0, sw = 0;
  for (let y = 1; y < height - 1; y++)
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const g = Math.abs(grey[i + 1] - grey[i - 1]) + Math.abs(grey[i + width] - grey[i - width]);
      const w = g * g * (1 - 0.6 * Math.hypot(x / (width - 1) - 0.5, y / (height - 1) - 0.5));
      sx += w * x;
      sy += w * y;
      sw += w;
    }
  if (!(sw > 1e-9)) return { x: 0.5, y: 0.5 };
  return { x: clamp(sx / sw / (width - 1), 0.15, 0.85), y: clamp(sy / sw / (height - 1), 0.15, 0.85) };
}
