import type { Rgb } from "../engine/colour";
import { type Effect, type EffectInput, num } from "../engine/effect";
import { blur, clamp01 } from "../engine/grid";
import { averagedMain } from "../engine/helpers/averaged";
import { FIELDS_GLSL, softNoise } from "../engine/helpers/fields";
import { oklabOfBytes, unlab } from "../engine/helpers/oklab";
import { labGap, quantise } from "../engine/helpers/quantise";
import { readGrid } from "../engine/helpers/read";
import { guided } from "../engine/helpers/tone-ea";
import { mulberry32 } from "../engine/random";

// Screen print: flat inks pulled through a screen one at a time, each stencil cut smooth and laid a touch off register.
// Ported from his `drawScreen` as his Nov 29 fix left it (effects.js at dd71277): the colours are smoothed edge-aware
// first, so shapes and not mottle go to the inks; a plain backdrop prints as one flat ground ink and the subject gets
// all the inks of its own; a busy scene is split by colour across the whole frame. The inks are picked on the CPU from
// a coarse grid; the stencils are cut and printed on the GPU.

type Tone = EffectInput["tone"];
type Lab3 = readonly [Float32Array, Float32Array, Float32Array];

/** The most inks a print can take: six from Inks and a ground ink. */
const MAX_INKS = 7;

/** A picture's colours after Contrast, Light and Invert: sRGB 0..255, three a cell (his `tuned`). */
function tunedColours(grid: ArrayLike<number>, tone: Tone): Float32Array {
  const n = grid.length / 4, out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++)
    for (let j = 0; j < 3; j++) {
      const v = clamp01((grid[i * 4 + j] / 255 - 0.5) * tone.contrast + 0.5 + tone.light);
      out[i * 3 + j] = (tone.invert ? 1 - v : v) * 255;
    }
  return out;
}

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

/** The four cells beside cell i (left, right, up, down), -1 past the grid's edge. */
function beside(i: number, cols: number, rows: number, out: Int32Array) {
  const x = i % cols, y = (i / cols) | 0;
  out[0] = x > 0 ? i - 1 : -1;
  out[1] = x < cols - 1 ? i + 1 : -1;
  out[2] = y > 0 ? i - cols : -1;
  out[3] = y < rows - 1 ? i + cols : -1;
}

type Backdrop = { readonly on: false } | { readonly on: true; readonly ground: Uint8Array; readonly distance: Float32Array; readonly near: number };

/**
 * A plain ground behind the subject, as a poster printer would cut it (his `spGround`): a cubic surface per OKLab
 * channel fitted robustly to the frame's edge ring, so a gradient or a vignette is still ground. The ground is every
 * cell near that surface and joined to the ring through such cells, stopped at edges; the surface is refitted as it
 * grows. Off when under 70% of the ring fits (a busy or cropped scene) or when more than three things stand on it.
 */
function plainBackdrop(S: Lab3, cols: number, rows: number): Backdrop {
  const n = cols * rows, ring = Math.max(1, Math.round(Math.min(cols, rows) * 0.05)), R: number[] = [], NB = 10, f = new Float64Array(NB);
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) if (x < ring || x >= cols - ring || y < ring || y >= rows - ring) R.push(y * cols + x);
  const basis = (i: number) => {
    const x = (i % cols) / cols - 0.5, y = ((i / cols) | 0) / rows - 0.5;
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
  const fitOn = (cells: readonly number[]) => {
    // least squares of the cubic on these cells, a channel at a time
    const A = Array.from({ length: NB }, () => new Array<number>(NB).fill(0)), bb = [0, 1, 2].map(() => new Array<number>(NB).fill(0));
    for (const i of cells) {
      const b = basis(i);
      for (let a = 0; a < NB; a++) {
        for (let ch = 0; ch < 3; ch++) bb[ch][a] += b[a] * S[ch][i];
        for (let c = 0; c < NB; c++) A[a][c] += b[a] * b[c];
      }
    }
    for (let a = 0; a < NB; a++) A[a][a] += 1e-6;
    return bb.map((b) => solve(A, b));
  };
  const dist = (coef: number[][], i: number) => {
    const b = basis(i);
    let d2 = 0;
    for (let ch = 0; ch < 3; ch++) {
      let v = 0;
      for (let a = 0; a < NB; a++) v += coef[ch][a] * b[a];
      d2 += (S[ch][i] - v) ** 2;
    }
    return Math.sqrt(d2);
  };
  // robust: refit on the ring cells that fit, drop those that stray (a subject touching the edge)
  let use = R, coef: number[][] = [], sig = 0, inliers: Set<number> | null = null;
  for (let it = 0; it < 4; it++) {
    coef = fitOn(use);
    const res = R.map((i) => dist(coef, i)), kept = inliers;
    const sorted = (kept ? res.filter((_, j) => kept.has(R[j])) : res.slice()).sort((p, q) => p - q);
    sig = sorted[(sorted.length * 0.5) | 0] || 0;
    const cut = Math.max(0.03, sig * 3);
    use = R.filter((_, j) => res[j] < cut);
    inliers = new Set(use);
  }
  if (!(use.length / R.length >= 0.7 && sig < 0.02)) return { on: false };
  // the fill stops at edges: a cell whose colour changes fast (over 2 cells) is never ground, so a subject that mirrors
  // the backdrop keeps its silhouette, and the subject's rim always takes a subject ink: its outline
  const Gm = new Float32Array(n), e = 2;
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      const xa = Math.max(0, x - e), xb = Math.min(cols - 1, x + e), ya = Math.max(0, y - e), yb = Math.min(rows - 1, y + e);
      let g2 = 0;
      for (let ch = 0; ch < 3; ch++) {
        const L = S[ch], gx = L[y * cols + xb] - L[y * cols + xa], gy = L[yb * cols + x] - L[ya * cols + x];
        g2 += gx * gx + gy * gy;
      }
      Gm[y * cols + x] = Math.sqrt(g2);
    }
  const near = Math.min(0.08, Math.max(0.04, sig * 4)), EDGE = 0.035, D = new Float32Array(n), ground = new Uint8Array(n), nb = new Int32Array(4);
  const grow = (stack: number[], ok: (j: number) => boolean) => {
    while (stack.length) {
      beside(stack.pop()!, cols, rows, nb);
      for (const j of nb)
        if (j >= 0 && !ground[j] && ok(j)) {
          ground[j] = 1;
          stack.push(j);
        }
    }
  };
  // grow from the ring, then refit the surface on all of the ground so far and grow again: the model learns the
  // backdrop's inner light (a vignette brighter in the middle) instead of leaving a pale oval round the subject
  const ok = (j: number) => D[j] < near && Gm[j] < EDGE;
  for (let round = 0; round < 3; round++) {
    for (let i = 0; i < n; i++) D[i] = dist(coef, i);
    ground.fill(0);
    const stack: number[] = [];
    for (const i of R)
      if (ok(i) && !ground[i]) {
        ground[i] = 1;
        stack.push(i);
      }
    grow(stack, ok);
    if (round < 2) {
      const cells: number[] = [];
      for (let i = 0; i < n; i += 3) if (ground[i]) cells.push(i);
      if (cells.length > NB * 4) coef = fitOn(cells);
    }
  }
  // a cell left out, yet three cells or more from any edge, near the ground's colour and reached from the ground without
  // crossing an edge, is backdrop too (a soft pool of light on the wall); the inside of an outline keeps its inks
  const nearEdge = blur(Float32Array.from(Gm, (g) => (g >= EDGE ? 1 : 0)), cols, rows, 3), stack: number[] = [];
  for (let i = 0; i < n; i++) if (ground[i]) stack.push(i);
  grow(stack, (j) => nearEdge[j] < 1e-6 && D[j] < near * 2.5);
  // a backdrop holds one or two things (a product and its shadow, a head); clouds in a sky or things scattered on a
  // field make a scene, better split by colour across the whole frame: more than three islands means no ground
  const seen = new Uint8Array(n);
  let islands = 0;
  for (let s0 = 0; s0 < n; s0++) {
    if (ground[s0] || seen[s0]) continue;
    let size = 0, touches = false;
    const st = [s0];
    seen[s0] = 1;
    while (st.length) {
      const i = st.pop()!, x = i % cols, y = (i / cols) | 0;
      size++;
      if (x === 0 || y === 0 || x === cols - 1 || y === rows - 1) touches = true;
      beside(i, cols, rows, nb);
      for (const j of nb)
        if (j >= 0 && !ground[j] && !seen[j]) {
          seen[j] = 1;
          st.push(j);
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
function subjectInks(S: Lab3, idx: readonly number[], k: number): { lab: Uint8Array; inks: Rgb[] } {
  const m = idx.length, Ls = idx.map((i) => S[0][i]).sort((a, b) => a - b), C: number[][] = [];
  const lo = Ls[(m * 0.02) | 0], hi = Ls[Math.min(m - 1, (m * 0.98) | 0)];
  for (let j = 0; j < k; j++) {
    const L = k === 1 ? (lo + hi) / 2 : lo + ((hi - lo) * j) / (k - 1);
    let a = 0, b = 0, c = 0;
    for (const i of idx)
      if (Math.abs(S[0][i] - L) < 0.03) {
        a += S[1][i];
        b += S[2][i];
        c++;
      }
    C.push([L, c ? a / c : 0, c ? b / c : 0]);
  }
  const lab = new Uint8Array(m);
  for (let it = 0; it < 4; it++) {
    const acc = C.map(() => [0, 0, 0, 0]);
    idx.forEach((i, q) => {
      let bj = 0, bd = Infinity;
      for (let j = 0; j < k; j++) {
        const d = 4 * (S[0][i] - C[j][0]) ** 2 + (S[1][i] - C[j][1]) ** 2 + (S[2][i] - C[j][2]) ** 2;
        if (d < bd) {
          bd = d;
          bj = j;
        }
      }
      lab[q] = bj;
      const A = acc[bj];
      A[0] += S[0][i];
      A[1] += S[1][i];
      A[2] += S[2][i];
      A[3]++;
    });
    if (it < 3)
      acc.forEach((A, j) => {
        if (A[3]) C[j] = [A[0] / A[3], A[1] / A[3], A[2] / A[3]];
      });
  }
  return { lab, inks: C.map((c) => unlab(c[0], c[1], c[2])) };
}

/** A cell whose ink fewer than 2 of its 8 neighbours share takes the commonest ink round it: no one-cell islands in a stencil. */
function majority(lab: Uint8Array, cols: number, rows: number, count: number) {
  const out = lab.slice(), cnt = new Uint8Array(count);
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      const k = y * cols + x;
      let same = 0;
      cnt.fill(0);
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const l = lab[Math.min(rows - 1, Math.max(0, y + dy)) * cols + Math.min(cols - 1, Math.max(0, x + dx))];
          cnt[l]++;
          if (l === lab[k]) same++;
        }
      if (same < 2) {
        let b = 0;
        for (let j = 1; j < count; j++) if (cnt[j] > cnt[b]) b = j;
        out[k] = b;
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
  for (let i = 0; i < n; i++) {
    const q = oklabOfBytes(px[i * 3] | 0, px[i * 3 + 1] | 0, px[i * 3 + 2] | 0);
    Lab[0][i] = q[0];
    Lab[1][i] = q[1];
    Lab[2][i] = q[2];
  }
  // the colours smoothed along the picture's edges (guided by lightness): texture and noise flatten, edges stay
  const gr = Math.max(1, Math.round(rows * 0.015)), S: Lab3 = [guided(Lab[0], Lab[0], cols, rows, gr, 0.002), guided(Lab[0], Lab[1], cols, rows, gr, 0.002), guided(Lab[0], Lab[2], cols, rows, gr, 0.002)];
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
    const gl = mean.map((v) => v / Math.max(1, m)), onPaper = Math.hypot(gl[0] - pl[0], gl[1] - pl[1], gl[2] - pl[2]) < 0.06, idx: number[] = [];
    for (let i = 0; i < n; i++) if (!ground[i]) idx.push(i);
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
    for (let i = 0; i < n; i++) smoothed.set(unlab(S[0][i], S[1][i], S[2][i]), i * 3);
    const Q = quantise(smoothed, levels + 1, [paper], given.length ? given : null);
    lab.set(Q.lab);
    inks = Q.cols;
  }
  majority(lab, cols, rows, inks.length);
  return { lab, inks };
}

/** The stencils of a plan, in the order they print (nearest the paper first): each covers its ink's cells and those of every ink after it, blurred to cut smooth. */
function stencils(plan: InkPlan, cols: number, rows: number) {
  const { lab, inks } = plan, K = inks.length - 1, pl = oklabOfBytes(...inks[0]), n = cols * rows;
  const far = (c: Rgb) => {
    const q = oklabOfBytes(...c);
    return Math.hypot(q[0] - pl[0], (q[1] - pl[1]) * 0.5, (q[2] - pl[2]) * 0.5);
  };
  const order = Array.from({ length: K }, (_, i) => i + 1).sort((a, b) => far(inks[a]) - far(inks[b])), rank = new Uint8Array(K + 1);
  order.forEach((c, i) => (rank[c] = i + 1));
  const rb = Math.max(1, Math.round(rows / 200)), fields: Float32Array[] = [];
  for (let i = 1; i <= K; i++) {
    const m = new Float32Array(n);
    for (let p = 0; p < n; p++) m[p] = rank[lab[p]] >= i ? 1 : 0;
    fields.push(blur(blur(m, cols, rows, rb), cols, rows, rb));
  }
  return { inks: order.map((c) => inks[c]), fields };
}

const kept = new WeakMap<Uint8Array, Map<string, ReturnType<typeof stencils>>>();

/** A grid's stencils, kept for the grid's life: a drag of Register or a new seed redraws without picking inks again. */
function stencilsOf(grid: Uint8Array, cols: number, rows: number, tone: Tone, paper: Rgb, palette: readonly Rgb[], levels: number) {
  let byKey = kept.get(grid);
  if (!byKey) kept.set(grid, (byKey = new Map()));
  const key = `${cols}|${tone.contrast}|${tone.light}|${tone.invert}|${paper.join()}|${palette.join(";")}|${levels}`;
  let found = byKey.get(key);
  if (!found) {
    if (byKey.size >= 4) byKey.delete(byKey.keys().next().value!);
    byKey.set(key, (found = stencils(screenInks(grid, cols, rows, tone, paper, palette, levels), cols, rows)));
  }
  return found;
}

const PRINT = `
uniform sampler2D u_a; // the first four stencils
uniform sampler2D u_b; // the next three, and the ink's mottle in alpha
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
  float mo = bilin(u_b, (at + 0.5) * vec2(textureSize(u_b, 0)) / u_full).a;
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
  shaders: [PRINT],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values, colours, tone } = input;
    const rows = Math.max(16, Math.round(num(values, "detail"))), cell = H / rows, cols = Math.max(16, Math.round(W / cell)), n = cols * rows;
    const { inks, fields } = stencilsOf(readGrid(gpu, input.source, cols, rows), cols, rows, tone, colours.paper, colours.palette, Math.round(num(values, "levels")));
    if (inks.length > MAX_INKS) throw new Error(`screen print: ${inks.length} inks, past ${MAX_INKS}`);
    // the mottle, then each ink's direction off register, from one seeded stream as his
    const random = mulberry32(input.seed * 211 + 9), mottle = softNoise(cols, rows, Math.round(rows * 0.03), random);
    const a = new Float32Array(n * 4), b = new Float32Array(n * 4);
    fields.forEach((f, i) => {
      const t = i < 4 ? a : b, c = i & 3;
      for (let p = 0; p < n; p++) t[p * 4 + c] = f[p];
    });
    for (let p = 0; p < n; p++) b[p * 4 + 3] = mottle[p];
    const sh = num(values, "shift") * Math.min(cell * 1.2, H * 0.012), off: number[] = [], ink: number[] = [];
    for (let i = 0; i < MAX_INKS; i++) {
      if (i < inks.length) {
        const turn = random() * Math.PI * 2, reach = sh * (i ? 1 : 0.4);
        off.push(Math.round(Math.cos(turn) * reach), Math.round(Math.sin(turn) * reach));
        ink.push(...inks[i].map((v) => v / 255));
      } else {
        off.push(0, 0);
        ink.push(0, 0, 0);
      }
    }
    const ta = gpu.upload(cols, rows, "rgba32f", a), tb = gpu.upload(cols, rows, "rgba32f", b), out = gpu.target(input.size.width, input.size.height);
    gpu.draw(PRINT, out, { u_a: ta, u_b: tb, u_count: inks.length, u_paper: colours.paper.map((v) => v / 255), u_ink: ink, u_off: off, u_full: [W, H] });
    gpu.release(ta, tb);
    return out;
  },
};

export default screenprint;
