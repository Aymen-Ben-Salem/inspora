import type { Rgb } from "../engine/colour";
import { type Effect, type EffectInput, num } from "../engine/effect";
import type { Gpu, Surface } from "../engine/gpu/gpu";
import { boxBlur } from "../engine/gpu/passes";
import { blur, tunedColours } from "../engine/grid";
import { averagedMain } from "../engine/helpers/averaged";
import { FIELDS_GLSL, softNoise } from "../engine/helpers/fields";
import { oklabOfBytes, oklabOfBytesInto, unlab, unlabInto } from "../engine/helpers/oklab";
import { labGap, quantise } from "../engine/helpers/quantise";
import { readGrid } from "../engine/helpers/read";
import { kthSmallest } from "../engine/helpers/ground";
import { guidedEach } from "../engine/helpers/tone-ea";
import { mulberry32 } from "../engine/random";

// Screen print: flat inks pulled through a screen one at a time, each stencil cut smooth and laid a touch off register.
// Ported from his `drawScreen` as his Nov 29 fix left it (effects.js at dd71277): the colours are smoothed edge-aware
// first, so shapes and not mottle go to the inks; a plain backdrop prints as one flat ground ink and the subject gets
// all the inks of its own; a busy scene is split by colour across the whole frame. The inks are picked on the CPU from
// a coarse grid; the stencils are made from each cell's ink, cut and printed on the GPU.

type Tone = EffectInput["tone"];
type Lab3 = readonly [Float32Array, Float32Array, Float32Array];

/** The most inks a print can take: six from Inks and a ground ink. */
const MAX_INKS = 7;

/** Solves A x = b by Gaussian elimination with partial pivoting; A is m × m, its rows as arrays. */
function solve(A: number[][], b: number[]): number[] {
  const m = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < m; c++) {
    let p = c;
    for (let r = c + 1; r < m; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const v = M[c][c] || 1e-9;
    for (let r = 0; r < m; r++) {
      if (r === c) continue;
      const f = M[r][c] / v;
      for (let k = c; k <= m; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((r, i) => r[m] / (r[i] || 1e-9));
}

type Backdrop = { readonly on: false } | { readonly on: true; readonly ground: Uint8Array; readonly distance: Float32Array; readonly near: number };

/**
 * A plain ground behind the subject, as a poster printer would cut it (his `spGround`): a cubic surface per OKLab
 * channel fitted robustly to the frame's edge ring, so a gradient or a vignette is still ground. The ground is every
 * cell near that surface and joined to the ring through such cells, stopped at edges; the surface is refitted as it
 * grows. Off when under 70% of the ring fits (a busy or cropped scene) or when more than three things stand on it.
 */
function plainBackdrop(S: Lab3, cols: number, rows: number): Backdrop {
  const n = cols * rows, ring = Math.max(1, Math.round(Math.min(cols, rows) * 0.05)), NB = 10;
  const ringCells: number[] = [];
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) if (x < ring || x >= cols - ring || y < ring || y >= rows - ring) ringCells.push(y * cols + x);
  const R = Int32Array.from(ringCells), [S0, S1, S2] = S;
  // the cubic's terms at each column and row: 1, x, y, xy, x², y², x³, x²y, xy², y³ with x and y across the frame from -0.5
  const X = Float64Array.from({ length: cols }, (_, x) => x / cols - 0.5), Y = Float64Array.from({ length: rows }, (_, y) => y / rows - 0.5), f = new Float64Array(NB);
  const basis = (i: number) => {
    const x = X[i % cols], y = Y[(i / cols) | 0];
    f[0] = 1;
    f[1] = x;
    f[2] = y;
    f[3] = x * y;
    f[4] = x * x;
    f[5] = y * y;
    f[6] = x * x * x;
    f[7] = x * x * y;
    f[8] = x * y * y;
    f[9] = y * y * y;
    return f;
  };
  // the ring's terms, worked out once for its four fits
  const ringTerms = new Float64Array(R.length * NB);
  R.forEach((i, j) => ringTerms.set(basis(i), j * NB));
  /**
   * The least-squares cubic of each channel on the first `count` cells: NB coefficients a channel, in one array. A
   * cell's terms are read from the ring's (`ringAt`: each cell's place in the ring) or worked out.
   */
  const fitOn = (cells: ArrayLike<number>, count: number, ringAt: ArrayLike<number> | null) => {
    const A = new Float64Array(NB * NB), bb = new Float64Array(3 * NB);
    for (let q = 0; q < count; q++) {
      const i = cells[q], b = ringAt ? ringTerms : basis(i), o = ringAt ? ringAt[q] * NB : 0, s0 = S0[i], s1 = S1[i], s2 = S2[i];
      for (let a = 0; a < NB; a++) {
        const ba = b[o + a];
        bb[a] += ba * s0;
        bb[NB + a] += ba * s1;
        bb[2 * NB + a] += ba * s2;
        for (let c = a; c < NB; c++) A[a * NB + c] += ba * b[o + c];
      }
    }
    const rowsOfA = Array.from({ length: NB }, (_, a) => Array.from({ length: NB }, (_, c) => (c >= a ? A[a * NB + c] : A[c * NB + a])));
    for (let a = 0; a < NB; a++) rowsOfA[a][a] += 1e-6;
    const coef = new Float64Array(3 * NB);
    for (let ch = 0; ch < 3; ch++) coef.set(solve(rowsOfA, Array.from(bb.subarray(ch * NB, ch * NB + NB))), ch * NB);
    return coef;
  };
  /** How far cell i, at x and y across the frame, lies from the fitted surface: its terms written out, in basis order. */
  const distAt = (c: Float64Array, i: number, x: number, y: number) => {
    const xy = x * y, xx = x * x, yy = y * y, xxx = xx * x, xxy = xx * y, xyy = xy * y, yyy = yy * y;
    const v0 = c[0] + c[1] * x + c[2] * y + c[3] * xy + c[4] * xx + c[5] * yy + c[6] * xxx + c[7] * xxy + c[8] * xyy + c[9] * yyy;
    const v1 = c[10] + c[11] * x + c[12] * y + c[13] * xy + c[14] * xx + c[15] * yy + c[16] * xxx + c[17] * xxy + c[18] * xyy + c[19] * yyy;
    const v2 = c[20] + c[21] * x + c[22] * y + c[23] * xy + c[24] * xx + c[25] * yy + c[26] * xxx + c[27] * xxy + c[28] * xyy + c[29] * yyy;
    return Math.sqrt((S0[i] - v0) ** 2 + (S1[i] - v1) ** 2 + (S2[i] - v2) ** 2);
  };
  const dist = (coef: Float64Array, i: number) => distAt(coef, i, X[i % cols], Y[(i / cols) | 0]);
  // robust: refit on the ring cells that fit, drop those that stray (a subject touching the edge)
  let use = R, useAt = Int32Array.from(R, (_, j) => j), coef = new Float64Array(0), sig = 0, inlier: Uint8Array | null = null;
  const res = new Float64Array(R.length);
  for (let it = 0; it < 4; it++) {
    coef = fitOn(use, use.length, useAt);
    for (let j = 0; j < R.length; j++) res[j] = dist(coef, R[j]);
    const kept = inlier, fitted = kept ? res.filter((_, j) => kept[j] === 1) : res.slice();
    sig = fitted.length ? kthSmallest(fitted, (fitted.length * 0.5) | 0) || 0 : 0;
    const cut = Math.max(0.03, sig * 3), next: number[] = [], nextAt: number[] = [];
    inlier = new Uint8Array(R.length);
    for (let j = 0; j < R.length; j++)
      if (res[j] < cut) {
        next.push(R[j]);
        nextAt.push(j);
        inlier[j] = 1;
      }
    use = Int32Array.from(next);
    useAt = Int32Array.from(nextAt);
  }
  if (!(use.length / R.length >= 0.7 && sig < 0.02)) return { on: false };
  // the fill stops at edges: a cell whose colour changes fast (over 2 cells) is never ground, so a subject that mirrors
  // the backdrop keeps its silhouette, and the subject's rim always takes a subject ink: its outline
  const Gm = new Float32Array(n), e = 2;
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      const xa = Math.max(0, x - e), xb = Math.min(cols - 1, x + e), ya = Math.max(0, y - e), yb = Math.min(rows - 1, y + e);
      let g2 = 0;
      for (const L of S) {
        const gx = L[y * cols + xb] - L[y * cols + xa], gy = L[yb * cols + x] - L[ya * cols + x];
        g2 += gx * gx + gy * gy;
      }
      Gm[y * cols + x] = Math.sqrt(g2);
    }
  const near = Math.min(0.08, Math.max(0.04, sig * 4)), EDGE = 0.035, D = new Float32Array(n), ground = new Uint8Array(n), stack = new Int32Array(n);
  /** Spreads the ground from the cells on the stack (top of them given) to every cell beside it that passes `ok`. */
  const grow = (top: number, ok: (j: number) => boolean) => {
    const reach = (j: number) => {
      if (!ground[j] && ok(j)) {
        ground[j] = 1;
        stack[top++] = j;
      }
    };
    while (top) {
      const i = stack[--top], x = i % cols;
      if (x > 0) reach(i - 1);
      if (x < cols - 1) reach(i + 1);
      if (i >= cols) reach(i - cols);
      if (i < n - cols) reach(i + cols);
    }
  };
  // grow from the ring, then refit the surface on all of the ground so far and grow again: the model learns the
  // backdrop's inner light (a vignette brighter in the middle) instead of leaving a pale oval round the subject
  const ok = (j: number) => D[j] < near && Gm[j] < EDGE, sampled = new Int32Array(Math.ceil(n / 3));
  for (let round = 0; round < 3; round++) {
    for (let y = 0, i = 0; y < rows; y++) for (let x = 0; x < cols; x++, i++) D[i] = distAt(coef, i, X[x], Y[y]);
    ground.fill(0);
    let top = 0;
    for (const i of R)
      if (ok(i) && !ground[i]) {
        ground[i] = 1;
        stack[top++] = i;
      }
    grow(top, ok);
    if (round < 2) {
      let count = 0;
      for (let i = 0; i < n; i += 3) if (ground[i]) sampled[count++] = i;
      if (count > NB * 4) coef = fitOn(sampled, count, null);
    }
  }
  // a cell left out, yet three cells or more from any edge, near the ground's colour and reached from the ground without
  // crossing an edge, is backdrop too (a soft pool of light on the wall); the inside of an outline keeps its inks
  const nearEdge = blur(Float32Array.from(Gm, (g) => (g >= EDGE ? 1 : 0)), cols, rows, 3);
  let top = 0;
  for (let i = 0; i < n; i++) if (ground[i]) stack[top++] = i;
  grow(top, (j) => nearEdge[j] < 1e-6 && D[j] < near * 2.5);
  // a backdrop holds one or two things (a product and its shadow, a head); clouds in a sky or things scattered on a
  // field make a scene, better split by colour across the whole frame: more than three islands means no ground
  const seen = new Uint8Array(n);
  let islands = 0;
  for (let s0 = 0; s0 < n && islands <= 3; s0++) {
    if (ground[s0] || seen[s0]) continue;
    let size = 0, touches = false;
    top = 0;
    stack[top++] = s0;
    seen[s0] = 1;
    while (top) {
      const i = stack[--top], x = i % cols;
      size++;
      if (x === 0 || x === cols - 1 || i < cols || i >= n - cols) touches = true;
      for (const j of [x > 0 ? i - 1 : -1, x < cols - 1 ? i + 1 : -1, i >= cols ? i - cols : -1, i < n - cols ? i + cols : -1])
        if (j >= 0 && !ground[j] && !seen[j]) {
          seen[j] = 1;
          stack[top++] = j;
        }
    }
    if (!touches && size > n * 0.002) islands++;
  }
  return islands > 3 ? { on: false } : { on: true, ground, distance: D, near };
}

/**
 * The subject's inks (his `spInks`): k-means in OKLab with lightness counted double (a printer separates by value
 * first), seeded at even steps of lightness across the subject's own 2–98% range, so the darkest shadow and the
 * lightest highlight each keep an ink however few cells they cover. No random seeding.
 */
function subjectInks(S: Lab3, idx: Int32Array, k: number): { lab: Uint8Array; inks: Rgb[] } {
  const m = idx.length, [S0, S1, S2] = S, Ls = new Float32Array(m);
  for (let q = 0; q < m; q++) Ls[q] = S0[idx[q]];
  Ls.sort();
  const lo = Ls[(m * 0.02) | 0], hi = Ls[Math.min(m - 1, (m * 0.98) | 0)], C = new Float64Array(k * 3);
  for (let j = 0; j < k; j++) {
    const L = k === 1 ? (lo + hi) / 2 : lo + ((hi - lo) * j) / (k - 1);
    let a = 0, b = 0, c = 0;
    for (let q = 0; q < m; q++) {
      const i = idx[q];
      if (Math.abs(S0[i] - L) < 0.03) {
        a += S1[i];
        b += S2[i];
        c++;
      }
    }
    C[j * 3] = L;
    C[j * 3 + 1] = c ? a / c : 0;
    C[j * 3 + 2] = c ? b / c : 0;
  }
  const lab = new Uint8Array(m), acc = new Float64Array(k * 4);
  for (let it = 0; it < 4; it++) {
    acc.fill(0);
    for (let q = 0; q < m; q++) {
      const i = idx[q], s0 = S0[i], s1 = S1[i], s2 = S2[i];
      let bj = 0, bd = Infinity;
      for (let j = 0; j < k; j++) {
        const d = 4 * (s0 - C[j * 3]) ** 2 + (s1 - C[j * 3 + 1]) ** 2 + (s2 - C[j * 3 + 2]) ** 2;
        if (d < bd) {
          bd = d;
          bj = j;
        }
      }
      lab[q] = bj;
      acc[bj * 4] += s0;
      acc[bj * 4 + 1] += s1;
      acc[bj * 4 + 2] += s2;
      acc[bj * 4 + 3]++;
    }
    if (it < 3) for (let j = 0; j < k; j++) if (acc[j * 4 + 3]) for (let c = 0; c < 3; c++) C[j * 3 + c] = acc[j * 4 + c] / acc[j * 4 + 3];
  }
  return { lab, inks: Array.from({ length: k }, (_, j) => unlab(C[j * 3], C[j * 3 + 1], C[j * 3 + 2])) };
}

/** A cell whose ink fewer than 2 of its 8 neighbours share takes the commonest ink round it: no one-cell islands in a stencil. */
function majority(lab: Uint8Array, cols: number, rows: number, count: number) {
  const out = lab.slice(), cnt = new Uint8Array(count), round = new Int32Array(8);
  for (let y = 0; y < rows; y++) {
    const up = Math.max(0, y - 1) * cols, at = y * cols, down = Math.min(rows - 1, y + 1) * cols;
    for (let x = 0; x < cols; x++) {
      const left = Math.max(0, x - 1), right = Math.min(cols - 1, x + 1), own = lab[at + x];
      round[0] = lab[up + left];
      round[1] = lab[up + x];
      round[2] = lab[up + right];
      round[3] = lab[at + left];
      round[4] = lab[at + right];
      round[5] = lab[down + left];
      round[6] = lab[down + x];
      round[7] = lab[down + right];
      let same = 0;
      for (let q = 0; q < 8; q++) if (round[q] === own) same++;
      if (same >= 2) continue;
      cnt.fill(0);
      for (let q = 0; q < 8; q++) cnt[round[q]]++;
      let b = 0;
      for (let j = 1; j < count; j++) if (cnt[j] > cnt[b]) b = j;
      out[at + x] = b;
    }
  }
  lab.set(out);
}

/** The inks a print is pulled in and which one each cell takes: `inks[0]` is the paper, bare. */
export type InkPlan = { readonly lab: Uint8Array; readonly inks: readonly Rgb[] };

/**
 * The inks for a grid of the picture (RGBA bytes, cols × rows) and each cell's ink. A palette (up to six of its colours
 * that stand apart from the paper) is printed as given, each cell in the nearest of them or the paper.
 */
export function screenInks(grid: ArrayLike<number>, cols: number, rows: number, tone: Tone, paper: Rgb, palette: readonly Rgb[], levels: number): InkPlan {
  const n = cols * rows, given = palette.filter((c) => labGap(c, paper) > 0.05).slice(0, 6), px = tunedColours(grid, tone);
  const Lab: Lab3 = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  const q = new Float64Array(3);
  for (let i = 0; i < n; i++) {
    oklabOfBytesInto(px[i * 3] | 0, px[i * 3 + 1] | 0, px[i * 3 + 2] | 0, q, 0);
    Lab[0][i] = q[0];
    Lab[1][i] = q[1];
    Lab[2][i] = q[2];
  }
  // the colours smoothed along the picture's edges (guided by lightness): texture and noise flatten, edges stay
  const [S0, S1, S2] = guidedEach(Lab[0], Lab, cols, rows, Math.max(1, Math.round(rows * 0.015)), 0.002), S: Lab3 = [S0, S1, S2];
  const lab = new Uint8Array(n), backdrop = given.length ? null : plainBackdrop(S, cols, rows);
  let inks: Rgb[];
  if (backdrop?.on) {
    // one flat ground ink, its mean colour, or bare paper when that is near the paper
    const { ground, distance, near } = backdrop, mean = [0, 0, 0], pl = oklabOfBytes(...paper);
    let m = 0;
    for (let i = 0; i < n; i++)
      if (ground[i] && distance[i] < near) {
        for (let ch = 0; ch < 3; ch++) mean[ch] += S[ch][i];
        m++;
      }
    const gl = mean.map((v) => v / Math.max(1, m)), onPaper = Math.hypot(gl[0] - pl[0], gl[1] - pl[1], gl[2] - pl[2]) < 0.06, subject: number[] = [];
    for (let i = 0; i < n; i++) if (!ground[i]) subject.push(i);
    const idx = Int32Array.from(subject);
    // the subject's own inks; one that lands near the paper prints as bare paper (paper is not forced: a lit stripe of
    // skin stays skin)
    const Q = subjectInks(S, idx, levels), bare = Q.inks.map((c) => labGap(c, paper) < 0.07);
    idx.forEach((i, j) => (lab[i] = bare[Q.lab[j]] ? 0 : Q.lab[j] + 1));
    inks = [paper, ...Q.inks];
    const gi = onPaper ? 0 : inks.length;
    if (!onPaper) inks.push(unlab(gl[0], gl[1], gl[2]));
    for (let i = 0; i < n; i++) if (ground[i]) lab[i] = gi;
    // the fill stopped a cell or two short of a soft edge (fog round a horse): those cells join the ground when its
    // colour is nearer than their own ink's, so no light rim rings the subject
    const inkLab = inks.map((c) => oklabOfBytes(...c)), gap = (i: number, q: readonly number[]) => Math.hypot(S[0][i] - q[0], S[1][i] - q[1], S[2][i] - q[2]);
    for (let pass = 0; pass < 2; pass++) {
      const add: number[] = [];
      for (let y = 0; y < rows; y++)
        for (let x = 0; x < cols; x++) {
          const i = y * cols + x;
          if (ground[i] || !((x > 0 && ground[i - 1]) || (x < cols - 1 && ground[i + 1]) || (y > 0 && ground[i - cols]) || (y < rows - 1 && ground[i + cols]))) continue;
          const toGround = gap(i, gl);
          if (toGround < 0.08 && toGround < gap(i, inkLab[lab[i]])) add.push(i);
        }
      for (const i of add) {
        ground[i] = 1;
        lab[i] = gi;
      }
    }
  } else {
    const smoothed = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) unlabInto(S0[i], S1[i], S2[i], smoothed, i * 3);
    const Q = quantise(smoothed, levels + 1, [paper], given.length ? given : null);
    lab.set(Q.lab);
    inks = Q.cols;
  }
  majority(lab, cols, rows, inks.length);
  return { lab, inks };
}

/**
 * A plan's inks in the order they print (nearest the paper first), and each cell's rank in that order (0 for bare
 * paper): stencil i covers the cells of rank i or more.
 */
function printOrder(plan: InkPlan) {
  const { lab, inks } = plan, K = inks.length - 1, pl = oklabOfBytes(...inks[0]);
  const far = (c: Rgb) => {
    const q = oklabOfBytes(...c);
    return Math.hypot(q[0] - pl[0], (q[1] - pl[1]) * 0.5, (q[2] - pl[2]) * 0.5);
  };
  const order = Array.from({ length: K }, (_, i) => i + 1).sort((a, b) => far(inks[a]) - far(inks[b])), rank = new Uint8Array(K + 1);
  order.forEach((c, i) => (rank[c] = i + 1));
  return { inks: order.map((c) => inks[c]), ranks: Uint8Array.from(lab, (l) => rank[l]) };
}

const kept = new WeakMap<Uint8Array, Map<string, ReturnType<typeof printOrder>>>();

/** A grid's inks in print order, kept for the grid's life: a drag of Register or a new seed redraws without picking inks again. */
function printOrderOf(grid: Uint8Array, cols: number, rows: number, tone: Tone, paper: Rgb, palette: readonly Rgb[], levels: number) {
  let byKey = kept.get(grid);
  if (!byKey) kept.set(grid, (byKey = new Map()));
  const key = `${cols}|${tone.contrast}|${tone.light}|${tone.invert}|${paper.join()}|${palette.join(";")}|${levels}`;
  let found = byKey.get(key);
  if (!found) {
    if (byKey.size >= 4) byKey.delete(byKey.keys().next().value!);
    byKey.set(key, (found = printOrder(screenInks(grid, cols, rows, tone, paper, palette, levels))));
  }
  return found;
}

// The stencils from each cell's rank: stencil i covers rank i or more. Part 0 holds stencils 1 to 4, part 1 5 to 7.
const STENCILS = `
uniform sampler2D u_ranks;
uniform float u_first;
void main() {
  float r = floor(texelFetch(u_ranks, ivec2(gl_FragCoord.xy), 0).r * 255.0 + 0.5);
  o_col = vec4(greaterThanEqual(vec4(r), u_first + vec4(0.0, 1.0, 2.0, 3.0)));
}`;

/** The stencils for cells of these ranks, blurred to cut smooth (two boxes): `a` stencils 1 to 4, `b` 5 to 7 when there are more than four inks. The caller releases them. */
function stencils(gpu: Gpu, ranks: Uint8Array, cols: number, rows: number, count: number): { a: Surface; b: Surface | null } {
  const up = gpu.upload(cols, rows, "r8", ranks), rb = Math.max(1, Math.round(rows / 200));
  const part = (first: number) => {
    const sharp = gpu.target(cols, rows, gpu.float);
    gpu.draw(STENCILS, sharp, { u_ranks: up, u_first: first });
    const smooth = boxBlur(gpu, sharp, rb, 2);
    gpu.release(sharp);
    return smooth;
  };
  const a = part(1), b = count > 4 ? part(5) : null;
  gpu.release(up);
  return { a, b };
}

/** An ink's mottle and each ink's turn off register, from one seeded stream as his: kept for the grid and seed. */
const streams = new Map<string, { mottle: Float32Array; turns: number[] }>();
function mottleOf(cols: number, rows: number, seed: number) {
  const key = `${cols}x${rows}|${seed}`;
  let found = streams.get(key);
  if (!found) {
    const random = mulberry32(seed * 211 + 9), mottle = softNoise(cols, rows, Math.round(rows * 0.03), random);
    found = { mottle, turns: Array.from({ length: MAX_INKS }, () => random() * Math.PI * 2) };
    if (streams.size >= 4) streams.delete(streams.keys().next().value!);
    streams.set(key, found);
  }
  return found;
}

const PRINT = `
uniform sampler2D u_a; // the first four stencils
uniform sampler2D u_b; // the next three
uniform sampler2D u_m; // the ink's mottle
uniform int u_count;
uniform vec3 u_paper;
uniform vec3 u_ink[7];
uniform vec2 u_off[7]; // each stencil's shift off register, in pixels of the full render
uniform vec2 u_full;
${FIELDS_GLSL}
// how much of the pixel at \`at\` a stencil prints, laid \`off\` pixels away: its field read smoothly and cut at half, a
// pixel soft
float stencil(sampler2D t, vec2 at, vec2 off, vec4 pick) {
  vec2 s = vec2(textureSize(t, 0)) / u_full, p = clamp(at - off, vec2(0.0), u_full - 1.0);
  vec4 v, gx, gy;
  fieldsSlope(t, (p + 0.5) * s, v, gx, gy);
  return cutAt(dot(v, pick), length(vec2(dot(gx, pick), dot(gy, pick)) * s), 128.0 / 255.0);
}
vec3 shade(vec2 at) {
  float mo = bilin(u_m, (at + 0.5) * vec2(textureSize(u_m, 0)) / u_full).r;
  vec2 m = 0.86 + 0.14 * vec2(mo, 1.0 - mo); // an ink lies a little thicker or thinner, every other ink the other way
  vec3 c = u_paper;
  if (u_count > 0) c = mix(c, u_ink[0], stencil(u_a, at, u_off[0], vec4(1.0, 0.0, 0.0, 0.0)) * m.x);
  if (u_count > 1) c = mix(c, u_ink[1], stencil(u_a, at, u_off[1], vec4(0.0, 1.0, 0.0, 0.0)) * m.y);
  if (u_count > 2) c = mix(c, u_ink[2], stencil(u_a, at, u_off[2], vec4(0.0, 0.0, 1.0, 0.0)) * m.x);
  if (u_count > 3) c = mix(c, u_ink[3], stencil(u_a, at, u_off[3], vec4(0.0, 0.0, 0.0, 1.0)) * m.y);
  if (u_count > 4) c = mix(c, u_ink[4], stencil(u_b, at, u_off[4], vec4(1.0, 0.0, 0.0, 0.0)) * m.x);
  if (u_count > 5) c = mix(c, u_ink[5], stencil(u_b, at, u_off[5], vec4(0.0, 1.0, 0.0, 0.0)) * m.y);
  if (u_count > 6) c = mix(c, u_ink[6], stencil(u_b, at, u_off[6], vec4(0.0, 0.0, 1.0, 0.0)) * m.x);
  return c;
}
${averagedMain("shade")}`;

const screenprint: Effect = {
  shaders: [STENCILS, PRINT],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values, colours, tone } = input;
    const rows = Math.max(16, Math.round(num(values, "detail"))), cell = H / rows, cols = Math.max(16, Math.round(W / cell));
    const { inks, ranks } = printOrderOf(readGrid(gpu, input.source, cols, rows), cols, rows, tone, colours.paper, colours.palette, Math.round(num(values, "levels")));
    if (inks.length > MAX_INKS) throw new Error(`screen print: ${inks.length} inks, past ${MAX_INKS}`);
    const { mottle, turns } = mottleOf(cols, rows, input.seed), { a, b } = stencils(gpu, ranks, cols, rows, inks.length);
    const sh = num(values, "shift") * Math.min(cell * 1.2, H * 0.012), off: number[] = [], ink: number[] = [];
    for (let i = 0; i < MAX_INKS; i++) {
      if (i < inks.length) {
        const turn = turns[i], reach = sh * (i ? 1 : 0.4);
        off.push(Math.round(Math.cos(turn) * reach), Math.round(Math.sin(turn) * reach));
        ink.push(...inks[i].map((v) => v / 255));
      } else {
        off.push(0, 0);
        ink.push(0, 0, 0);
      }
    }
    const tm = gpu.upload(cols, rows, "r32f", mottle), out = gpu.target(input.size.width, input.size.height);
    gpu.draw(PRINT, out, { u_a: a, u_b: b ?? a, u_m: tm, u_count: inks.length, u_paper: colours.paper.map((v) => v / 255), u_ink: ink, u_off: off, u_full: [W, H] });
    gpu.release(a, b, tm);
    return out;
  },
};

export default screenprint;
