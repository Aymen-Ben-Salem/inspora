import type { Rgb } from "../engine/colour";
import { choice, type Effect, num } from "../engine/effect";
import { blur, clamp01, toned } from "../engine/grid";
import { groundModel } from "../engine/helpers/ground";
import { type Kept, keptFor } from "../engine/helpers/kept";
import { fieldOf, readGrid } from "../engine/helpers/read";
import { mulberry32 } from "../engine/random";

// Glitch: pixel sorting. Lanes run down, up, right or left, tilted by up to 45° by a shear (every pixel sits in exactly
// one lane, nothing is resampled). Along a lane, runs whose light lies between From and To are sorted by light, hue or
// saturation, lowest first in the lane's direction, or smeared with their first pixel. Sort cuts each run into random
// pieces up to Run length: a smooth gradient sorted whole comes back as it was, and the cuts pour it into streaks.
// Ported from his `drawGlitch` as his Nov 29 fix redefines it (effects.js at dd71277): on a studio shot (a subject on a
// plain, light ground) the band is read from the subject's distance from the ground, so the subject sorts and the
// backdrop stays clean; Custom inks split halfway toward the band's own median, so the sorted runs cross the split.
// Sorting is serial, so it runs on the CPU (ADR 0001) on a grid of at most 4000 pixels a side, the same grid for a
// draft and the full render; the sorted result is kept for that grid, so the full render after a draft costs nothing.

/** The longest side sorted: a run's position packs into 12 bits beside its key. */
const MOST_SIDE = 4000;

export type SortSettings = {
  mode: string;
  dir: string;
  angle: number;
  by: string;
  length: number;
  low: number;
  high: number;
  /** Custom inks: the split between them moves toward the band's own median. */
  inks: boolean;
  seed: number;
};

/** A studio shot: every side of the edge ring is smooth (his `glitchStudio`). */
function studio(T: Float32Array, cols: number, rows: number): boolean {
  const ring = Math.max(1, Math.round(Math.min(cols, rows) * 0.06)), B = blur(T, cols, rows, Math.max(1, ring >> 1));
  const side = [0, 0, 0, 0], count = [0, 0, 0, 0];
  for (let y = 0; y < rows; y++) {
    const top = y < ring, bottom = y >= rows - ring, across = top || bottom; // a row of the ring's top or bottom side, or just its ends
    for (let x = 0; x < cols; x++) {
      if (!across && x === ring) x = Math.max(ring, cols - ring);
      const i = y * cols + x, d = Math.abs(T[i] - B[i]);
      const on = (k: number) => {
        side[k] += d;
        count[k]++;
      };
      if (top) on(0);
      if (bottom) on(1);
      if (x < ring) on(2);
      if (x >= cols - ring) on(3);
    }
  }
  return side.every((v, k) => v / count[k] < 0.045);
}

/** On a studio shot, the subject's softened distance from the ground, which the band is read from; else null. */
export function bandLight(L: Float32Array, cols: number, rows: number): Float32Array | null {
  if (!studio(L, cols, rows)) return null;
  const { k, distance } = groundModel(L, cols, rows);
  if (!distance) return null;
  const lifted = new Float32Array(L.length);
  for (let i = 0; i < L.length; i++) lifted[i] = L[i] + (distance[i] - L[i]) * k;
  return blur(lifted, cols, rows, Math.max(1, Math.round(rows * 0.012)));
}

/** Each pixel's sort key in 12 bits: its light, its hue (greys with red) or its saturation. */
function keysOf(rgba: Uint8Array, L: Float32Array, by: string): Uint16Array {
  const n = L.length, K = new Uint16Array(n);
  for (let p = 0; p < n; p++) {
    if (by !== "hue" && by !== "sat") {
      K[p] = (L[p] * 4095) | 0;
      continue;
    }
    const r = rgba[p * 4], g = rgba[p * 4 + 1], b = rgba[p * 4 + 2], mx = Math.max(r, g, b), d = mx - Math.min(r, g, b);
    K[p] = by === "sat" ? ((d / (mx || 1)) * 4095) | 0 : d ? (((mx === r ? (g - b) / d + 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4) % 6) * 682.5) | 0 : 0;
  }
  return K;
}

/**
 * Sorts a picture's pixels along its lanes, in place: `rgba` its bytes and `L` its toned light, cols × rows, rows top
 * first; `studioBand` is bandLight's for L. Returns the light at which Custom inks split, or −1 to split at the
 * picture's own median.
 */
export function pixelSort(rgba: Uint8Array, L: Float32Array, cols: number, rows: number, s: SortSettings, studioBand: Float32Array | null): number {
  const lo = Math.min(s.low, s.high), hi = Math.max(s.low, s.high), n = cols * rows;
  let G = studioBand, plain = G !== null;
  if (G) {
    // only when the band of light is mostly the ground (a dark subject on a light backdrop): otherwise the subject is in it already
    let band = 0, ground = 0;
    for (let p = 0; p < n; p++)
      if (L[p] >= lo && L[p] <= hi) {
        band++;
        if (G[p] < lo) ground++;
      }
    if (!(ground > band * 0.6)) {
      plain = false;
      G = null;
    }
  }
  const B = G ?? L, vert = s.dir !== "right" && s.dir !== "left", rev = s.dir === "up" || s.dir === "left", sort = s.mode === "sort";
  const len = vert ? rows : cols, cross = vert ? cols : rows, t = Math.tan((s.angle * Math.PI) / 180);
  const shear = Int32Array.from({ length: len }, (_, p) => Math.round(p * t)), K = keysOf(rgba, L, s.by);
  const idx = new Int32Array(len), keys = new Uint32Array(len), tL = new Float32Array(len), tR = new Uint8Array(len), tG = new Uint8Array(len), tB = new Uint8Array(len);
  const random = mulberry32(s.seed * 131 + 9), cap = sort && s.length < 1 ? Math.max(2, s.length * len * (plain ? 1.25 : 1)) : 0;
  const s0 = Math.min(0, shear[len - 1]), s1 = Math.max(0, shear[len - 1]);
  // which pixels are in the band, read once: a sorted run keeps its light within the band, and lanes don't share pixels
  const inside = new Uint8Array(n);
  for (let p = 0; p < n; p++) inside[p] = B[p] >= lo && B[p] <= hi ? 1 : 0;
  const inBand = (p: number) => p >= 0 && inside[p] === 1;
  let bandMid = -1;
  if (s.inks && !plain) {
    const hist = new Uint32Array(256);
    let c = 0;
    for (let p = 0; p < n; p++)
      if (inBand(p)) {
        hist[Math.min(255, (L[p] * 255) | 0)]++;
        c++;
      }
    if (c > n * 0.01) {
      let a = 0, m = 0;
      while (m < 255 && (a += hist[m]) < c / 2) m++;
      bandMid = m / 255;
    }
  }
  for (let lane = -s1; lane < cross - s0; lane++) {
    for (let i = 0; i < len; i++) {
      const pos = rev ? len - 1 - i : i, c = lane + shear[pos];
      idx[i] = c < 0 || c >= cross ? -1 : vert ? pos * cols + c : c * cols + pos;
    }
    for (let i = 0; i < len; ) {
      if (!inBand(idx[i])) {
        i++;
        continue;
      }
      const most = cap ? Math.max(2, Math.round(cap * (0.2 + 0.8 * random()))) : len; // random piece lengths make the streaks
      let j = i, m = 0;
      while (j < len && m < most && inBand(idx[j])) {
        const p = idx[j];
        tL[m] = L[p];
        tR[m] = rgba[p * 4];
        tG[m] = rgba[p * 4 + 1];
        tB[m] = rgba[p * 4 + 2];
        keys[m] = (K[p] << 12) | m;
        m++;
        j++;
      }
      const order = sort ? keys.subarray(0, m) : null;
      if (order && m > 40) order.sort();
      else if (order)
        for (let a = 1; a < m; a++) {
          const v = order[a];
          let b = a - 1;
          while (b >= 0 && order[b] > v) order[b + 1] = order[b--];
          order[b + 1] = v;
        }
      for (let q = 0; q < m; q++) {
        const p = idx[i + q], f = order ? order[q] & 4095 : 0;
        L[p] = tL[f];
        rgba[p * 4] = tR[f];
        rgba[p * 4 + 1] = tG[f];
        rgba[p * 4 + 2] = tB[f];
      }
      i = j;
    }
  }
  return bandMid;
}

/** The sorted picture as RGBA bytes: in its own colours after Contrast, Light and Invert, or in the two inks. */
function coloured(rgba: Uint8Array, L: Float32Array, bandMid: number, inks: { ink: Rgb; paper: Rgb } | null, tone: { contrast: number; light: number; invert: boolean }): Uint8Array {
  const n = L.length, out = new Uint8Array(n * 4);
  let mid = 0;
  if (inks) {
    const hist = new Uint32Array(256);
    for (let p = 0; p < n; p++) hist[Math.min(255, (L[p] * 255) | 0)]++;
    let med = 0;
    for (let c = 0; med < 255 && (c += hist[med]) < n / 2; ) med++;
    const pm = Math.min(0.65, Math.max(0.35, med / 255));
    mid = bandMid >= 0 ? (pm + bandMid) / 2 : pm; // a dark photo still splits into both inks
  }
  const lum = (c: Rgb) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2], lightInk = inks ? lum(inks.ink) > lum(inks.paper) : false;
  for (let p = 0; p < n; p++) {
    if (inks) {
      const c = (L[p] > mid) === lightInk !== tone.invert ? inks.ink : inks.paper;
      out.set(c, p * 4);
    } else
      for (let ch = 0; ch < 3; ch++) {
        const v = clamp01((rgba[p * 4 + ch] / 255 - 0.5) * tone.contrast + 0.5 + tone.light) * 255;
        out[p * 4 + ch] = Math.round(tone.invert ? 255 - v : v);
      }
    out[p * 4 + 3] = 255;
  }
  return out;
}

// The sorted grid at the drawn size: averaged down for a draft, enlarged past 4000 px smoothly, or with hard edges in inks
const SHOW = `
uniform sampler2D u_sorted;
uniform bool u_hard;
void main() {
  ivec2 s = textureSize(u_sorted, 0);
  o_col = u_hard ? texelFetch(u_sorted, min(ivec2(gl_FragCoord.xy * vec2(s) / u_size), s - 1), 0) : texture(u_sorted, gl_FragCoord.xy / u_size);
}`;

const sorted: Kept<Uint8Array> = new WeakMap(), bands: Kept<Float32Array | null> = new WeakMap();

const glitchEffect: Effect = {
  shaders: [SHOW],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values, colours, tone } = input;
    const k = Math.min(1, MOST_SIDE / Math.max(W, H)), cols = Math.max(8, Math.round(W * k)), rows = Math.max(8, Math.round(H * k));
    const grid = readGrid(gpu, input.source, cols, rows);
    const s: SortSettings = {
      mode: choice(values, "mode"),
      dir: choice(values, "dir"),
      angle: num(values, "angle"),
      by: choice(values, "by"),
      length: num(values, "length"),
      low: num(values, "low"),
      high: num(values, "high"),
      inks: !colours.original,
      seed: input.seed,
    };
    const inks = colours.original ? null : { ink: colours.ink, paper: colours.paper };
    const bytes = keptFor(sorted, grid, JSON.stringify([s, tone, inks]), () => {
      const rgba = grid.slice(), L = toned(fieldOf(grid, cols, rows), tone.contrast, tone.light);
      const band = keptFor(bands, grid, `${tone.contrast}|${tone.light}`, () => bandLight(L, cols, rows)); // a drag of the sort's own settings reads it again
      return coloured(rgba, L, pixelSort(rgba, L, cols, rows, s, band), inks, tone);
    }, 2);
    const pic = gpu.upload(cols, rows, "rgba8", bytes);
    if (cols === input.size.width && rows === input.size.height) return pic;
    const out = gpu.target(input.size.width, input.size.height);
    gpu.draw(SHOW, out, { u_sorted: pic, u_hard: inks !== null && input.size.width > cols });
    gpu.release(pic);
    return out;
  },
};

export default glitchEffect;
