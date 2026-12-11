import { rgbOf } from "../engine/colour";
import { choice, type Effect, num } from "../engine/effect";
import type { Surface } from "../engine/gpu/gpu";
import { boxBlur } from "../engine/gpu/passes";
import { bilinear, blur, blur3, clamp01, kthSmallest, smooth, steadyTone } from "../engine/grid";
import { averagedMain } from "../engine/helpers/averaged";
import { FIELDS_GLSL } from "../engine/helpers/fields";
import { type Kept, keptFor } from "../engine/helpers/kept";
import { shrunk } from "../engine/helpers/key";
import { LINEAR } from "../engine/helpers/oklab";
import { readGrid } from "../engine/helpers/read";
import { subjectOf } from "../engine/helpers/subject";
import { TONED_SHADERS, tonedPicture } from "../engine/helpers/toned";
import { mulberry32, valueNoise } from "../engine/random";

// Depth scan: a front of one depth crosses the picture. It hugs every outline at that depth in a bright rim, the part it
// has passed is washed in shifting colour that fades with the depth behind it, and just ahead of it a lens band bends
// the picture with split colour. A flat picture has no depth, so one is estimated on a grid at most 360 rows tall: the
// sky and far wall found by a geodesic flood from the top, things standing on the ground as billboards at the height of
// their base, a rounded bulge inside each, the ground by its height, snapped to the picture's edges by a domain-transform
// filter; with Depth from › Auto or Subject the subject estimate makes the subject the nearest thing. Ported from his
// `drawDepthScan`, `depthOf` and `scanPaint` as his Nov 29 fix left them (effects.js at dd71277); the depth estimate is
// his own code. The colours are ours. The depth is kept per picture, the front's line per Position; the scan, the lens,
// the wash and the bloom are drawn per pixel of the full render on the GPU, so a draft is the full render made smaller.

/** The rim from its core out to either side, and the wash's cycle behind the front: ours, a warm sodium-and-ember scan. */
export const RIM = ["#fffdf6", "#fff1c9", "#ffe08a", "#ffc35c", "#ff9f45", "#f6763d", "#e2533f", "#c23a4a", "#962f57", "#6a2a5c", "#45264f"];
export const WASH = ["#ffd9a0", "#ffbf8a", "#f59e86", "#e4849a", "#c47bb0", "#9d86c8", "#c47bb0", "#f59e86", "#ffd9a0"];

/** The stops blended evenly into `n` RGBA texels (0..255, alpha unused), as his rampLUT. */
function ramp(stops: readonly string[], n: number): Float32Array {
  const C = stops.map((h) => rgbOf(h)), out = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const t = (i / (n - 1)) * (C.length - 1), a = Math.min(C.length - 2, t | 0), f = t - a;
    for (let c = 0; c < 3; c++) out[i * 4 + c] = C[a][c] + (C[a + 1][c] - C[a][c]) * f;
  }
  return out;
}

const INF = 1e12;

/** One line of Felzenszwalb and Huttenlocher's lower envelope: d[q] = min over p of (q − p)² + f[p], for q < len. */
function envelope(f: Float64Array, d: Float64Array, v: Int32Array, z: Float64Array, len: number) {
  let k = 0;
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  for (let q = 1; q < len; q++) {
    let s: number;
    for (;;) {
      const p = v[k];
      s = (f[q] + q * q - (f[p] + p * p)) / (2 * q - 2 * p);
      if (s <= z[k] && k > 0) k--;
      else break;
    }
    if (s <= z[k]) {
      v[0] = q;
      z[0] = -INF;
      z[1] = INF;
      k = 0;
      continue;
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < len; q++) {
    while (z[k + 1] < q) k++;
    const p = v[k];
    d[q] = (q - p) * (q - p) + f[p];
  }
}

/**
 * The squared distance down each column from every cell to the nearest cell where M is `to` (INF when its column has
 * none): two scans, which is exactly what the envelope gives a column of 0s and INFs. Also each row's count of such cells.
 */
function columnsTo(M: Uint8Array, to: number, cols: number, rows: number): { G: Float64Array; count: Int32Array } {
  const n = cols * rows, G = new Float64Array(n), last = new Int32Array(cols).fill(-1), count = new Int32Array(rows), far = 1 << 30;
  const dist = new Int32Array(n);
  for (let j = 0, k = 0; j < rows; j++) {
    let c = 0;
    for (let i = 0; i < cols; i++, k++) {
      if (M[k] === to) {
        last[i] = j;
        c++;
      }
      dist[k] = last[i] < 0 ? far : j - last[i];
    }
    count[j] = c;
  }
  last.fill(-1);
  for (let j = rows - 1, k = n - 1; j >= 0; j--) {
    for (let i = cols - 1; i >= 0; i--, k--) {
      if (M[k] === to) last[i] = j;
      const e = last[i] < 0 ? far : last[i] - j, g = e < dist[k] ? e : dist[k];
      G[k] = g === far ? INF : g * g;
    }
  }
  return { G, count };
}

/** Exact Euclidean distance, in cells, from each cell with m > 0.5 to the nearest cell without (Felzenszwalb and Huttenlocher). */
export function edt(m: ArrayLike<number>, cols: number, rows: number): Float32Array {
  const M = new Uint8Array(cols * rows);
  for (let k = 0; k < M.length; k++) M[k] = m[k] > 0.5 ? 1 : 0;
  return distanceTo(M, 0, cols, rows, new Float32Array(cols * rows));
}

/** The distance from each cell to the nearest cell where M is `to`, exact, written into `out`; with `only`, just at the cells where M is `only`. */
function distanceTo(M: Uint8Array, to: number, cols: number, rows: number, out: Float32Array, only = -1): Float32Array {
  const len = Math.max(cols, rows) + 2, f = new Float64Array(len), d = new Float64Array(len), v = new Int32Array(len), z = new Float64Array(len + 1);
  const { G, count } = columnsTo(M, to, cols, rows);
  for (let j = 0; j < rows; j++) {
    const row = j * cols;
    if (only >= 0 && count[j] === cols) continue; // every cell of the row is one of `to`: none to measure
    for (let i = 0; i < cols; i++) f[i] = G[row + i];
    envelope(f, d, v, z, cols);
    for (let i = 0; i < cols; i++) if (only < 0 || M[row + i] === only) out[row + i] = Math.sqrt(Math.min(d[i], 1e10));
  }
  return out;
}

/** The runs of cells where mask is `on`, row by row, joined into 4-connected parts: each run's part, numbered in the order their first cell comes. */
function runsOf(mask: Uint8Array, on: number, cols: number, rows: number) {
  let cap = 1024, start = new Int32Array(cap), end = new Int32Array(cap), parent = new Int32Array(cap), count = 0;
  const find = (a: number) => {
    while (parent[a] !== a) a = parent[a] = parent[parent[a]];
    return a;
  };
  let prevFrom = 0, prevTo = 0;
  for (let y = 0; y < rows; y++) {
    const row = y * cols, up = row - cols, from = count;
    let p = prevFrom;
    for (let x = 0; x < cols; ) {
      if (mask[row + x] !== on) {
        x++;
        continue;
      }
      const s = x;
      while (x < cols && mask[row + x] === on) x++;
      if (count === cap) {
        cap *= 2;
        const grow = (a: Int32Array) => {
          const b = new Int32Array(cap);
          b.set(a);
          return b;
        };
        [start, end, parent] = [grow(start), grow(end), grow(parent)];
      }
      const r = count++;
      start[r] = row + s;
      end[r] = row + x;
      parent[r] = r;
      while (p < prevTo && end[p] - up <= s) p++;
      for (let q = p; q < prevTo && start[q] - up < x; q++) { // the run above overlaps this one: one part, kept under its earlier run
        const a = find(r), b = find(q);
        if (a < b) parent[b] = a;
        else if (b < a) parent[a] = b;
      }
    }
    prevFrom = from;
    prevTo = count;
  }
  const part = new Int32Array(count), size: number[] = [];
  for (let r = 0; r < count; r++) {
    const root = find(r);
    part[r] = root === r ? size.push(0) - 1 : part[root];
    size[part[r]] += end[r] - start[r];
  }
  return { start, end, part, size, count };
}

/** The connected parts (4 neighbours) of the cells where mask is `on`: an id per cell (−1 outside) and each part's size. */
export function comps(mask: Uint8Array, on: number, cols: number, rows: number): { id: Int32Array; size: number[] } {
  const { start, end, part, size, count } = runsOf(mask, on, cols, rows), id = new Int32Array(cols * rows).fill(-1);
  for (let r = 0; r < count; r++) id.fill(part[r], start[r], end[r]);
  return { id, size };
}

/** The cells of parts of `on` smaller than `min` turned over, in place. */
function foldSmall(mask: Uint8Array, on: number, cols: number, rows: number, min: number) {
  const { start, end, part, size, count } = runsOf(mask, on, cols, rows);
  for (let r = 0; r < count; r++) if (size[part[r]] < min) mask.fill(1 - on, start[r], end[r]);
}

/** A mask of the cells where test holds. */
function maskOf(n: number, test: (k: number) => boolean): Uint8Array {
  const m = new Uint8Array(n);
  for (let k = 0; k < n; k++) m[k] = test(k) ? 1 : 0;
  return m;
}

/** The colour step between neighbours, the sum of the three differences: to the left, above, above-left and above-right of each cell. */
type Steps = { sH: Float64Array; sV: Float64Array; sD: Float64Array; sA: Float64Array };
function stepsOf(L: Float32Array, A: Float32Array, B: Float32Array, cols: number, rows: number): Steps {
  const n = cols * rows, sH = new Float64Array(n), sV = new Float64Array(n), sD = new Float64Array(n), sA = new Float64Array(n);
  const diff = (a: number, b: number) => Math.abs(L[a] - L[b]) + Math.abs(A[a] - A[b]) + Math.abs(B[a] - B[b]);
  for (let j = 0, k = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++, k++) {
      if (i > 0) sH[k] = diff(k, k - 1);
      if (j > 0) {
        sV[k] = diff(k, k - cols);
        if (i > 0) sD[k] = diff(k, k - cols - 1);
        if (i < cols - 1) sA[k] = diff(k, k - cols + 1);
      }
    }
  }
  return { sH, sV, sD, sA };
}

/**
 * Domain-transform recursive filter (Gastal and Oliveira 2011), in place: smooths P strongly inside regions of one colour
 * and stops at the picture's edges, so the depth is flat on a form and steps at its outline. `steps` the colour steps.
 */
function dtFilter(P: Float32Array, steps: Steps, cols: number, rows: number, sS: number, sR: number, iters: number) {
  const n = cols * rows, dH = new Float32Array(n), dV = new Float32Array(n), aH = new Float64Array(n), aV = new Float64Array(n), r = sS / sR;
  for (let k = 0; k < n; k++) {
    if (k % cols) dH[k] = 1 + r * steps.sH[k];
    if (k >= cols) dV[k] = 1 + r * steps.sV[k];
  }
  for (let it = 0; it < iters; it++) {
    const sH = (sS * Math.sqrt(3) * 2 ** (iters - it - 1)) / Math.sqrt(4 ** iters - 1), la = -Math.SQRT2 / sH;
    for (let k = 0; k < n; k++) { // each weight serves both sweeps
      aH[k] = Math.exp(la * dH[k]);
      aV[k] = Math.exp(la * dV[k]);
    }
    for (let j = 0; j < rows; j++) {
      const o = j * cols;
      for (let i = 1; i < cols; i++) P[o + i] += aH[o + i] * (P[o + i - 1] - P[o + i]);
      for (let i = cols - 2; i >= 0; i--) P[o + i] += aH[o + i + 1] * (P[o + i + 1] - P[o + i]);
    }
    for (let j = 1; j < rows; j++) for (let i = 0, k = j * cols; i < cols; i++, k++) P[k] += aV[k] * (P[k - cols] - P[k]);
    for (let j = rows - 2; j >= 0; j--) for (let i = 0, k = j * cols; i < cols; i++, k++) P[k] += aV[k + cols] * (P[k + cols] - P[k]);
  }
}

type Depth = "auto" | "subject" | "light" | "dark" | "height";

/** The k-th smallest of a copy of `a`: what a sorted copy reads at k. */
const kth = (a: Float32Array, k: number) => kthSmallest(a.slice(), k);

/** The depth of a flat picture, 0 far .. 1 near, on the grid (L, A, B: its light and two colour axes, softened). */
export function depthOf(L: Float32Array, A: Float32Array, B: Float32Array, cols: number, rows: number, mode: Depth): { D: Float32Array; far: Float32Array } {
  const n = cols * rows, py = new Float32Array(n);
  for (let j = 0, k = 0; j < rows; j++) for (let i = 0; i < cols; i++, k++) py[k] = (j + 0.5) / rows;
  // a colour step between neighbours, a little forgiven, so a smooth sky gradient costs nothing and an edge costs a lot
  const Lb = blur(L, cols, rows, 2), Tx0 = new Float32Array(n);
  for (let k = 0; k < n; k++) Tx0[k] = Math.abs(L[k] - Lb[k]);
  const Tx = blur(Tx0, cols, rows, 2); // fine texture: stone, grass, leaves have it, a sky or a studio wall has none
  const steps = stepsOf(L, A, B, cols, rows), tex = new Float64Array(n), cost = (s: Float64Array) => {
    const c = new Float64Array(n);
    for (let k = 0; k < n; k++) c[k] = 0.00002 + Math.max(0, s[k] - 0.007);
    return c;
  };
  for (let k = 0; k < n; k++) tex[k] = Math.max(0, Tx[k] - 0.012) * 0.02;
  const cH = cost(steps.sH), cV = cost(steps.sV), cD = cost(steps.sD), cA = cost(steps.sA);
  const geo = (T: Float32Array) => { // geodesic distance from the seed cells (the rest 1e9) by raster scans (3 rounds each way)
    for (let it = 0; it < 3; it++) {
      for (let j = 0, k = 0; j < rows; j++) {
        for (let i = 0; i < cols; i++, k++) {
          let t = T[k];
          const x = tex[k];
          if (i > 0) t = Math.min(t, T[k - 1] + (cH[k] + x));
          if (j > 0) {
            t = Math.min(t, T[k - cols] + (cV[k] + x));
            if (i > 0) t = Math.min(t, T[k - cols - 1] + (cD[k] + x) * 1.414);
            if (i < cols - 1) t = Math.min(t, T[k - cols + 1] + (cA[k] + x) * 1.414);
          }
          T[k] = t;
        }
      }
      for (let j = rows - 1, k = n - 1; j >= 0; j--) {
        for (let i = cols - 1; i >= 0; i--, k--) {
          let t = T[k];
          const x = tex[k];
          if (i < cols - 1) t = Math.min(t, T[k + 1] + (cH[k + 1] + x));
          if (j < rows - 1) {
            t = Math.min(t, T[k + cols] + (cV[k + cols] + x));
            if (i < cols - 1) t = Math.min(t, T[k + cols + 1] + (cD[k + cols + 1] + x) * 1.414);
            if (i > 0) t = Math.min(t, T[k + cols - 1] + (cA[k + cols - 1] + x) * 1.414);
          }
          T[k] = t;
        }
      }
    }
    return T;
  };
  // the far region: flooded from the top row, each top cell starting at its colour distance from the top row's median
  const med = (arr: Float32Array) => Float32Array.from(arr.subarray(0, cols)).sort()[cols >> 1];
  const mL = med(L), mA = med(A), mB = med(B), Tf = new Float32Array(n).fill(1e9);
  for (let k = 0; k < cols; k++) Tf[k] = (Math.abs(L[k] - mL) + Math.abs(A[k] - mA) + Math.abs(B[k] - mB)) * 1.5;
  geo(Tf);
  const far = new Float32Array(n);
  for (let k = 0; k < n; k++) far[k] = 1 - smooth(0.015, 0.05, Tf[k]);
  dtFilter(far, steps, cols, rows, rows * 0.06, 0.05, 2);
  for (let k = 0; k < n; k++) far[k] = smooth(0.3, 0.6, far[k]); // the flood's edge snapped to the picture's: up to the ridge, not short of it
  { // keep the far parts that reach the top, and fill small islands inside them (a sun glint on the sea, a speck of cloud)
    const isFar = maskOf(n, (k) => far[k] > 0.5), lab = comps(isFar, 1, cols, rows), lab2 = comps(isFar, 0, cols, rows);
    const keep = new Uint8Array(lab.size.length), touch = new Uint8Array(lab2.size.length);
    for (let i = 0; i < cols; i++) if (lab.id[i] >= 0) keep[lab.id[i]] = 1;
    for (let k = 0; k < n; k++) {
      const i = k % cols, j = (k / cols) | 0;
      if (lab2.id[k] >= 0 && (i === 0 || i === cols - 1 || j === 0 || j === rows - 1)) touch[lab2.id[k]] = 1;
    }
    for (let k = 0; k < n; k++) {
      if (lab.id[k] >= 0 && !keep[lab.id[k]]) far[k] = 0;
      else if (lab2.id[k] >= 0 && !touch[lab2.id[k]] && lab2.size[lab2.id[k]] < n * 0.004) far[k] = 1;
    }
  }
  // objects: cells walled off from the sides and the bottom by edges (the ground is not: it runs to the frame)
  const To = new Float32Array(n).fill(1e9);
  for (let k = 0; k < n; k++) {
    const i = k % cols, j = (k / cols) | 0;
    if (i === 0 || i === cols - 1 || j === rows - 1) To[k] = 0;
  }
  geo(To);
  const obj = new Float32Array(n);
  for (let k = 0; k < n; k++) obj[k] = smooth(0.015, 0.06, To[k]) * (1 - far[k]);
  // the horizon: where the far region ends, column by column (its 60th percentile); the ground runs from it to the bottom
  const lows: number[] = [];
  for (let i = 0; i < cols; i++) {
    let lo = -1;
    for (let j = 0; j < rows; j++) if (far[j * cols + i] > 0.5) lo = j;
    if (lo >= 0) lows.push((lo + 1) / rows);
  }
  lows.sort((a, b) => a - b);
  const yh = lows.length > cols * 0.15 ? Math.min(0.85, lows[(lows.length * 0.6) | 0]) : 0, gnd = (v: number) => clamp01((v - yh) / (1 - yh));
  // with a real horizon, a 'sky' that runs from the top to well below it is a foreground frame the colour of the night
  // (a pillar, a door jamb): the whole run is taken as nearest, not as sky
  const frame = new Float32Array(n);
  if (yh > 0.05 && yh < 0.75) {
    for (let i = 0; i < cols; i++) {
      for (let j = 0; j < rows; ) {
        if (far[j * cols + i] <= 0.5) {
          j++;
          continue;
        }
        let e = j;
        while (e < rows && far[e * cols + i] > 0.5) e++;
        if (e / rows > yh + 0.1 && (e - j) / rows > 0.2) {
          for (let jj = j; jj < e; jj++) {
            far[jj * cols + i] = 0;
            frame[jj * cols + i] = 1;
          }
        }
        j = e;
      }
    }
    // and what hangs from the top edge above the horizon without being sky or a free-standing object
    const cc = comps(maskOf(n, (k) => far[k] < 0.5 && obj[k] < 0.5 && py[k] < yh + 0.05), 1, cols, rows), top = new Uint8Array(cc.size.length);
    for (let i = 0; i < cols; i++) if (cc.id[i] >= 0) top[cc.id[i]] = 1;
    for (let k = 0; k < n; k++) if (cc.id[k] >= 0 && top[cc.id[k]]) frame[k] = 1;
    // an object hanging from the top edge at a side of the frame (a lit pillar, a curtain) is framing too
    const og = comps(maskOf(n, (k) => far[k] < 0.5 && obj[k] >= 0.5), 1, cols, rows), m = og.size.length, lo = new Float32Array(m).fill(1), hi = new Float32Array(m), tp = new Uint8Array(m);
    for (let k = 0; k < n; k++) {
      const c = og.id[k];
      if (c < 0) continue;
      const xi = (k % cols) / cols;
      lo[c] = Math.min(lo[c], xi);
      hi[c] = Math.max(hi[c], xi);
      if (k < cols) tp[c] = 1;
    }
    for (let k = 0; k < n; k++) {
      const c = og.id[k];
      if (c >= 0 && tp[c] && (hi[c] < 0.22 || lo[c] > 0.78)) frame[k] = 1;
    }
  }
  const frameS = blur(frame, cols, rows, 1);
  // billboards: each column of an object stands on the ground under its lowest cell, the bases smoothed inside the object;
  // an object leans back (its top farther), so a scan plane crosses it at one height. A huge object is the ground itself.
  const base = new Float32Array(n), oW = new Float32Array(n), isO = maskOf(n, (k) => obj[k] >= 0.5), cp = comps(isO, 1, cols, rows);
  for (let i = 0; i < cols; i++) {
    let b = 1;
    for (let j = rows - 1; j >= 0; j--) {
      const k = j * cols + i;
      if (!isO[k] || j === rows - 1) b = py[k];
      base[k] = b;
    }
  }
  dtFilter(base, steps, cols, rows, rows * 0.12, 0.2, 2);
  for (let k = 0; k < n; k++) oW[k] = cp.id[k] >= 0 ? (1 - smooth(0.12, 0.3, cp.size[cp.id[k]] / n)) * smooth(0.3, 0.7, obj[k]) : 0;
  const oWs = blur(oW, cols, rows, 2);
  // inflation: the distance inside everything that is not far, so a front moving nearer shrinks into each form
  const E = edt(maskOf(n, (k) => far[k] < 0.5), cols, rows), bul = new Float32Array(n), er = rows * 0.25;
  for (let k = 0; k < n; k++) bul[k] = Math.sqrt(Math.min(1, E[k] / er));
  // saliency: how far a cell's colour is from its wide surround
  const rS = Math.max(2, Math.round(rows * 0.12)), Lw = blur3(L, cols, rows, rS), Aw = blur3(A, cols, rows, rS), Bw = blur3(B, cols, rows, rS), S = new Float32Array(n);
  for (let k = 0; k < n; k++) S[k] = Math.abs(L[k] - Lw[k]) + Math.abs(A[k] - Aw[k]) * 1.5 + Math.abs(B[k] - Bw[k]) * 1.5;
  dtFilter(S, steps, cols, rows, rows * 0.08, 0.1, 2);
  {
    const q = Math.max(1e-3, kth(S, (n * 0.97) | 0));
    for (let k = 0; k < n; k++) S[k] = Math.min(1, S[k] / q);
  }
  const D = new Float32Array(n), Lt = mode === "light" || mode === "dark" ? blur3(L, cols, rows, Math.max(1, Math.round(rows * 0.01))) : L, hz = 1 / Math.max(0.15, 1 - yh);
  for (let k = 0; k < n; k++) {
    let v: number;
    if (mode === "light") v = Lt[k];
    else if (mode === "dark") v = 1 - Lt[k];
    else if (mode === "height") v = py[k];
    else if (mode === "subject") v = (1 - far[k]) * (0.04 + 0.96 * (0.8 * bul[k] + 0.2 * S[k]));
    else { // the ground rises from the horizon to the bottom; objects stand on it and lean back
      const o = oWs[k], gw = 0.85 * (1 - yh), G = gw * gnd(py[k]) + (1 - gw) * bul[k], Ob = 0.88 * clamp01(gnd(base[k]) - 0.35 * (base[k] - py[k]) * hz) + 0.12 * bul[k];
      v = (1 - far[k]) * (0.03 + 0.97 * ((1 - o) * G + o * Ob));
      if (yh > 0.05) { // a salient thing rising above the horizon (a stair, a tower) recedes upward, so the slice can climb it
        const sm = smooth(0.3, 0.55, S[k]) * (1 - far[k]) * (1 - o) * (1 - smooth(yh + 0.05, yh + 0.15, py[k])), rise = clamp01(0.5 - 0.35 * (yh - py[k]) * hz);
        v += ((1 - far[k]) * (0.03 + 0.97 * rise) - v) * sm;
      }
      v = Math.max(v, 0.95 * frameS[k]);
    }
    D[k] = v;
  }
  dtFilter(D, steps, cols, rows, rows * 0.18, 0.4, 3); // smooth inside the forms, a step only at strong outlines
  if (mode === "auto" || mode === "subject") for (let k = 0; k < n; k++) D[k] *= 1 - far[k]; // the filter leaks a little into a big sky
  D.set(blur3(D, cols, rows, 1)); // no kinks: the contour is drawn from this field
  // stretched to 0..1 by the 1st and 99th percentile
  {
    const lo = kth(D, (n * 0.01) | 0), sp = Math.max(1e-3, kth(D, (n * 0.99) | 0) - lo);
    for (let k = 0; k < n; k++) D[k] = clamp01((D[k] - lo) / sp);
  }
  // even steps for Position: the far plateau takes the first 0.08, everything nearer is equalised over the rest
  let tf = 0, nf = 0;
  for (let k = 0; k < n; k++) if (far[k] > 0.5) nf++;
  if (mode !== "light" && mode !== "dark" && mode !== "height" && nf > n * 0.03) {
    const fv = new Float32Array(nf);
    for (let k = 0, c = 0; k < n; k++) if (far[k] > 0.5) fv[c++] = D[k];
    tf = Math.min(0.5, kthSmallest(fv, (nf * 0.95) | 0) + 0.03);
  }
  const NB = 1024, hist = new Float64Array(NB + 1);
  let tot = 0;
  for (let k = 0; k < n; k++) {
    if (D[k] > tf) {
      hist[Math.min(NB, Math.round(((D[k] - tf) / (1 - tf + 1e-6)) * NB))]++;
      tot++;
    }
  }
  const cdf = new Float32Array(NB + 1);
  for (let b = 0, c = 0; b <= NB; b++) cdf[b] = tot ? (c += hist[b]) / tot : b / NB;
  const f0 = tf > 0 ? 0.08 : 0;
  for (let k = 0; k < n; k++) {
    const v = D[k];
    if (v <= tf) D[k] = tf > 0 ? (v / tf) * f0 : 0;
    else {
      const t = ((v - tf) / (1 - tf + 1e-6)) * NB, b = Math.min(NB - 1, t | 0), fr = t - b, e = cdf[b] + (cdf[b + 1] - cdf[b]) * fr;
      D[k] = f0 + (1 - f0) * (0.6 * e + 0.4 * ((v - tf) / (1 - tf + 1e-6)));
    }
  }
  return { D, far };
}

/** The depth on the front's grid, twice the work grid's: the same for every Position, so it is kept with the depth. */
export function frontGrid(Dg: Float32Array, cols: number, rows: number, W: number, H: number) {
  const r2 = Math.min(H, rows * 2), c2 = Math.max(4, Math.round((W * r2) / H)), D2 = new Float32Array(c2 * r2), s2 = cols / c2;
  for (let j = 0, k = 0; j < r2; j++) for (let i = 0; i < c2; i++, k++) D2[k] = bilinear(Dg, cols, rows, (i + 0.5) * s2, (j + 0.5) * s2);
  return { D2, c2, r2 };
}

/** The front at depth f: the signed distance to it in pixels (+ behind it), on the front's grid. */
export function frontOf(Dg: Float32Array, cols: number, rows: number, f: number, W: number, H: number) {
  return frontAt(frontGrid(Dg, cols, rows, W, H), f, H);
}

export function frontAt({ D2, c2, r2 }: ReturnType<typeof frontGrid>, f: number, H: number) {
  const n2 = c2 * r2, M = new Uint8Array(n2), px2 = H / r2;
  for (let k = 0; k < n2; k++) M[k] = D2[k] < f ? 1 : 0;
  // pieces smaller than ~0.05 H on either side fold into their surround: no stray loops round a speck
  const minA = (0.05 * r2) ** 2 * 0.8;
  foldSmall(M, 1, c2, r2, minA);
  foldSmall(M, 0, c2, r2, minA);
  // behind the front, the distance to the nearest cell ahead of it; ahead, to the nearest behind
  const E = distanceTo(M, 1, c2, r2, distanceTo(M, 0, c2, r2, new Float32Array(n2), 1), 0), SD0 = new Float32Array(n2);
  for (let k = 0; k < n2; k++) SD0[k] = (M[k] ? E[k] - 0.5 : 0.5 - E[k]) * px2;
  return { SD: blur3(SD0, c2, r2, 1), c2, r2 };
}

const PICK = `
uniform sampler2D u_pic;
uniform vec2 u_full;
void main() { // the picture's pixel under each cell's centre
  vec2 g = vec2(u_size);
  o_col = texelFetch(u_pic, ivec2(min(u_full - 1.0, floor((gl_FragCoord.xy / g) * u_full))), 0);
}`;

const LINE = `
uniform sampler2D u_f; // depth, its slope across and down per pixel, the wash's wobble
uniform sampler2D u_sd; // the signed distance to the front, in pixels
uniform sampler2D u_rim;
uniform vec2 u_full;
uniform float u_wp;
// the line at pixel at: the depth's slope (a), how it grazes, its width, and where the pixel lies across it (u)
float lineAt(vec2 at, out vec4 f, out float graze, out float u) {
  float sc = float(textureSize(u_f, 0).x) / u_full.x, t2 = float(textureSize(u_sd, 0).x) / u_full.x;
  float sd = bilin(u_sd, (at + 0.5) * t2).r;
  f = bilin(u_f, (at + 0.5) * sc);
  float gm = length(f.yz) + 1e-7;
  graze = 1.0 / (1.0 + gm * u_full.y / 3.0);
  float wr = u_wp * (0.75 + 0.6 * graze);
  u = sd / (sd > 0.0 ? wr * 1.25 : wr); // wider and brighter where the plane grazes a surface
  return sd;
}
// the rim's colour and its share at u
vec4 rimAt(float u, float graze) {
  float ua = abs(u), br = 0.86 + 0.24 * graze, al = min(1.0, 0.97 * br) * (1.0 - smooth01(0.5, 1.05, ua));
  return vec4(texelFetch(u_rim, ivec2(min(255, int(ua * 243.0)), 0), 0).rgb, ua < 1.05 ? al : 0.0);
}`;

const EMIT = `
${LINE}
void main() { // the rim's light, its pearl core counted most, summed over a block of 4 × 4 pixels
  ivec2 b = ivec2(gl_FragCoord.xy);
  vec3 sum = vec3(0.0);
  for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) {
    vec2 at = vec2(b * 4 + ivec2(i, j));
    if (at.x >= u_full.x || at.y >= u_full.y) continue;
    vec4 f;
    float graze, u;
    lineAt(at, f, graze, u);
    vec4 rim = rimAt(u, graze);
    float ua = abs(u), br = 0.86 + 0.24 * graze;
    sum += rim.rgb * rim.a * br * (1.0 + 0.8 * (1.0 - smooth01(0.0, 0.35, ua)));
  }
  o_col = vec4(sum / 16.0 / 255.0, 1.0);
}`;

const SCAN = `
${LINE}
${FIELDS_GLSL}
uniform sampler2D u_pic;
uniform sampler2D u_wash;
uniform sampler2D u_b1;
uniform sampler2D u_b2;
uniform float u_at;
uniform float u_td;
uniform float u_lens;
uniform float u_dim;
vec3 picAt(vec2 p) { return bilin(u_pic, p + 0.5).rgb * 255.0; }
vec3 scan(vec2 at) {
  vec3 c = texelFetch(u_pic, ivec2(at), 0).rgb * 255.0;
  vec4 f;
  float graze, u, sd = lineAt(at, f, graze, u);
  if (sd > -u_wp * 3.2) { // only near the line or behind it is anything drawn
    if (u < 0.0 && u > -2.2 && u_lens > 0.0) { // the lens just ahead: the near side stretched toward the line, colours split
      float gm = length(f.yz) + 1e-7, b = sin(3.14159265 * -u / 2.2), dl = u_lens * b;
      vec2 dir = f.yz / gm;
      vec3 s = vec3(0.0);
      for (int k = 0; k < 5; k++) {
        float t = 0.2 + 0.4 * float(k);
        s += vec3(picAt(at + dir * dl * t * 1.5).r, picAt(at + dir * dl * t).g, picAt(at + dir * dl * t * 0.5).b);
      }
      c += (s / 5.0 - c) * 0.9 * b;
    }
    if (sd > 0.0) { // the wash behind the front: the picture lifted and tinted (never darker than it was), its own light kept
      float gap = max(0.0, u_at - f.x), v = gap / u_td, a = 0.9 * (0.45 + 0.55 * exp(-1.4 * v * v)) * smooth01(0.2, 1.1, u);
      float ph = 1.0 - 0.75 * (1.0 - exp(-1.6 * v)) + f.w * 0.6;
      vec3 w = texelFetch(u_wash, ivec2(int(fract(ph) * 511.0), 0), 0).rgb;
      float lb = dot(c, vec3(0.2126, 0.7152, 0.0722)) / 255.0;
      c = max(c, c + (w * (0.86 + 0.2 * lb) + c * 0.25 - c) * a);
    } else c *= u_dim;
    vec4 rim = rimAt(u, graze);
    c += (rim.rgb - c) * rim.a;
  } else c *= u_dim;
  c = roundEven(clamp(c, 0.0, 255.0)) / 255.0;
  // the bloom: the rim's light blurred at two sizes, screened
  vec2 p = (at + 0.5) * vec2(textureSize(u_b1, 0)) / u_full; // his canvas drew the blocks over the frame
  vec3 bl = clamp((fieldsAt(u_b1, p).rgb * 0.5 + fieldsAt(u_b2, p).rgb * 0.6) * vec3(0.55, 0.45, 0.52), 0.0, 1.0);
  return 1.0 - (1.0 - c) * (1.0 - bl);
}
${averagedMain("scan")}`;

/** The cube root of each byte's linear light. */
const CBRT = Float64Array.from(LINEAR, (v) => Math.cbrt(v));

/** The work grid from the picture read at twice its size: toned as his framePx, shrunk as softly as his canvas, in L, A and B, softened. */
function labGrid(g2: Uint8Array, cols: number, rows: number, tone: { readonly contrast: number; readonly light: number; readonly invert: boolean }) {
  const { contrast, light, invert } = tone, lut = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    const v = Math.round(Math.max(0, Math.min(255, (i - 128) * contrast + 128 + light * 255)));
    lut[i] = invert ? 255 - v : v;
  }
  const toned = new Uint8Array(g2.length);
  for (let i = 0; i < g2.length; i += 4) {
    toned[i] = lut[g2[i]];
    toned[i + 1] = lut[g2[i + 1]];
    toned[i + 2] = lut[g2[i + 2]];
    toned[i + 3] = 255;
  }
  const g = shrunk(toned, cols * 2, rows * 2, cols, rows), n = cols * rows, Lc = new Float32Array(n), Ac = new Float32Array(n), Bc = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const r = g[k * 4], gg = g[k * 4 + 1], b = g[k * 4 + 2];
    Lc[k] = Math.cbrt(0.2126 * LINEAR[r] + 0.7152 * LINEAR[gg] + 0.0722 * LINEAR[b]);
    Ac[k] = (CBRT[r] - CBRT[gg]) * 0.6;
    Bc[k] = (CBRT[gg] - CBRT[b]) * 0.4;
  }
  return { L: blur(Lc, cols, rows, 1), A: blur(Ac, cols, rows, 1), B: blur(Bc, cols, rows, 1) };
}

/** Per picture and tone: the work grid (depth, its slopes, the wash) and the depth on the front's grid. */
type Fields = { F: Float32Array; G2: ReturnType<typeof frontGrid> };
const depths: Kept<Fields> = new WeakMap();
const fronts: Kept<ReturnType<typeof frontAt>> = new WeakMap();
const RIM_LUT = ramp(RIM, 256), WASH_LUT = ramp(WASH, 512);

const depthscan: Effect = {
  shaders: [PICK, EMIT, SCAN, ...TONED_SHADERS],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values, seed } = input, tone = steadyTone(input.tone), mode = choice(values, "depth") as Depth;
    const rows = Math.min(H, 360), cols = Math.max(4, Math.round((W * rows) / H)), n = cols * rows;
    const pic = tonedPicture(gpu, input, W, H);
    const key = `${W}x${H}|${mode}|${tone.contrast}|${tone.light}|${tone.invert}|${seed}`, anchor = readGrid(gpu, input.source, cols * 2, rows * 2);
    const { F, G2 } = keptFor(depths, anchor, key, () => {
      const { L, A, B } = labGrid(anchor, cols, rows, tone), Dp = depthOf(L, A, B, cols, rows, mode);
      // the subject is the nearest thing (Auto or Subject): its depth lifted to 0.6..1, softened at its outline
      let D = Dp.D;
      const su = mode === "auto" || mode === "subject" ? subjectOf(gpu, input.source, input.full) : null;
      if (su && su.conf > 0) {
        const Mb = blur(su.mask, su.cols, su.rows, 1);
        D = new Float32Array(Dp.D);
        for (let j = 0, k = 0; j < rows; j++) {
          for (let i = 0; i < cols; i++, k++) {
            const m = smooth(0.1, 0.45, bilinear(Mb, su.cols, su.rows, ((i + 0.5) * su.cols) / cols, ((j + 0.5) * su.rows) / rows)) * su.conf;
            D[k] = Math.max(D[k], D[k] + (0.6 + 0.4 * D[k] - D[k]) * m);
          }
        }
      }
      // the depth's slope per pixel, and the wash's slow wobble plus the picture's own light, so forms show through as colour
      const sc = cols / W, picked = gpu.target(cols, rows);
      gpu.draw(PICK, picked, { u_pic: pic, u_full: [W, H] });
      const px = gpu.read(picked) as Uint8Array;
      gpu.release(picked);
      const Lg = new Float32Array(n);
      for (let k = 0; k < n; k++) Lg[k] = (0.2126 * px[k * 4] + 0.7152 * px[k * 4 + 1] + 0.0722 * px[k * 4 + 2]) / 255;
      const Lgb = blur3(Lg, cols, rows, Math.max(1, Math.round(rows * 0.01))), r0 = mulberry32(seed * 53 + 11), ox = r0() * 100, oy = r0() * 100, q = 2.2 / rows;
      const out = new Float32Array(n * 4);
      for (let j = 0, k = 0; j < rows; j++) {
        for (let i = 0; i < cols; i++, k++) {
          const gx = (D[i < cols - 1 ? k + 1 : k] - D[i > 0 ? k - 1 : k]) * (i > 0 && i < cols - 1 ? 0.5 : 1) * sc;
          const gy = (D[j < rows - 1 ? k + cols : k] - D[j > 0 ? k - cols : k]) * (j > 0 && j < rows - 1 ? 0.5 : 1) * sc;
          const nz = (valueNoise(i * q + ox, j * q + oy) * 0.65 + valueNoise(i * q * 2.7 + oy, j * q * 2.7 + ox) * 0.35 - 0.5) * 1.3 + (Lgb[k] - 0.15) * 0.6;
          out.set([D[k], gx, gy, nz], k * 4);
        }
      }
      return { F: out, G2: frontGrid(D, cols, rows, W, H) };
    });
    const at = 0.01 + 0.98 * num(values, "at"), front = keptFor(fronts, anchor, `${key}|${at}`, () => frontAt(G2, at, H));
    const f = gpu.uploadKept(cols, rows, "rgba32f", F), sd = gpu.uploadKept(front.c2, front.r2, "r32f", front.SD);
    const rim = gpu.uploadKept(256, 1, "rgba32f", RIM_LUT), wash = gpu.uploadKept(512, 1, "rgba32f", WASH_LUT), wp = H * (0.008 + 0.026 * num(values, "width"));
    const ew = Math.ceil(W / 4), eh = Math.ceil(H / 4), emit = gpu.target(ew, eh, gpu.float);
    const line = { u_f: f, u_sd: sd, u_rim: rim, u_full: [W, H], u_wp: wp };
    gpu.draw(EMIT, emit, line);
    const b1: Surface = boxBlur(gpu, emit, Math.max(1, Math.round((H * 0.007) / 4)), 3), b2: Surface = boxBlur(gpu, emit, Math.max(1, Math.round((H * 0.024) / 4)), 3);
    const out = gpu.target(input.size.width, input.size.height);
    gpu.draw(SCAN, out, {
      ...line,
      u_pic: pic,
      u_wash: wash,
      u_b1: b1,
      u_b2: b2,
      u_at: at,
      u_td: 0.08 + 0.6 * num(values, "trail"),
      u_lens: num(values, "lens") * H * 0.04,
      u_dim: 1 - 0.55 * num(values, "dim"),
    });
    gpu.release(pic, f, sd, rim, wash, emit, b1, b2);
    return out;
  },
};

export default depthscan;
