import type { Rgb } from "../engine/colour";
import { type Effect, num } from "../engine/effect";
import { toned } from "../engine/grid";
import { groundModel } from "../engine/helpers/ground";
import { type Kept, keptFor } from "../engine/helpers/kept";
import { type Quantised, quantise } from "../engine/helpers/quantise";
import { fieldOf, readGrid } from "../engine/helpers/read";

// Voxel: the picture built of cubes that rise with the light, seen from a little above. A grid of cubes in the
// picture's own colours (k-means, each cube 35% of the way back to the picture, so a flat area still shows its cubes),
// each as tall as its light; rows laid from the back (the top of the frame) to the front, each cube a shaded front, a
// side and a lit top with seams round it. On a plain ground the height is the light seen against the ground, so the
// subject stands up and the ground lies low; rows start above the frame, so its top edge is always built. Ported from
// his `drawVoxel` with its Nov 29 fix (effects.js at dd71277). The CPU lays the cubes out; the GPU lays them on.

/** The cubes' tilt: a top is this much of a cube's width deep. */
const TILT = 0.72;

const kept: Kept<Quantised> = new WeakMap();

/** Each cube's colour, mixed toward white or scaled toward black, as bytes cut down to whole numbers (his `rgb`). */
const shade = (c: Rgb, k: number) => [(c[0] * k) | 0, (c[1] * k) | 0, (c[2] * k) | 0];

/**
 * The cubes as rectangles, back to front: 9 floats each (gpu.marks rects), in the full render's pixels. `height` per
 * cell 0..1, `colour` per cell three bytes.
 */
export function cubes(W: number, H: number, detail: number, heightAmount: number, cols: number, rows: number, height: ArrayLike<number>, colour: ArrayLike<number>): Float32Array {
  const cw = H / Math.max(4, Math.round(detail)), cwx = W / cols, hmax = cw * 6 * heightAmount, deep = cw * TILT;
  const j0 = -Math.ceil((hmax * 0.5) / deep) - 1, seam = Math.max(1, cw * 0.07), edge = Math.max(1, cwx * 0.08), out: number[] = [];
  const rect = (x: number, y: number, w: number, h: number, c: readonly number[]) => out.push(x + w / 2, y + h / 2, w, h, 0, 1, c[0], c[1], c[2]);
  for (let j = j0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const k = Math.max(0, j) * cols + i, c: Rgb = [colour[k * 3], colour[k * 3 + 1], colour[k * 3 + 2]], h = height[k] * hmax;
      const x0 = i * cwx, y0 = (j - 0.5) * deep - h + hmax * 0.5, dw = cwx + 0.6;
      if (y0 + deep + h < 0) continue;
      const top: Rgb = [c[0] + (255 - c[0]) * 0.12, c[1] + (255 - c[1]) * 0.12, c[2] + (255 - c[2]) * 0.12], seams = shade(top, 0.9);
      rect(x0, y0 + deep, dw, h + 0.6, shade(c, 0.62));
      rect(x0 + cwx - edge, y0 + deep, edge, h, shade(c, 0.8));
      rect(x0, y0, dw, deep + 0.6, shade(top, 1));
      rect(x0, y0, dw, seam, seams); // the seams round each top: the cubes read even on a flat colour
      rect(x0, y0, seam, deep, seams);
    }
  return Float32Array.from(out);
}

const GROUND = `
uniform vec3 u_paper;
void main() { o_col = vec4(u_paper / 255.0, 1.0); }`;

const voxelEffect: Effect = {
  shaders: [GROUND],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values, tone, colours } = input, detail = num(values, "detail");
    const cw = H / Math.max(4, Math.round(detail)), rows = Math.ceil(H / (cw * TILT)) + 1, cols = Math.max(2, Math.round(W / cw)), n = cols * rows;
    const grid = readGrid(gpu, input.source, cols, rows), T0 = toned(fieldOf(grid, cols, rows), tone.contrast, tone.light);
    // on a plain ground the subject stands up
    const { k, distance } = groundModel(T0, cols, rows), T = distance ? Float32Array.from(T0, (t, i) => 0.55 * (t + (distance[i] - t) * k) + 0.45 * t) : T0;
    const px = new Uint8Array(n * 3);
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) px[i * 3 + c] = grid[i * 4 + c];
    const q = keptFor(kept, grid, String(Math.round(num(values, "colours"))), () => quantise(px, Math.round(num(values, "colours"))));
    const colour = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const c = q.cols[q.lab[i]];
      for (let e = 0; e < 3; e++) colour[i * 3 + e] = c[e] + (px[i * 3 + e] - c[e]) * 0.35;
    }
    const marks = cubes(W, H, detail, num(values, "height"), cols, rows, T, colour), kx = input.size.width / W, ky = input.size.height / H;
    for (let m = 0; m < marks.length; m += 9) {
      marks[m] *= kx;
      marks[m + 1] *= ky;
      marks[m + 2] *= kx;
      marks[m + 3] *= ky;
    }
    const out = gpu.target(input.size.width, input.size.height);
    gpu.draw(GROUND, out, { u_paper: colours.paper });
    gpu.marks(out, "rects", marks);
    return out;
  },
};

export default voxelEffect;
