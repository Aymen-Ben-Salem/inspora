import type { Gpu } from "../gpu/gpu";
import type { Source } from "../gpu/passes";
import { blur, blur3, smooth } from "../grid";
import { ringGround } from "./ground";
import { type Kept, keptFor } from "./kept";
import { oklabOfBytes } from "./oklab";
import { readGrid } from "./read";

// The subject keyed off its ground, on a coarse grid: the ground modelled from the frame's edge ring as a Coons patch of
// its four sides in OKLab (a gradient, a vignette or a horizon that crosses the sides stays ground), refined twice into
// a local ground map from the cells that match it; the subject is what differs. `conf` says how far to trust it: a busy
// edge ring, or a key that covers most of the frame or none of it, lowers it. His `gramKey_photogram` and
// `glowKey_heatglow` (effects.js at dd71277, the same function twice), for Photogram and Heat glow.

/** Where the subject lies on a coarse grid (`data`, RGBA bytes), keyed off a ground modelled from the edge ring, and how far to trust it. */
export type Key = { cols: number; rows: number; data: Uint8Array; M: Float32Array; G: Float32Array[]; t: number; conf: number };

/** Otsu's split of 64 bins: the bin edge, 0..64, with the most variance between the two sides. */
export function otsu64(h: Float64Array, count: number): number {
  let sum = 0;
  for (let i = 0; i < 64; i++) sum += i * h[i];
  let wB = 0, sB = 0, best = 0, t = 32;
  for (let i = 0; i < 64; i++) {
    wB += h[i];
    if (!wB) continue;
    const wF = count - wB;
    if (!wF) break;
    sB += i * h[i];
    const v = wB * wF * (sB / wB - (sum - sB) / wF) ** 2;
    if (v > best) [best, t] = [v, i + 0.5];
  }
  return t;
}

/** The subject keyed off the ground, on the grid `data` (RGBA bytes, cols × rows). */
export function keyOf(data: Uint8Array, cols: number, rows: number): Key {
  const n = cols * rows, C = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  for (let i = 0; i < n; i++) {
    const o = oklabOfBytes(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
    C[0][i] = o[0];
    C[1][i] = o[1] * 1.7;
    C[2][i] = o[2] * 1.7;
  }
  const Cb = C.map((g) => blur(g, cols, rows, 1)), rw = Math.max(2, Math.round(rows * 0.06)), G = Cb.map((g) => Float32Array.from(ringGround(g, cols, rows, rw))); // kept in floats, as his
  const E = new Float32Array(n), dist = () => {
    for (let i = 0; i < n; i++) E[i] = Math.hypot(Cb[0][i] - G[0][i], Cb[1][i] - G[1][i], Cb[2][i] - G[2][i]);
  };
  const otsu = () => {
    let mx = 1e-6;
    for (let i = 0; i < n; i++) if (E[i] > mx) mx = E[i];
    const h = new Float64Array(64);
    for (let i = 0; i < n; i++) h[Math.min(63, ((E[i] / mx) * 64) | 0)]++;
    return (otsu64(h, n) / 64) * mx;
  };
  dist();
  let t = Math.max(0.04, otsu());
  const rb = Math.max(2, Math.round(rows * 0.15));
  for (let it = 0; it < 2; it++) { // a local ground map from the cells that look like ground; where the subject fills the window, the patch stays
    const w = new Float32Array(n);
    for (let i = 0; i < n; i++) w[i] = 1 - smooth(t * 0.5, t * 1.1, E[i]);
    const bw = blur3(w, cols, rows, rb);
    for (let c = 0; c < 3; c++) {
      const wc = new Float32Array(n);
      for (let i = 0; i < n; i++) wc[i] = w[i] * Cb[c][i];
      const b = blur3(wc, cols, rows, rb);
      for (let i = 0; i < n; i++) G[c][i] = (b[i] + 0.05 * G[c][i]) / (bw[i] + 0.05);
    }
    dist();
    t = Math.max(0.04, otsu());
  }
  // pieces that run into the frame's sides or top and hold little near the middle are ground (a window, a table edge)
  type Piece = { mass: number; edge: number; area: number; x0: number; x1: number; y0: number; y1: number; sx: number; sy: number };
  const lab = new Int32Array(n).fill(-1), comps: Piece[] = [], st: number[] = [], t6 = t * 0.7;
  for (let i0 = 0; i0 < n; i0++) {
    if (lab[i0] >= 0 || E[i0] <= t6) continue;
    const id = comps.length, cp: Piece = { mass: 0, edge: 0, area: 0, x0: 1e9, x1: -1, y0: 1e9, y1: -1, sx: 0, sy: 0 };
    comps.push(cp);
    lab[i0] = id;
    st.push(i0);
    while (st.length) {
      const i = st.pop()!, x = i % cols, y = (i / cols) | 0, ex = (x + 0.5) / cols - 0.5, ey = (y + 0.5) / rows - 0.5;
      cp.area++;
      cp.sx += x;
      cp.sy += y;
      cp.x0 = Math.min(cp.x0, x);
      cp.x1 = Math.max(cp.x1, x);
      cp.y0 = Math.min(cp.y0, y);
      cp.y1 = Math.max(cp.y1, y);
      cp.mass += Math.min(E[i], t * 3) * Math.exp(-(ex * ex + ey * ey) / 0.08);
      if (y === 0 || x === 0 || x === cols - 1) cp.edge++;
      for (const j of [x > 0 ? i - 1 : -1, x < cols - 1 ? i + 1 : -1, y > 0 ? i - cols : -1, y < rows - 1 ? i + cols : -1]) {
        if (j >= 0 && lab[j] < 0 && E[j] > t6) {
          lab[j] = id;
          st.push(j);
        }
      }
    }
  }
  let main = -1, best = 0;
  comps.forEach((c, i) => {
    if (c.mass > best) [best, main] = [c.mass, i];
  });
  const M = new Float32Array(n), mc = comps[main] ?? { x0: 0, x1: cols, y0: 0, y1: rows };
  const outside = (c: Piece) => {
    const x = c.sx / c.area, y = c.sy / c.area;
    return x < mc.x0 || x > mc.x1 || y < mc.y0 || y > mc.y1;
  }; // a speck off the subject's box
  let area = 0;
  for (let i = 0; i < n; i++) {
    const c = lab[i];
    let k = smooth(t * 0.7, t * 1.3, E[i]);
    if (c >= 0 && c !== main && ((comps[c].mass < best * 0.25 && comps[c].edge > 0) || (comps[c].area < n * 0.008 && outside(comps[c])))) k *= 0.15; // specks of the ground (tufts of grass) too
    M[i] = k;
    area += k;
  }
  { // holes: ground cells the subject closes round (a dark chest inside a chrome rim, a face inside its hair) are subject
    const Dl = blur(Float32Array.from(M, (v) => +(v > 0.3)), cols, rows, Math.max(1, Math.round(rows * 0.035))); // closed over gaps of ~7% of the height first
    const seen = new Uint8Array(n), q: number[] = [];
    for (let i = 0; i < n; i++) {
      const x = i % cols, y = (i / cols) | 0;
      if ((x === 0 || y === 0 || x === cols - 1 || y === rows - 1) && Dl[i] < 0.12) {
        seen[i] = 1;
        q.push(i);
      }
    }
    while (q.length) {
      const i = q.pop()!, x = i % cols, y = (i / cols) | 0;
      for (const j of [x > 0 ? i - 1 : -1, x < cols - 1 ? i + 1 : -1, y > 0 ? i - cols : -1, y < rows - 1 ? i + cols : -1]) {
        if (j >= 0 && !seen[j] && Dl[j] < 0.12) {
          seen[j] = 1;
          q.push(j);
        }
      }
    }
    for (let i = 0; i < n; i++) {
      if (!seen[i] && Dl[i] < 0.12) {
        area += 1 - M[i];
        M[i] = 1;
      }
    }
  }
  area /= n;
  // trust: the edge ring is smooth (a studio ground, a sky, a wall) and the key holds a real subject, not most of the frame
  let tex = 0, nr = 0;
  const Lb2 = blur(C[0], cols, rows, 2);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      if (x >= rw && x < cols - rw && y >= rw && y < rows - rw) continue;
      const i = y * cols + x;
      tex += Math.abs(C[0][i] - Lb2[i]);
      nr++;
    }
  }
  tex /= nr;
  const conf = (1 - smooth(0.02, 0.035, tex)) * smooth(0.015, 0.05, area) * (1 - smooth(0.55, 0.75, area));
  return { cols, rows, data, M, G, t, conf };
}

const mitchell = (x: number) => { // the Mitchell–Netravali cubic, B = C = 1/3
  x = Math.abs(x);
  return x < 1 ? (7 * x ** 3 - 12 * x * x + 16 / 3) / 6 : x < 2 ? ((-7 / 3) * x ** 3 + 12 * x * x - 20 * x + 32 / 3) / 6 : 0;
};

/**
 * One direction of a Mitchell shrink: `lines` lines of `n` RGBA cells, `along` apart, to `m` cells each. The taps are
 * worked out once for every output cell (at most perCell each), and the lines walked in the order they lie in memory.
 */
function shrinkLines(src: ArrayLike<number>, n: number, m: number, lines: number, along: number, across: number, outAlong: number, outAcross: number, out: Float32Array) {
  const f = n / m, perCell = Math.floor(4 * f) + 2, at = new Int32Array(m * perCell), wt = new Float64Array(m * perCell), cnt = new Int32Array(m), sum = new Float64Array(m);
  for (let o = 0; o < m; o++) {
    const c = (o + 0.5) * f - 0.5, lo = Math.ceil(c - 2 * f), hi = Math.floor(c + 2 * f);
    let w = 0, t = o * perCell;
    for (let i = lo; i <= hi; i++, t++) {
      const k = mitchell((i - c) / f);
      at[t] = Math.min(n - 1, Math.max(0, i)) * along * 4;
      wt[t] = k;
      w += k;
    }
    cnt[o] = t - o * perCell;
    sum[o] = w;
  }
  const cell = (l: number, o: number) => {
    const base = l * across * 4, to = (l * outAcross + o * outAlong) * 4, t0 = o * perCell, t1 = t0 + cnt[o], w = sum[o];
    for (let ch = 0; ch < 4; ch++) {
      let acc = 0;
      for (let t = t0; t < t1; t++) acc += wt[t] * src[base + at[t] + ch];
      out[to + ch] = acc / w;
    }
  };
  if (along === 1) for (let l = 0; l < lines; l++) for (let o = 0; o < m; o++) cell(l, o); // along the rows: a row at a time
  else for (let o = 0; o < m; o++) for (let l = 0; l < lines; l++) cell(l, o); // down the columns: neighbouring columns together
}

/**
 * A grid shrunk with a Mitchell cubic (to cols × rows, from a box-averaged grid twice as large): the softness of his
 * canvas's high-quality shrink. The key's trust reads the texture of the frame's edge, and a box average alone leaves
 * enough of it to doubt a plain sky (an oak against the sky printed the sky as a sheet of cells).
 */
export function shrunk(g: Uint8Array, sc: number, sr: number, cols: number, rows: number): Uint8Array {
  const h = new Float32Array(cols * sr * 4), v = new Float32Array(cols * rows * 4);
  shrinkLines(g, sc, cols, sr, 1, sc, 1, cols, h);
  shrinkLines(h, sr, rows, cols, cols, 1, cols, 1, v);
  const out = new Uint8Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = Math.round(Math.min(255, Math.max(0, v[i])));
  return out;
}

const keys: Kept<Key> = new WeakMap();

/**
 * The key of the source as it is drawn `width` × `height`, on a grid `rows` tall: read box-averaged at twice that and
 * shrunk (see shrunk), kept with the source's grid.
 */
export function subjectKey(gpu: Gpu, source: Source, width: number, height: number, rows = 90): Key {
  const cols = Math.max(4, Math.round((width * rows) / height)), grid = readGrid(gpu, source, cols * 2, rows * 2);
  return keptFor(keys, grid, `${cols}x${rows}`, () => keyOf(shrunk(grid, cols * 2, rows * 2, cols, rows), cols, rows));
}
