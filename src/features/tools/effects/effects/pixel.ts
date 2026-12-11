import type { Rgb } from "../engine/colour";
import { choice, type Effect, num } from "../engine/effect";
import { clamp01, tunedColours } from "../engine/grid";
import { drawCells, SHADERS } from "../engine/helpers/cells";
import { LINEAR, oklab } from "../engine/helpers/oklab";
import { readGrid } from "../engine/helpers/read";
import { mulberry32 } from "../engine/random";

// Pixel: big pixels in a few colours, taken from the picture or from a palette. Ported from his `pixel` with its
// Nov 29 fix (effects.js at dd71277): with no palette, k-means++ in RGB from a fixed seed, so the same picture always
// gets the same colours; with a palette, each colour takes its share of the picture's tones, darkest to lightest, so
// every colour is used. Drawn through the shared cells, as Dither is.

const SEED = 99; // his k-means seed: the same picture picks the same colours as in his build
const ROUNDS = 10;

/** Each cell's nearest of k colours, found by k-means++ and ten rounds of k-means in RGB (`px`: 0..255, three a cell). */
export function pickColours(px: Float32Array, k: number): { idx: Uint8Array; tones: Rgb[] } {
  const n = px.length / 3, random = mulberry32(SEED), C = new Float32Array(k * 3), best = new Float32Array(n).fill(Infinity), idx = new Uint8Array(n);
  const d2 = (i: number, j: number) => {
    const r = px[i * 3] - C[j * 3], g = px[i * 3 + 1] - C[j * 3 + 1], b = px[i * 3 + 2] - C[j * 3 + 2];
    return r * r + g * g + b * b;
  };
  const first = (random() * n) | 0;
  C.set(px.subarray(first * 3, first * 3 + 3), 0);
  for (let j = 1; j < k; j++) {
    // k-means++: the next centre far from those chosen, in proportion to the squared distance
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const d = d2(i, j - 1);
      if (d < best[i]) best[i] = d;
      sum += best[i];
    }
    let t = random() * sum, i = 0;
    for (; i < n - 1 && (t -= best[i]) > 0; i++);
    C.set(px.subarray(i * 3, i * 3 + 3), j * 3);
  }
  const acc = new Float64Array(k * 4);
  for (let round = 0; round < ROUNDS; round++) {
    acc.fill(0);
    for (let i = 0; i < n; i++) {
      let bj = 0, bd = Infinity;
      for (let j = 0; j < k; j++) {
        const d = d2(i, j);
        if (d < bd) {
          bd = d;
          bj = j;
        }
      }
      idx[i] = bj;
      acc[bj * 4] += px[i * 3];
      acc[bj * 4 + 1] += px[i * 3 + 1];
      acc[bj * 4 + 2] += px[i * 3 + 2];
      acc[bj * 4 + 3]++;
    }
    for (let j = 0; j < k; j++) if (acc[j * 4 + 3]) for (let q = 0; q < 3; q++) C[j * 3 + q] = acc[j * 4 + q] / acc[j * 4 + 3];
  }
  return { idx, tones: Array.from({ length: k }, (_, j) => [C[j * 3], C[j * 3 + 1], C[j * 3 + 2]] as const) };
}

/**
 * Each cell's colour from a given palette by tone order (his Nov 29 fix): the colours ranked by lightness (OKLab L)
 * take even shares of the picture's tones, colours of about the same lightness sharing one place, where the cell's hue
 * picks between them. A cell's place is half its rank among all the cells' lightness and half its lightness stretched
 * between the picture's 2nd and 98th percentiles, so every colour is used and a dark picture stays dark.
 */
export function byTone(px: Float32Array, palette: readonly Rgb[]): Uint8Array {
  const n = px.length / 3, k = palette.length, idx = new Uint8Array(n);
  const PL = palette.map((c) => oklab(LINEAR[c[0] | 0], LINEAR[c[1] | 0], LINEAR[c[2] | 0]));
  const order = PL.map((_, j) => j).sort((a, b) => PL[a][0] - PL[b][0]), place = new Float32Array(k);
  for (let g0 = 0; g0 < k; ) {
    let g1 = g0 + 1;
    while (g1 < k && PL[order[g1]][0] - PL[order[g1 - 1]][0] < 0.06) g1++;
    const t = ((g0 + g1 - 1) / 2 + 0.5) / k;
    for (let q = g0; q < g1; q++) place[order[q]] = t;
    g0 = g1;
  }
  const L = new Float32Array(n), A = new Float32Array(n), B = new Float32Array(n), id = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    const o = oklab(LINEAR[px[i * 3] | 0], LINEAR[px[i * 3 + 1] | 0], LINEAR[px[i * 3 + 2] | 0]);
    L[i] = o[0];
    A[i] = o[1];
    B[i] = o[2];
    id[i] = i;
  }
  id.sort((a, b) => L[a] - L[b]);
  const lo = L[id[Math.floor(n * 0.02)]], hi = Math.max(lo + 0.05, L[id[Math.floor(n * 0.98)]]), P = new Float32Array(n);
  for (let q = 0; q < n; ) {
    let e = q + 1;
    while (e < n && L[id[e]] - L[id[q]] < 1e-4) e++;
    const rank = ((q + e - 1) / 2 + 0.5) / n;
    for (let z = q; z < e; z++) P[id[z]] = 0.5 * rank + 0.5 * clamp01((L[id[z]] - lo) / (hi - lo));
    q = e;
  }
  for (let i = 0; i < n; i++) {
    let bj = 0, bd = Infinity;
    for (let j = 0; j < k; j++) {
      const dt = P[i] - place[j], da = A[i] - PL[j][1], db = B[i] - PL[j][2], d = dt * dt + 0.25 * (da * da + db * db);
      if (d < bd) {
        bd = d;
        bj = j;
      }
    }
    idx[i] = bj;
  }
  return idx;
}

const pixelEffect: Effect = {
  shaders: SHADERS,
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values, colours, tone } = input;
    const rows = Math.max(4, Math.round(num(values, "detail"))), cols = Math.max(4, Math.round((rows * W) / H)), n = cols * rows;
    const px = tunedColours(readGrid(gpu, input.source, cols, rows), tone);
    const palette = colours.palette;
    const { idx, tones } = palette.length ? { idx: byTone(px, palette), tones: palette } : pickColours(px, Math.min(Math.round(num(values, "colours")), n));
    const shape = choice(values, "shape") === "round" ? "round" : "square";
    return drawCells(gpu, { cols, rows, idx, tones, skip: -1 }, { gap: num(values, "gap"), shape, background: colours.paper }, input.size, input.full);
  },
};

export default pixelEffect;
