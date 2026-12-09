import type { Size } from "../effect";
import type { Gpu } from "../gpu/gpu";
import type { Source } from "../gpu/passes";
import { blur, smooth } from "../grid";
import { readGrid } from "./read";

// Where a picture's subject sits, from a small grid of it: for effects that place something by the subject, or keep
// it clear of the subject (a kaleidoscope's wedge, the point a pane shatters from, a lens, a window's lead lines).
// Ported from his effects.js, whose fixes of Nov 29 pasted the same estimate into a dozen effects; here it is once.
//
// The ground is modelled from the frame's edge ring: a quadratic in x and y per OKLab channel, fitted again with the
// ring's worst cells dropped, so a gradient or a vignette stays ground and a subject touching an edge doesn't bend
// it. Each cell weighs by its colour distance from that ground. Blobs much smaller than the main one drop out (specks
// of grass or cloud); the rest grow through cells a little off the ground (a face's shadowed side on a dark wall) and
// have their holes filled.

/** The grid's height in cells; its width follows the frame's shape. */
export const SUBJECT_ROWS = 54;

export type Subject = {
  /** The weighted centroid, in fractions of the frame. */
  readonly cx: number;
  readonly cy: number;
  /** Where 4% and 96% of the weight lie along each axis, in fractions of the frame. */
  readonly x0: number;
  readonly x1: number;
  readonly y0: number;
  readonly y1: number;
  /** The weighted share of the frame the subject covers. */
  readonly area: number;
  /**
   * 0..1: how plain the ground is and how clearly something stands off it. Low on a busy picture, where a caller
   * keeps its own placement.
   */
  readonly conf: number;
  /** Each cell's weight, 0..1, cols × rows, rows top first. Read-only. */
  readonly mask: Float32Array;
  readonly cols: number;
  readonly rows: number;
};

/** The grid the estimate reads for a frame: 54 rows, and columns for the frame's shape, 8 to 200. */
export function subjectGrid(full: Size): { cols: number; rows: number } {
  const cols = Math.max(8, Math.min(200, Math.round((SUBJECT_ROWS * full.width) / full.height)));
  return { cols, rows: SUBJECT_ROWS };
}

const found = new WeakMap<Uint8Array, Subject>();

/**
 * The subject of the picture an effect works on. Laid out at the full render's size, so a draft and the full render
 * find the same subject; worked out once per grid, which the engine keeps between renders. Read-only.
 */
export function subjectOf(gpu: Gpu, source: Source, full: Size): Subject {
  const { cols, rows } = subjectGrid(full);
  const grid = readGrid(gpu, source, cols, rows);
  let subject = found.get(grid);
  if (!subject) found.set(grid, (subject = estimateSubject(grid, cols, rows)));
  return subject;
}

/**
 * How much of the subject's weight lies inside a disc, 0..1. The centre is in fractions of the frame, the radius in
 * units of the frame's height; `aspect` is the frame's width over its height.
 */
export function subjectIn(subject: Subject, fx: number, fy: number, r: number, aspect: number): number {
  const { cols, rows, mask } = subject;
  let inside = 0, all = 0;
  for (let j = 0, k = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++, k++) {
      all += mask[k];
      const dx = ((i + 0.5) / cols - fx) * aspect, dy = (j + 0.5) / rows - fy;
      if (dx * dx + dy * dy < r * r) inside += mask[k];
    }
  }
  return all > 0 ? inside / all : 0;
}

// sRGB byte → linear light, and linear light → OKLab (Björn Ottosson's matrices), where colour distances look even
const LINEAR = Float32Array.from({ length: 256 }, (_, i) => {
  const v = i / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
});
function oklab(r: number, g: number, b: number): [number, number, number] {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

const NEIGHBOURS_4 = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;

/** The estimate itself, from a grid of RGBA bytes (cols × rows, rows top first). */
export function estimateSubject(grid: ArrayLike<number>, cols: number, rows: number): Subject {
  const n = cols * rows;
  const lab = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  for (let k = 0; k < n; k++) {
    const o = oklab(LINEAR[grid[k * 4]], LINEAR[grid[k * 4 + 1]], LINEAR[grid[k * 4 + 2]]);
    lab[0][k] = o[0];
    lab[1][k] = o[1];
    lab[2][k] = o[2];
  }
  const C = lab.map((channel) => blur(channel, cols, rows, 1));

  // the ground: a quadratic in u and v (-1..1 across the frame) per channel, fitted to the edge ring
  const basis = new Float64Array(n * 6);
  for (let k = 0; k < n; k++) {
    const u = ((k % cols) / (cols - 1)) * 2 - 1, v = (Math.floor(k / cols) / (rows - 1)) * 2 - 1;
    basis.set([1, u, v, u * u, v * v, u * v], k * 6);
  }
  const ring = Math.max(2, Math.round(rows * 0.07)), R: number[] = [];
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) if (i < ring || j < ring || i >= cols - ring || j >= rows - ring) R.push(j * cols + i);
  }
  const fit = (use: Uint8Array) => C.map((channel) => leastSquares(R, use, basis, channel));
  const distance = (k: number, model: Float64Array[]) => {
    let s2 = 0;
    for (let c = 0; c < 3; c++) {
      let g = 0;
      for (let p = 0; p < 6; p++) g += model[c][p] * basis[k * 6 + p];
      s2 += ((c ? 1.4 : 1) * (C[c][k] - g)) ** 2;
    }
    return Math.sqrt(s2);
  };
  let use = new Uint8Array(R.length).fill(1), model = fit(use);
  const res = new Float32Array(R.length);
  for (let round = 0; round < 4; round++) {
    // drop the ring cells far off the model (a subject at the edge), keeping at least the best 45%
    R.forEach((k, i) => (res[i] = distance(k, model)));
    const sorted = Float32Array.from(res).sort(), median = sorted[sorted.length >> 1];
    const limit = Math.max(2.5 * median + 0.006, sorted[Math.floor(sorted.length * 0.45)]);
    use = Uint8Array.from(res, (v) => (v <= limit ? 1 : 0));
    model = fit(use);
  }
  const inlying: number[] = [];
  R.forEach((k, i) => {
    res[i] = distance(k, model);
    if (use[i]) inlying.push(res[i]);
  });
  inlying.sort((a, b) => a - b);
  const noise = inlying[Math.floor(inlying.length * 0.75)] || 0, fin = inlying.length / R.length;

  // each cell's weight: its distance off the ground, between a floor above the ground's own noise and half the picture's far end
  const Dg = new Float32Array(n);
  for (let k = 0; k < n; k++) Dg[k] = distance(k, model);
  const hi = Float32Array.from(Dg).sort()[Math.floor(n * 0.985)];
  const t0 = Math.max(2.2 * noise + 0.012, 0.22 * hi), t1 = Math.max(t0 + 0.02, 0.5 * hi);
  const M = new Float32Array(n);
  for (let k = 0; k < n; k++) M[k] = smooth(t0, t1, Dg[k]);

  // keep the main blobs: the largest connected part and any at least a fifth its weight
  const id = new Int32Array(n).fill(-1), mass: number[] = [];
  for (let k = 0; k < n; k++) {
    if (id[k] >= 0 || M[k] < 0.45) continue;
    const stack = [k], blob = mass.length;
    id[k] = blob;
    let m = 0;
    while (stack.length) {
      const q = stack.pop()!, qi = q % cols, qj = Math.floor(q / cols);
      m += M[q];
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          const i2 = qi + di, j2 = qj + dj, q2 = j2 * cols + i2;
          if (i2 >= 0 && j2 >= 0 && i2 < cols && j2 < rows && id[q2] < 0 && M[q2] >= 0.45) {
            id[q2] = blob;
            stack.push(q2);
          }
        }
      }
    }
    mass.push(m);
  }
  let big = 0, all = 0;
  for (const m of mass) {
    if (m > big) big = m;
    all += m;
  }
  const keep = mass.map((m) => m >= big * 0.2);
  const kept = (k: number) => id[k] >= 0 && keep[id[k]];
  const rim = blur(Float32Array.from(id, (blob) => (blob >= 0 && keep[blob] ? 1 : 0)), cols, rows, 2);
  for (let k = 0; k < n; k++) M[k] *= id[k] >= 0 ? (keep[id[k]] ? 1 : 0) : Math.min(1, rim[k] * 3); // a soft rim round the kept blobs stays

  // grow the kept blobs through cells a little off the ground
  const lo = Math.max(2.2 * noise + 0.012, 0.7 * t0), seen = new Uint8Array(n), stack: number[] = [];
  for (let k = 0; k < n; k++) {
    if (kept(k)) {
      seen[k] = 1;
      stack.push(k);
    }
  }
  while (stack.length) {
    const q = stack.pop()!, qi = q % cols, qj = Math.floor(q / cols);
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        const i2 = qi + di, j2 = qj + dj, q2 = j2 * cols + i2;
        if (i2 < 0 || j2 < 0 || i2 >= cols || j2 >= rows || seen[q2] || Dg[q2] < lo) continue;
        seen[q2] = 1;
        M[q2] = Math.max(M[q2], 0.5 + 0.5 * smooth(lo, t1, Dg[q2]));
        stack.push(q2);
      }
    }
  }
  // then fill their holes: parts off the mask that don't reach the frame's edge and are small
  const hole = new Int32Array(n).fill(-1), filled: boolean[] = [];
  for (let k = 0; k < n; k++) {
    if (hole[k] >= 0 || M[k] >= 0.5) continue;
    const queue = [k], part = filled.length;
    hole[k] = part;
    let size = 0, edge = false;
    while (queue.length) {
      const q = queue.pop()!, qi = q % cols, qj = Math.floor(q / cols);
      size++;
      if (qi === 0 || qj === 0 || qi === cols - 1 || qj === rows - 1) edge = true;
      for (const [di, dj] of NEIGHBOURS_4) {
        const i2 = qi + di, j2 = qj + dj, q2 = j2 * cols + i2;
        if (i2 >= 0 && j2 >= 0 && i2 < cols && j2 < rows && hole[q2] < 0 && M[q2] < 0.5) {
          hole[q2] = part;
          queue.push(q2);
        }
      }
    }
    filled.push(!edge && size < n * 0.05);
  }
  for (let k = 0; k < n; k++) if (hole[k] >= 0 && filled[hole[k]]) M[k] = 1;

  let sw = 0, sx = 0, sy = 0;
  for (let k = 0; k < n; k++) {
    sw += M[k];
    sx += M[k] * ((k % cols) + 0.5);
    sy += M[k] * (Math.floor(k / cols) + 0.5);
  }
  if (sw <= 0) return { cx: 0.5, cy: 0.5, x0: 0.3, x1: 0.7, y0: 0.3, y1: 0.7, area: 0, conf: 0, mask: M, cols, rows };
  const area = sw / n;
  /** Where the share q of the weight lies along an axis (0 across, 1 down). */
  const quantile = (axis: 0 | 1, q: number) => {
    const len = axis ? rows : cols, h = new Float64Array(len);
    for (let k = 0; k < n; k++) h[axis ? Math.floor(k / cols) : k % cols] += M[k];
    let c = 0, i = 0;
    for (; i < len - 1; i++) if ((c += h[i]) >= q * sw) break;
    return (i + 0.5) / len;
  };
  const sep = hi / Math.max(0.004, noise), compact = all > 0 ? big / all : 0;
  const conf =
    smooth(2.5, 5, sep) *
    Math.max(smooth(0.5, 0.7, compact), smooth(15, 40, sep)) *
    smooth(0.35, 0.6, fin) *
    smooth(0.012, 0.03, area) *
    (1 - smooth(0.5, 0.75, area));
  return {
    cx: sx / sw / cols,
    cy: sy / sw / rows,
    x0: quantile(0, 0.04),
    x1: quantile(0, 0.96),
    y0: quantile(1, 0.04),
    y1: quantile(1, 0.96),
    area,
    conf,
    mask: M,
    cols,
    rows,
  };
}

/** Weighted least squares over the ring cells in use: the 6 × 6 normal equations with a tiny ridge, partial pivoting. */
function leastSquares(R: readonly number[], use: Uint8Array, basis: Float64Array, channel: Float32Array): Float64Array {
  const A = Array.from({ length: 6 }, () => new Float64Array(7));
  R.forEach((k, i) => {
    if (!use[i]) return;
    for (let p = 0; p < 6; p++) {
      const bp = basis[k * 6 + p];
      for (let q = 0; q < 6; q++) A[p][q] += bp * basis[k * 6 + q];
      A[p][6] += bp * channel[k];
    }
  });
  for (let p = 0; p < 6; p++) A[p][p] += 1e-3;
  for (let p = 0; p < 6; p++) {
    let m = p;
    for (let q = p + 1; q < 6; q++) if (Math.abs(A[q][p]) > Math.abs(A[m][p])) m = q;
    [A[p], A[m]] = [A[m], A[p]];
    for (let q = p + 1; q < 6; q++) {
      const f = A[q][p] / A[p][p];
      for (let z = p; z < 7; z++) A[q][z] -= f * A[p][z];
    }
  }
  const x = new Float64Array(6);
  for (let p = 5; p >= 0; p--) {
    let v = A[p][6];
    for (let q = p + 1; q < 6; q++) v -= A[p][q] * x[q];
    x[p] = v / A[p][p];
  }
  return x;
}
