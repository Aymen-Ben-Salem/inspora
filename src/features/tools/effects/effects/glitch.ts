import type { Rgb } from "../engine/colour";
import { choice, type Effect, num } from "../engine/effect";
import { blur, clamp01, steadyTone, toned } from "../engine/grid";
import { edgeRing, groundModel, plainness, ringBlur } from "../engine/helpers/ground";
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
// For speed the grid is laid out along its lanes (on its side for lanes down or up, so a lane reads memory in order),
// Contrast, Light and Invert are applied before the sort (it only moves pixels, so the picture is the same), and what
// does not move with the sort's own settings is kept per grid and tone.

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

type Tone = { contrast: number; light: number; invert: boolean };

/** A studio shot: every side of the edge ring is smooth (his `glitchStudio`); `B` is T's ringBlur with edgeRing's. */
function studio(T: Float32Array, B: Float32Array, cols: number, rows: number, ring: number): boolean {
  const side = [0, 0, 0, 0], count = [0, 0, 0, 0];
  for (let y = 0; y < rows; y++) {
    const top = y < ring, bottom = y >= rows - ring, across = top || bottom; // a row of the ring's top or bottom side, or just its ends
    for (let x = 0; x < cols; x++) {
      if (!across && x === ring) x = Math.max(ring, cols - ring);
      const i = y * cols + x, d = Math.abs(T[i] - B[i]), left = x < ring, right = x >= cols - ring;
      if (top) side[0] += d;
      if (bottom) side[1] += d;
      if (left) side[2] += d;
      if (right) side[3] += d;
      count[0] += +top;
      count[1] += +bottom;
      count[2] += +left;
      count[3] += +right;
    }
  }
  return side.every((v, k) => v / count[k] < 0.045);
}

/**
 * On a studio shot, the subject's softened distance from the ground, which the band is read from; else null. Its tests
 * read `L`, the light in lane order (len × cross; on its side when `vert`), as both look at every side of the edge
 * ring alike; with a ground to model, `upright()` hands the light the right way up, where the model and its blur work.
 * The band is in lane order.
 */
function bandLight(L: Float32Array, len: number, cross: number, vert: boolean, upright: () => Float32Array): Float32Array | null {
  const { ring, r } = edgeRing(len, cross), B = ringBlur(L, len, cross, ring, r);
  if (!studio(L, B, len, cross, ring) || !(plainness(L, B, len, cross, ring) > 0)) return null;
  const cols = vert ? cross : len, rows = vert ? len : cross, U = vert ? upright() : L, { k, distance } = groundModel(U, cols, rows);
  if (!distance) return null;
  const lifted = new Float32Array(U.length);
  for (let i = 0; i < U.length; i++) lifted[i] = U[i] + (distance[i] - U[i]) * k;
  const band = blur(lifted, cols, rows, Math.max(1, Math.round(rows * 0.012)));
  return vert ? onItsSide(band, cols, rows, new Float32Array(band.length)) : band;
}

/** A grid laid on its side, in 32-cell tiles so both sides read memory in order: cell (x, y) moves to (y, x). */
function onItsSide<T extends Uint32Array | Float32Array>(a: T, cols: number, rows: number, out: T): T {
  for (let y0 = 0; y0 < rows; y0 += 32)
    for (let x0 = 0; x0 < cols; x0 += 32) {
      const y1 = Math.min(rows, y0 + 32), x1 = Math.min(cols, x0 + 32);
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) out[x * rows + y] = a[y * cols + x];
    }
  return out;
}

/**
 * The grid in lane order: its pixels (RGBA in one 32-bit word) and light, len × cross, so a lane's position along it is
 * the column and its lane the row. For lanes down or up that is the grid on its side.
 */
type Lanes = { len: number; cross: number; px: Uint32Array; field: Float32Array };

/**
 * What a sort reads for one tone, in lane order: the pixels after Contrast, Light and Invert, the light, its sort keys
 * and its median, and the band's light.
 */
type TonedLanes = { px: Uint32Array; L: Float32Array; lightKeys: Uint16Array; median: number; band: Float32Array | null };

/** Each pixel's sort key in 12 bits by its hue (greys with red) or its saturation, from its untoned RGBA bytes. */
function colourKeys(rgba: Uint8Array, by: "hue" | "sat"): Uint16Array {
  const n = rgba.length / 4, K = new Uint16Array(n);
  for (let p = 0; p < n; p++) {
    const r = rgba[p * 4], g = rgba[p * 4 + 1], b = rgba[p * 4 + 2], mx = Math.max(r, g, b), d = mx - Math.min(r, g, b);
    K[p] = by === "sat" ? ((d / (mx || 1)) * 4095) | 0 : d ? (((mx === r ? (g - b) / d + 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4) % 6) * 682.5) | 0 : 0;
  }
  return K;
}

/**
 * Sorts pixels along their lanes, in place, in lane order (len × cross: a lane's pixels sit in order along a row of
 * `len`): `px` its pixels, `L` its toned light (moved too when `s.inks`), `K` the sort keys, `band` the studio band's
 * light or null. Returns the light at which Custom inks split, or −1 to split at the picture's own median.
 */
export function pixelSort(px: Uint32Array, L: Float32Array, K: Uint16Array, band: Float32Array | null, len: number, cross: number, s: SortSettings): number {
  const lo = Math.min(s.low, s.high), hi = Math.max(s.low, s.high), n = len * cross;
  let G = band, plain = G !== null;
  if (G) {
    // only when the band of light is mostly the ground (a dark subject on a light backdrop): otherwise the subject is in it already
    let inBand = 0, ground = 0;
    for (let p = 0; p < n; p++)
      if (L[p] >= lo && L[p] <= hi) {
        inBand++;
        if (G[p] < lo) ground++;
      }
    if (!(ground > inBand * 0.6)) {
      plain = false;
      G = null;
    }
  }
  const B = G ?? L, rev = s.dir === "up" || s.dir === "left", sort = s.mode === "sort", moveLight = s.inks, t = Math.tan((s.angle * Math.PI) / 180);
  const shear = Int32Array.from({ length: len }, (_, p) => Math.round(p * t));
  const idx = new Int32Array(len), keys = new Uint32Array(len), order = new Uint16Array(len), spare = new Uint16Array(len), count = new Uint32Array(64);
  const tC = new Uint32Array(len), tL = new Float32Array(len), tK = new Uint16Array(len);
  const random = mulberry32(s.seed * 131 + 9), cap = sort && s.length < 1 ? Math.max(2, s.length * len * (plain ? 1.25 : 1)) : 0;
  const s0 = Math.min(0, shear[len - 1]), s1 = Math.max(0, shear[len - 1]);
  // a pixel is tested as the scan reaches it, before its run is written: lanes don't share pixels
  let bandMid = -1;
  if (s.inks && !plain) {
    const hist = new Uint32Array(256);
    let c = 0;
    for (let p = 0; p < n; p++)
      if (B[p] >= lo && B[p] <= hi) {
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
      idx[i] = c < 0 || c >= cross ? -1 : c * len + pos;
    }
    for (let i = 0; i < len; ) {
      const at = idx[i];
      if (at < 0 || !(B[at] >= lo && B[at] <= hi)) {
        i++;
        continue;
      }
      const most = cap ? Math.max(2, Math.round(cap * (0.2 + 0.8 * random()))) : len; // random piece lengths make the streaks
      let j = i, m = 0;
      while (j < len && m < most) {
        const p = idx[j];
        if (p < 0 || !(B[p] >= lo && B[p] <= hi)) break;
        tC[m] = px[p];
        tL[m] = L[p];
        tK[m] = K[p];
        m++;
        j++;
      }
      if (!sort) {
        // smear: the run takes its first pixel
        for (let q = 0; q < m; q++) {
          const p = idx[i + q];
          px[p] = tC[0];
          if (moveLight) L[p] = tL[0];
        }
        i = j;
        continue;
      }
      // a stable sort by key: by insertion for a short run, else by the key's two 6-bit halves
      if (m <= 40) {
        for (let q = 0; q < m; q++) keys[q] = (tK[q] << 12) | q;
        for (let a = 1; a < m; a++) {
          const v = keys[a];
          let b = a - 1;
          while (b >= 0 && keys[b] > v) keys[b + 1] = keys[b--];
          keys[b + 1] = v;
        }
        for (let q = 0; q < m; q++) order[q] = keys[q] & 4095;
      } else {
        count.fill(0);
        for (let q = 0; q < m; q++) count[tK[q] & 63]++;
        for (let b = 0, at = 0; b < 64; b++) {
          const c = count[b];
          count[b] = at;
          at += c;
        }
        for (let q = 0; q < m; q++) spare[count[tK[q] & 63]++] = q;
        count.fill(0);
        for (let q = 0; q < m; q++) count[tK[q] >> 6]++;
        for (let b = 0, at = 0; b < 64; b++) {
          const c = count[b];
          count[b] = at;
          at += c;
        }
        for (let a = 0; a < m; a++) {
          const q = spare[a];
          order[count[tK[q] >> 6]++] = q;
        }
      }
      for (let q = 0; q < m; q++) {
        const p = idx[i + q], f = order[q];
        px[p] = tC[f];
        if (moveLight) L[p] = tL[f];
      }
      i = j;
    }
  }
  return bandMid;
}

/** A grid's pixels laid out along lanes down or up (on its side) or across, with its light. */
function lanesOf(grid: Uint8Array, cols: number, rows: number, vert: boolean): Lanes {
  const px = new Uint32Array(grid.slice().buffer, 0, cols * rows), field = fieldOf(grid, cols, rows);
  if (!vert) return { len: cols, cross: rows, px, field };
  return { len: rows, cross: cols, px: onItsSide(px, cols, rows, new Uint32Array(px.length)), field: onItsSide(field, cols, rows, new Float32Array(field.length)) };
}

/**
 * The lanes after Contrast, Light and Invert, with the light's sort keys and median and, on a studio shot, the band's
 * light: one pass over the pixels, as a drag of Light runs this on every step.
 */
function tonedLanes(grid: Uint8Array, cols: number, rows: number, vert: boolean, lanes: Lanes, tone: Tone): TonedLanes {
  const n = cols * rows, F = lanes.field, L = new Float32Array(n), lightKeys = new Uint16Array(n), hist = new Uint32Array(256);
  // one table a channel, each value already in its place in the pixel's word, so a pixel is toned in one step
  const lut = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)], word = new Uint32Array(1), bytes = new Uint8Array(word.buffer);
  for (let v = 0; v < 256; v++) {
    const c = clamp01((v / 255 - 0.5) * tone.contrast + 0.5 + tone.light) * 255;
    for (let ch = 0; ch < 3; ch++) {
      bytes.fill(0);
      bytes[ch] = Math.round(tone.invert ? 255 - c : c);
      lut[ch][v] = word[0];
    }
  }
  bytes.fill(0);
  bytes[3] = 255;
  const [lr, lg, lb] = lut, alpha = word[0], from = new Uint8Array(lanes.px.buffer, lanes.px.byteOffset, n * 4), px = new Uint32Array(n);
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    const v = Math.fround(clamp01((F[p] - 0.5) * tone.contrast + 0.5 + tone.light)); // grid.ts `toned`, as L holds it
    L[p] = v;
    lightKeys[p] = (v * 4095) | 0;
    hist[Math.min(255, (v * 255) | 0)]++; // sorting only moves pixels, so the light's median is the sorted picture's
    px[p] = (lr[from[i]] | lg[from[i + 1]] | lb[from[i + 2]] | alpha) >>> 0;
  }
  let median = 0;
  for (let c = 0; median < 255 && (c += hist[median]) < n / 2; ) median++;
  const band = bandLight(L, lanes.len, lanes.cross, vert, () => toned(fieldOf(grid, cols, rows), tone.contrast, tone.light));
  return { px, L, lightKeys, median, band };
}

/** The sorted pixels in their own colours, or in the two inks split near the light's median. */
function inInks(L: Float32Array, median: number, bandMid: number, inks: { ink: Rgb; paper: Rgb }, invert: boolean): Uint32Array {
  const pm = Math.min(0.65, Math.max(0.35, median / 255)), mid = bandMid >= 0 ? (pm + bandMid) / 2 : pm; // a dark photo still splits into both inks
  const lum = (c: Rgb) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2], lightInk = lum(inks.ink) > lum(inks.paper);
  const word = (c: Rgb) => new Uint32Array(Uint8Array.of(c[0], c[1], c[2], 255).buffer)[0];
  const ink = word(inks.ink), paper = word(inks.paper), out = new Uint32Array(L.length);
  for (let p = 0; p < L.length; p++) out[p] = (L[p] > mid) === lightInk !== invert ? ink : paper;
  return out;
}

const lanesKept: Kept<Lanes> = new WeakMap(), tonedKept: Kept<TonedLanes> = new WeakMap(), keysKept: Kept<Uint16Array> = new WeakMap();

/**
 * The sorted picture's RGBA bytes in lane order (len × cross; `onSide` when its lanes ran down or up), from a grid of
 * cols × rows, rows top first.
 */
export function sortedPicture(grid: Uint8Array, cols: number, rows: number, s: SortSettings, tone: Tone, inks: { ink: Rgb; paper: Rgb } | null) {
  const vert = s.dir !== "right" && s.dir !== "left", lanes = keptFor(lanesKept, grid, `${vert}`, () => lanesOf(grid, cols, rows, vert), 2);
  const t = keptFor(tonedKept, grid, `${vert}|${tone.contrast}|${tone.light}|${tone.invert}`, () => tonedLanes(grid, cols, rows, vert, lanes, tone), 2);
  const by = s.by === "hue" || s.by === "sat" ? s.by : null, rgba = () => new Uint8Array(lanes.px.buffer, lanes.px.byteOffset, cols * rows * 4);
  const K = by ? keptFor(keysKept, grid, `${vert}|${by}`, () => colourKeys(rgba(), by), 2) : t.lightKeys;
  const px = t.px.slice(), L = s.inks ? t.L.slice() : t.L, bandMid = pixelSort(px, L, K, t.band, lanes.len, lanes.cross, s);
  const out = inks ? inInks(L, t.median, bandMid, inks, tone.invert) : px;
  return { bytes: new Uint8Array(out.buffer), len: lanes.len, cross: lanes.cross, onSide: vert };
}

// The sorted grid at the drawn size: averaged down for a draft, enlarged past 4000 px smoothly, or with hard edges in
// inks; a grid on its side is read with its two sides swapped
const SHOW = `
uniform sampler2D u_sorted;
uniform bool u_hard;
uniform bool u_onSide;
void main() {
  ivec2 s = textureSize(u_sorted, 0);
  if (u_onSide) s = s.yx;
  vec2 uv = gl_FragCoord.xy / u_size;
  ivec2 t = min(ivec2(gl_FragCoord.xy * vec2(s) / u_size), s - 1);
  if (u_onSide) {
    uv = uv.yx;
    t = t.yx;
  }
  o_col = u_hard ? texelFetch(u_sorted, t, 0) : texture(u_sorted, uv);
}`;

const sorted: Kept<ReturnType<typeof sortedPicture>> = new WeakMap();

const glitchEffect: Effect = {
  shaders: [SHOW],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values, colours } = input, tone = steadyTone(input.tone); // a redraw a hair apart keeps the tone's work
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
    const R0=performance.now();const picture = keptFor(sorted, grid, JSON.stringify([s, tone, inks]), () => sortedPicture(grid, cols, rows, s, tone, inks), 2);
    const R1=performance.now();const pic = gpu.upload(picture.len, picture.cross, "rgba8", picture.bytes);
    if (!picture.onSide && cols === input.size.width && rows === input.size.height) return pic;
    const out = gpu.target(input.size.width, input.size.height);
    gpu.draw(SHOW, out, { u_sorted: pic, u_hard: inks !== null && input.size.width > cols, u_onSide: picture.onSide });
    gpu.release(pic);const R2=performance.now();console.log(`at ${R0.toFixed(0)} picture ${(R1-R0).toFixed(0)} gpu ${(R2-R1).toFixed(0)}`);
    return out;
  },
};

export default glitchEffect;
