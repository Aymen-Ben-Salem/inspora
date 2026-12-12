import type { Rgb } from "../engine/colour";
import { choice, type Effect, type EffectInput, num } from "../engine/effect";
import { blur, clamp01, kthSmallest, steadyTone, toned } from "../engine/grid";
import { coons, edgeRing, plainness, type RingSides, ringSides } from "../engine/helpers/ground";
import { type Kept, keptFor } from "../engine/helpers/kept";
import { fieldOf, gridSurface, readGrid } from "../engine/helpers/read";
import { ghash, mulberry32 } from "../engine/random";

// Glitch: pixel sorting. Lanes run down, up, right or left, tilted by up to 45° by a shear (every pixel sits in exactly
// one lane, nothing is resampled). Along a lane, runs whose light lies between From and To are sorted by light, hue or
// saturation, lowest first in the lane's direction, or smeared with their first pixel. Sort cuts each run into random
// pieces up to Run length: a smooth gradient sorted whole comes back as it was, and the cuts pour it into streaks.
// Ported from his `drawGlitch` as his Nov 29 fix redefines it (effects.js at dd71277): on a studio shot (a subject on a
// plain, light ground) the band is read from the subject's distance from the ground, so the subject sorts and the
// backdrop stays clean; Custom inks split halfway toward the band's own median, so the sorted runs cross the split.
// Sorting is serial, so it runs on the CPU (ADR 0001) on a grid of at most 4000 pixels a side, the same grid for a
// draft and the full render.
//
// For speed:
// - The CPU moves no pixels. It works out where along its lane each pixel comes from, two bytes a pixel, and the GPU,
//   which has the grid too, puts each pixel in its place after Contrast, Light and Invert.
// - His pieces' lengths came from one random stream run through the whole picture; ours are drawn lane by lane, each
//   lane from its own seed, so a lane sorts the same whatever is sorted beside it. A draft, half the size, sorts every
//   second lane and shows those: the very lanes the full render will have, for half the work.
// - The grid is laid out along its lanes (on its side for lanes down or up; by lane for a tilt), so a lane is sorted
//   as one run of memory, and what does not move with the sort's own settings is kept per grid and tone.
// - A studio shot's band is a soft light, blurred over a hundredth of the picture: it is modelled on a grid coarse
//   enough for that blur to span nine cells and read back between them, so a step of Light models a few thousand
//   cells, not the whole grid.

/** The longest side sorted: a pixel's place along its lane packs into 12 bits. */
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

type Tone = EffectInput["tone"];
type Light = Pick<Tone, "contrast" | "light">;

/**
 * Whether one side of the edge ring is smooth: on the strip x0..x1 × y0..y1 the toned light lies within 0.045 of its
 * blur on average (his `glitchStudio`). Tones just the strip and the cells its blur reads into `L`, and writes the
 * strip's blur (grid.ts `blur` of radius r) into `B`, by way of `t`; all three are grids of len × cross.
 */
function smoothSide(F: Float32Array, lit: (f: number) => number, L: Float32Array, t: Float32Array, B: Float32Array, len: number, cross: number, r: number, x0: number, x1: number, y0: number, y1: number): boolean {
  const X1 = len - 1, Y1 = cross - 1, inv = 1 / (2 * r + 1), w = x1 - x0;
  const ex0 = Math.max(0, x0 - r - 1), ex1 = Math.min(len, x1 + r + 1), ey0 = Math.max(0, y0 - r - 1), ey1 = Math.min(cross, y1 + r + 1);
  for (let y = ey0; y < ey1; y++) {
    const row = y * len;
    for (let x = ex0; x < ex1; x++) L[row + x] = lit(F[row + x]);
    let acc = 0;
    for (let x = x0 - r; x <= x0 + r; x++) acc += L[row + (x < 0 ? 0 : x > X1 ? X1 : x)];
    for (let x = x0; x < x1; x++) {
      t[row + x] = acc * inv;
      const a = x + r + 1, b = x - r;
      acc += L[row + (a > X1 ? X1 : a)] - L[row + (b < 0 ? 0 : b)];
    }
  }
  const acc = new Float64Array(w);
  for (let y = y0 - r; y <= y0 + r; y++) for (let i = 0, row = (y < 0 ? 0 : y > Y1 ? Y1 : y) * len + x0; i < w; i++) acc[i] += t[row + i];
  let sum = 0;
  for (let y = y0; y < y1; y++) {
    const ro = y * len + x0, a = y + r + 1, b = y - r, ra = (a > Y1 ? Y1 : a) * len + x0, rb = (b < 0 ? 0 : b) * len + x0;
    for (let i = 0; i < w; i++) {
      B[ro + i] = acc[i] * inv;
      sum += Math.abs(L[ro + i] - B[ro + i]);
      acc[i] += t[ra + i] - t[rb + i];
    }
  }
  return sum / (w * (y1 - y0)) < 0.045;
}

/** Grids of floats to work in, kept between sorts unless an export made them large. They are not cleared. */
/** The largest scratch grid kept between sorts: a stage's (1536 px), not an export's. */
const SCRATCH_CELLS = 2_400_000;
const spareFloats: Float32Array[] = [];
function floats(slot: number, cells: number): Float32Array {
  if (spareFloats[slot]?.length >= cells) return spareFloats[slot];
  const made = new Float32Array(cells);
  if (cells <= SCRATCH_CELLS) spareFloats[slot] = made;
  return made;
}

/**
 * The light a studio band is modelled on: the light before Contrast and Light, in lane order, averaged over squares
 * of `q` cells a side, `cols` × `rows` of them (the grid's own cells when q is 1).
 */
type Soft = { q: number; cols: number; rows: number; field: Float32Array };

function softLight(F: Float32Array, len: number, cross: number, q: number): Soft {
  if (q === 1) return { q, cols: len, rows: cross, field: F };
  const cols = Math.ceil(len / q), rows = Math.ceil(cross / q), field = new Float32Array(cols * rows);
  for (let j = 0; j < rows; j++) {
    const y0 = j * q, y1 = Math.min(cross, y0 + q);
    for (let y = y0; y < y1; y++)
      for (let i = 0, x = 0; i < cols; i++) {
        let sum = 0;
        for (const x1 = Math.min(len, x + q); x < x1; x++) sum += F[y * len + x];
        field[j * cols + i] += sum;
      }
    for (let i = 0; i < cols; i++) field[j * cols + i] /= (y1 - y0) * (Math.min(len, (i + 1) * q) - i * q);
  }
  return { q, cols, rows, field };
}

/** A soft grid read at each cell of the lanes, between its own cells: a straight line from one cell's centre to the next. */
function enlarged(a: Float32Array, { q, cols, rows }: Soft, len: number, cross: number): Float32Array {
  const out = new Float32Array(len * cross), row = new Float32Array(cols), half = (q - 1) / 2; // soft cell i's centre lies at i · q + half
  for (let y = 0; y < cross; y++) {
    const f = Math.min(rows - 1, Math.max(0, (y - half) / q)), j = Math.floor(f), fy = f - j, a0 = j * cols, a1 = Math.min(rows - 1, j + 1) * cols, o = y * len;
    for (let i = 0; i < cols; i++) row[i] = a[a0 + i] + (a[a1 + i] - a[a0 + i]) * fy;
    let x = 0;
    for (const end = Math.min(len, Math.ceil(half)); x < end; x++) out[o + x] = row[0]; // before the first centre
    for (let i = 0; i + 1 < cols; i++) {
      const step = (row[i + 1] - row[i]) / q, end = Math.min(len, x + q);
      for (let v = row[i] + (x - (i * q + half)) * step; x < end; x++, v += step) out[o + x] = v;
    }
    for (; x < len; x++) out[o + x] = row[cols - 1]; // past the last
  }
  return out;
}

/**
 * On a studio shot, the subject's softened distance from the ground, which the band is read from, in lane order; else
 * null. A studio shot is smooth on every side of its edge ring and plain there. The tests look at every side alike, so
 * they read the light in lane order (len × cross; on its side when `vert`), a side at a time and the side that failed
 * last first: a photo is seldom smooth on every side, and a step of Light seldom changes which is not. The ground is
 * his Coons patch of the ring's sides (ground.ts `groundModel`), joined as the picture stands upright.
 */
function bandLight(lanes: Lanes, tone: Light, vert: boolean): Float32Array | null {
  const { len, cross, field: F } = lanes, { ring, r } = edgeRing(len, cross), n = len * cross, L = floats(3, n), B = floats(4, n), t = floats(5, n);
  const lit = (f: number) => clamp01((f - 0.5) * tone.contrast + 0.5 + tone.light);
  // the ring's sides, each the whole way along: top, bottom, left, right
  const sides = [[0, len, 0, Math.min(ring, cross)], [0, len, Math.max(0, cross - ring), cross], [0, Math.min(ring, len), 0, cross], [Math.max(0, len - ring), len, 0, cross]];
  for (let i = 0; i < 4; i++) {
    const side = ((lanes.busy ?? 0) + i) % 4, [x0, x1, y0, y1] = sides[side];
    if (smoothSide(F, lit, L, t, B, len, cross, r, x0, x1, y0, y1)) continue;
    lanes.busy = side;
    return null;
  }
  const k = plainness(L, B, len, cross, ring);
  if (!(k > 0)) return null;
  // the ground's sides as the picture stands upright: the patch reads its corners off the top and bottom sides
  const s = ringSides(B, len, cross, ring), end = cross - 1;
  const up: RingSides = vert ? { top: s.lef, bot: s.rig, lef: s.top, rig: s.bot, c00: s.lef[0], c10: s.lef[end], c01: s.rig[0], c11: s.rig[end] } : s;
  // his blur's radius, and squares of cells that nine of span it
  const radius = Math.max(1, Math.round((vert ? len : cross) * 0.012));
  const soft = (lanes.soft ??= softLight(F, len, cross, Math.max(1, Math.round((2 * radius + 1) / 9)))), { q, cols, rows } = soft;
  const T = new Float32Array(cols * rows), D = new Float32Array(cols * rows);
  for (let j = 0; j < rows; j++) {
    const y = Math.min(cross - 1, j * q + (q >> 1)), v = y / Math.max(1, cross - 1);
    for (let i = 0; i < cols; i++) {
      const x = Math.min(len - 1, i * q + (q >> 1)), u = x / Math.max(1, len - 1), at = j * cols + i;
      T[at] = lit(soft.field[at]);
      D[at] = Math.abs(T[at] - (vert ? coons(up, y, x, v, u) : coons(up, x, y, u, v)));
    }
  }
  // the subject is the light's distance from the ground (its 97th percentile is 1), and the light is lifted toward it
  const far = Math.max(0.12, kthSmallest(D.slice(), Math.floor(D.length * 0.97)));
  for (let i = 0; i < T.length; i++) T[i] += (clamp01(D[i] / far) - T[i]) * k;
  const band = blur(T, cols, rows, q === 1 ? radius : Math.max(1, Math.round(((2 * radius + 1) / q - 1) / 2)));
  return q === 1 ? band : enlarged(band, soft, len, cross);
}

/** A grid laid on its side, in 32-cell tiles so both sides read memory in order: cell (x, y) moves to (y, x). */
function onItsSide<T extends Uint16Array | Float32Array>(a: T, cols: number, rows: number, out: T): T {
  for (let y0 = 0; y0 < rows; y0 += 32)
    for (let x0 = 0; x0 < cols; x0 += 32) {
      const y1 = Math.min(rows, y0 + 32), x1 = Math.min(cols, x0 + 32);
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) out[x * rows + y] = a[y * cols + x];
    }
  return out;
}

/**
 * The grid's light before Contrast and Light, in lane order: len × cross, so a pixel's place along its lane is the
 * column and its lane the row. For lanes down or up that is the grid on its side. Once a studio band asks: the light
 * its model reads, and the side of the edge ring last found busy.
 */
type Lanes = { len: number; cross: number; field: Float32Array; soft?: Soft; busy?: number };

/**
 * What is kept for one tone: on a studio shot the band's light, in lane order; and, once they are asked for, the toned
 * light's median in bytes and its sort keys.
 */
type TonedLanes = { band: Float32Array | null; median?: number; sorts: number; lightKeys?: Uint16Array };

/** Each pixel's sort key in 12 bits by its hue (greys with red) or its saturation, from its untoned RGBA bytes, in lane order. */
function colourKeys(rgba: Uint8Array, cols: number, rows: number, vert: boolean, by: "hue" | "sat"): Uint16Array {
  const n = cols * rows, K = new Uint16Array(n);
  for (let p = 0; p < n; p++) {
    const r = rgba[p * 4], g = rgba[p * 4 + 1], b = rgba[p * 4 + 2], mx = Math.max(r, g, b), d = mx - Math.min(r, g, b);
    K[p] = by === "sat" ? ((d / (mx || 1)) * 4095) | 0 : d ? (((mx === r ? (g - b) / d + 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4) % 6) * 682.5) | 0 : 0;
  }
  return vert ? onItsSide(K, cols, rows, new Uint16Array(n)) : K;
}

/** Each pixel's sort key in 12 bits by its light after Contrast and Light. */
function lightKeys(F: Float32Array, tone: Light): Uint16Array {
  const K = new Uint16Array(F.length), { contrast, light } = tone;
  for (let p = 0; p < F.length; p++) {
    const v = (F[p] - 0.5) * contrast + 0.5 + light;
    K[p] = (Math.fround(v < 0 ? 0 : v > 1 ? 1 : v) * 4095) | 0;
  }
  return K;
}

/** The light's median in bytes, after Contrast and Light: sorting only moves pixels, so it is the sorted picture's. */
function medianLight(F: Float32Array, tone: Light): number {
  const hist = new Uint32Array(256), n = F.length;
  for (let p = 0; p < n; p++) hist[Math.min(255, (Math.fround(clamp01((F[p] - 0.5) * tone.contrast + 0.5 + tone.light)) * 255) | 0)]++;
  let median = 0;
  for (let c = 0; median < 255 && (c += hist[median]) < n / 2; ) median++;
  return median;
}

const oneFloat = new Float32Array(1), itsBits = new Int32Array(oneFloat.buffer);
/** A float's bits: floats that aren't negative order as their bits do, so a light is tested against a bound by its bits alone. */
const bitsOf = (v: number) => ((oneFloat[0] = v), itsBits[0]);
const bits = (a: Float32Array) => new Int32Array(a.buffer, a.byteOffset, a.length);

/**
 * The bits of the least 32-bit float in 0..1 that passes `test`, a test that stays passed as the float grows; the
 * bits of 2 when none passes.
 */
function leastBits(test: (v: number) => boolean): number {
  if (!test(1)) return bitsOf(2);
  let a = 0, b = bitsOf(1);
  while (a < b) {
    const m = (a + b) >> 1;
    itsBits[0] = m;
    if (test(oneFloat[0])) b = m;
    else a = m + 1;
  }
  return a;
}

/**
 * Which lanes a sort works on, and where each lies. A lane is numbered by the row it starts on: the pixel at
 * (place, row) of the lane-order grid lies in lane row − shear[place]. Every `every`-th lane is sorted, the lanes
 * whose number divides by it, `first` the lowest of them and `rows` their count.
 */
type Laning = { len: number; cross: number; shear: Float32Array; every: number; first: number; rows: number };

function laning(len: number, cross: number, angle: number, every: number): Laning {
  const t = Math.tan((angle * Math.PI) / 180), shear = Float32Array.from({ length: len }, (_, p) => Math.round(p * t));
  const lowest = -Math.max(0, shear[len - 1]), highest = cross - 1 - Math.min(0, shear[len - 1]), first = Math.ceil(lowest / every) * every;
  return { len, cross, shear, every, first, rows: Math.floor((highest - first) / every) + 1 };
}

/**
 * A field in lane order laid out by lane for a tilt: the pixels of the lanes sorted, a lane a row (the lane
 * first + r · every in row r), each pixel at its place along it. In tiles, so both sides read memory in order; a cell
 * of a lane outside the grid is left as it was.
 */
function byLane<T extends Float32Array | Uint16Array>(a: T, g: Laning, out: T): T {
  const { len, cross, shear, every, first, rows } = g, from = new Int32Array(len);
  for (let p = 0; p < len; p++) from[p] = shear[p] * len + p; // where a lane's pixel at this place lies, from the lane's own row on
  for (let r0 = 0; r0 < rows; r0 += 64)
    for (let p0 = 0; p0 < len; p0 += 32) {
      const r1 = Math.min(rows, r0 + 64), p1 = Math.min(len, p0 + 32), sa = Math.min(shear[p0], shear[p1 - 1]), sb = Math.max(shear[p0], shear[p1 - 1]);
      for (let r = r0; r < r1; r++) {
        const lane = first + r * every, src = lane * len, dst = r * len;
        if (lane + sa >= 0 && lane + sb < cross) for (let p = p0; p < p1; p++) out[dst + p] = a[src + from[p]];
        else if (lane + sb >= 0 && lane + sa < cross)
          for (let p = p0; p < p1; p++) if (lane + shear[p] >= 0 && lane + shear[p] < cross) out[dst + p] = a[src + from[p]]; // a lane that leaves the grid in this tile
      }
    }
  return out;
}

/**
 * Grids to lay tilted lanes' keys and moves out in, kept between sorts (a drag of Tilt lays the lanes out again on
 * every step) unless an export made them large. A cell outside the grid is never read, so they aren't cleared.
 */
const spareWords: Uint16Array[] = [];
function words(slot: number, cells: number): Uint16Array {
  if (spareWords[slot]?.length >= cells) return spareWords[slot];
  const made = new Uint16Array(cells);
  if (cells <= SCRATCH_CELLS) spareWords[slot] = made;
  return made;
}

/**
 * Where a sort moves each pixel from: two bytes a pixel, the place along its own lane (12 bits) of the pixel that
 * lands there and, in the top bit, with Custom inks, whether that pixel's light is over the inks' split.
 * - With every lane sorted (`every` 1), `moves` is in lane order, len × cross.
 * - With every second lane or fewer sorted (a draft), `moves` holds those lanes by lane, len × rows: row r is the lane
 *   first + r · every, its pixels at their places along it.
 */
export type Moves = Laning & { moves: Uint16Array };

/**
 * Sorts pixels along every `every`-th lane. `F` is their light before Contrast and Light, 0..1, `K` their sort keys
 * (null to work the toned light's out as it is read), `band` the studio band's light or null, all in lane order
 * (len × cross: a lane's pixels sit in order along a row of `len`, before any tilt); `median` gives the toned light's
 * median in bytes (the inks split near it).
 *
 * Contrast and Light only ever raise a pixel's light with the light it had, so "its toned light is in the band" is
 * tested on the untoned light against two bounds found once (the same pixels, with no sum a pixel), and only the
 * pixels of a run have their toned light worked out, for their keys.
 */
export function sortMoves(F: Float32Array, K: Uint16Array | null, band: Float32Array | null, len: number, cross: number, s: SortSettings, tone: Light, median: () => number, every = 1): Moves {
  const lo = Math.min(s.low, s.high), hi = Math.max(s.low, s.high), n = len * cross, { contrast, light } = tone;
  const lit = (f: number) => Math.fround(clamp01((f - 0.5) * contrast + 0.5 + light)); // grid.ts `toned`, as a Float32Array holds it
  // the least and the most light before the tone whose toned light is in the band, as bits; a tone that turned the
  // light round (no slider does) is tested on its toned light instead
  let lights = F, loF = leastBits((f) => lit(f) >= lo), hiF = leastBits((f) => lit(f) > hi) - 1;
  if (!(contrast > 0)) {
    lights = toned(F, contrast, light);
    loF = leastBits((v) => v >= lo);
    hiF = leastBits((v) => v > hi) - 1;
  }
  let G = band, plain = G !== null;
  if (G) {
    // only when the band of light is mostly the ground (a dark subject on a light backdrop): otherwise the subject is
    // in it already. Counted on a pixel in every square of a 256th of the shorter side: the band is soft, and the
    // answer is far from the line or of no account
    const Lb = bits(lights), st = Math.max(1, Math.round(Math.min(len, cross) / 256));
    let inBand = 0, ground = 0;
    for (let y = st >> 1; y < cross; y += st)
      for (let p = y * len + (st >> 1), end = (y + 1) * len; p < end; p += st)
        if (Lb[p] >= loF && Lb[p] <= hiF) {
          inBand++;
          if (G[p] < lo) ground++;
        }
    if (!(ground > inBand * 0.6)) {
      plain = false;
      G = null;
    }
  }
  // the field the band is read from, and its bounds: the band's light on a plain ground, else the light itself
  const test = G ?? lights, loB = G ? leastBits((v) => v >= lo) : loF, hiB = G ? leastBits((v) => v > hi) - 1 : hiF;
  const rev = s.dir === "up" || s.dir === "left", sort = s.mode === "sort", g = laning(len, cross, s.angle, every), { shear, first, rows } = g;
  const cap = sort && s.length < 1 ? Math.max(2, s.length * len * (plain ? 1.25 : 1)) : 0, tilted = shear[len - 1] !== 0, rising = shear[len - 1] > 0;
  // the inks split near the light's median, halfway toward the band's own: a dark photo still splits into both inks
  const marks = s.inks;
  let overB = bitsOf(2); // no light is over it
  if (marks) {
    let bandMid = -1;
    if (!plain) {
      const hist = new Uint32Array(256), Tb = bits(test);
      let c = 0;
      for (let p = 0; p < n; p++)
        if (Tb[p] >= loB && Tb[p] <= hiB) {
          hist[Math.min(255, (lit(F[p]) * 255) | 0)]++;
          c++;
        }
      if (c > n * 0.01) {
        let a = 0, m = 0;
        while (m < 255 && (a += hist[m]) < c / 2) m++;
        bandMid = m / 255;
      }
    }
    const pm = Math.min(0.65, Math.max(0.35, median() / 255)), split = bandMid >= 0 ? (pm + bandMid) / 2 : pm;
    overB = contrast > 0 ? leastBits((f) => lit(f) > split) : leastBits((v) => v > split);
  }
  // Tilted lanes are laid out by lane first, so each is sorted as one run of memory; upright, the grid is that layout
  // already. The moves are written by lane, then, with every lane sorted and a tilt, put back in the grid's order.
  const cells = rows * len, whole = every === 1, moves = new Uint16Array(whole ? n : cells);
  let Fv = F, Tb = bits(test), Ob = bits(lights), KK = K, laid: Uint16Array = moves;
  if (tilted) {
    Fv = byLane(F, g, floats(0, cells));
    Tb = bits(test === F ? Fv : byLane(test, g, floats(1, cells)));
    Ob = lights === F ? bits(Fv) : test === lights ? Tb : bits(byLane(lights, g, floats(2, cells)));
    KK = K && byLane(K, g, words(0, cells));
    if (whole) laid = words(1, cells);
  }
  // a lane is scanned in its direction: its i-th pixel sits at place i, or at last − i going up or left
  const packed = new Uint32Array(len), spare = new Uint32Array(len), low = new Uint32Array(64), high = new Uint32Array(64);
  const last = len - 1, step = rev ? -1 : 1, places = Uint16Array.from({ length: len }, (_, p) => p);
  for (let row = 0; row < rows; row++) {
    // the places along this lane that lie in the grid: it steps over the lanes' rows from `near` to `far`, found by halving
    const lane = first + row * every;
    let pa = 0, pb = len;
    if (tilted) {
      const near = rising ? -lane : cross - 1 - lane, far = rising ? cross - 1 - lane : -lane;
      for (let a = 0, b = len; ; ) {
        if (a >= b) {
          pa = a;
          break;
        }
        const m = (a + b) >> 1;
        if (rising ? shear[m] >= near : shear[m] <= near) b = m;
        else a = m + 1;
      }
      for (let a = pa, b = len; ; ) {
        if (a >= b) {
          pb = a;
          break;
        }
        const m = (a + b) >> 1;
        if (rising ? shear[m] > far : shear[m] < far) b = m;
        else a = m + 1;
      }
      if (pa >= pb) continue;
    }
    // where the lane is read (its row of the grid, or of the layout) and, `put` cells on, where its moves are written
    const o = (tilted ? row : lane) * len + (rev ? last : 0), put = row * len + (rev ? last : 0) - o, to = rev ? last - pa + 1 : pb;
    const random = cap ? mulberry32((ghash(lane, 7, s.seed * 131 + 9) * 4294967296) >>> 0) : null; // each lane cuts its own pieces
    if (!marks) laid.set(pa === 0 && pb === len ? places : places.subarray(pa, pb), row * len + pa); // a pixel no run takes stays where it is
    for (let i = rev ? last - (pb - 1) : pa; i < to; ) {
      const x = o + step * i, b = Tb[x], w = x + put;
      if (b < loB || b > hiB) {
        if (marks) laid[w] = (rev ? last - i : i) | (Ob[x] >= overB ? 0x8000 : 0);
        i++;
        continue;
      }
      const most = random ? Math.max(2, Math.round(cap * (0.2 + 0.8 * random()))) : len; // random piece lengths make the streaks
      const end = Math.min(to, i + most);
      let j = i;
      if (!sort) {
        // smear: the run takes its first pixel
        const from = (rev ? last - i : i) | (marks && Ob[x] >= overB ? 0x8000 : 0);
        laid[w] = from;
        j++;
        for (let y = x + step, v = 0; j < end && (v = Tb[y]) >= loB && v <= hiB; j++, y += step) laid[y + put] = from;
        i = j;
        continue;
      }
      // the run, each pixel's key packed over its place in the scan; a run that may be long counts its keys' two
      // 6-bit halves as it goes
      const long = end - i > 40;
      if (long) {
        low.fill(0);
        high.fill(0);
      }
      let m = 0;
      for (let y = x, v = b; ; ) {
        let key = 0;
        if (KK) key = KK[y];
        else {
          const l = (Fv[y] - 0.5) * contrast + 0.5 + light;
          key = (Math.fround(l < 0 ? 0 : l > 1 ? 1 : l) * 4095) | 0;
        }
        packed[m] = (key << 12) | (i + m);
        m++;
        if (long) {
          low[key & 63]++;
          high[key >> 6]++;
        }
        y += step;
        if (++j >= end || (v = Tb[y]) < loB || v > hiB) break;
      }
      // a stable sort by key: by insertion for a short run, else by the key's halves, the second pass writing the moves
      if (m <= 40) {
        for (let a = 1; a < m; a++) {
          const v = packed[a];
          let c = a - 1;
          while (c >= 0 && packed[c] > v) packed[c + 1] = packed[c--];
          packed[c + 1] = v;
        }
        if (marks)
          for (let a = 0; a < m; a++) {
            const f = packed[a] & 4095;
            laid[w + step * a] = (rev ? last - f : f) | (Ob[o + step * f] >= overB ? 0x8000 : 0);
          }
        else if (rev) for (let a = 0; a < m; a++) laid[w - a] = last - (packed[a] & 4095);
        else for (let a = 0; a < m; a++) laid[w + a] = packed[a] & 4095;
      } else {
        for (let c = 0, a = 0, d = 0; c < 64; c++) {
          const l = low[c], h = high[c];
          low[c] = a;
          high[c] = d;
          a += l;
          d += h;
        }
        for (let q = 0; q < m; q++) {
          const v = packed[q];
          spare[low[(v >> 12) & 63]++] = v;
        }
        if (marks)
          for (let q = 0; q < m; q++) {
            const v = spare[q], f = v & 4095;
            laid[w + step * high[v >> 18]++] = (rev ? last - f : f) | (Ob[o + step * f] >= overB ? 0x8000 : 0);
          }
        else if (rev)
          for (let q = 0; q < m; q++) {
            const v = spare[q];
            laid[w - high[v >> 18]++] = last - (v & 4095);
          }
        else
          for (let q = 0; q < m; q++) {
            const v = spare[q];
            laid[w + high[v >> 18]++] = v & 4095;
          }
      }
      i = j;
    }
  }
  if (tilted && whole)
    for (let c0 = 0; c0 < cross; c0 += 16)
      for (let p0 = 0; p0 < len; p0 += 64) {
        const c1 = Math.min(cross, c0 + 16), p1 = Math.min(len, p0 + 64);
        for (let c = c0; c < c1; c++) for (let at = c * len, p = p0; p < p1; p++) moves[at + p] = laid[(c - shear[p] - first) * len + p];
      }
  return { ...g, moves };
}

/** A grid's light laid out along lanes down or up (on its side) or across. */
function lanesOf(grid: Uint8Array, cols: number, rows: number, vert: boolean): Lanes {
  const field = fieldOf(grid, cols, rows);
  return vert ? { len: rows, cross: cols, field: onItsSide(field, cols, rows, new Float32Array(field.length)) } : { len: cols, cross: rows, field };
}

const lanesKept: Kept<Lanes> = new WeakMap(), tonedKept: Kept<TonedLanes> = new WeakMap(), keysKept: Kept<Uint16Array> = new WeakMap();

/** Lanes down or up lie along the grid's columns: the lane-order grid is the grid on its side. */
const onSide = (dir: string) => dir !== "right" && dir !== "left";

/**
 * Where the sort moves each pixel of a grid (cols × rows RGBA bytes, rows top first) from, along every `every`-th
 * lane. Invert and the inks' colours don't move a pixel: the drawing applies them.
 */
export function sortedMoves(grid: Uint8Array, cols: number, rows: number, s: SortSettings, tone: Light, every = 1): Moves {
  const vert = onSide(s.dir), lanes = keptFor(lanesKept, grid, `${vert}`, () => lanesOf(grid, cols, rows, vert), 2), { len, cross, field } = lanes;
  const t = keptFor(tonedKept, grid, `${vert}|${tone.contrast}|${tone.light}`, (): TonedLanes => ({ band: bandLight(lanes, tone, vert), sorts: 0 }), 2);
  // by light, a tone sorted a second time (a drag of anything but Contrast and Light) keeps its keys from then on; a
  // tilt lays the light out by lane and reads the keys off that
  const by = s.by === "hue" || s.by === "sat" ? s.by : null;
  const K = by ? keptFor(keysKept, grid, `${vert}|${by}`, () => colourKeys(grid, cols, rows, vert, by), 2) : !s.angle && t.sorts++ ? (t.lightKeys ??= lightKeys(field, tone)) : null;
  return sortMoves(field, K, t.band, len, cross, s, tone, () => (t.median ??= medianLight(field, tone)), every);
}

/** Contrast, Light and Invert on a byte, as a table: what the sorted pixels' colours go through. */
export function toneBytes(tone: Pick<Tone, "contrast" | "light" | "invert">): Uint8Array {
  return Uint8Array.from({ length: 256 }, (_, v) => {
    const c = clamp01((v / 255 - 0.5) * tone.contrast + 0.5 + tone.light) * 255;
    return Math.round(tone.invert ? 255 - c : c);
  });
}

/** The two inks by which side of the split a pixel's light is: over it, under it. */
export function inksBySide(inks: { ink: Rgb; paper: Rgb }, invert: boolean): { over: Rgb; under: Rgb } {
  const lum = (c: Rgb) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2], lightInk = lum(inks.ink) > lum(inks.paper);
  return lightInk !== invert ? { over: inks.ink, under: inks.paper } : { over: inks.paper, under: inks.ink };
}

// A moved pixel's colour: the pixel its move names, read from the grid on the GPU and put through the tone's table, or
// one of the two inks by its mark. `at` is where the pixel lies in lane order, `row` its row in u_moves.
const MOVE = `
uniform sampler2D u_grid;   // the grid, the right way up
uniform sampler2D u_moves;  // the place along its lane each pixel came from, its low byte then its high
uniform sampler2D u_shear;  // a lane's step across the lanes at each place along it
uniform sampler2D u_tone;   // Contrast, Light and Invert on a byte
uniform bool u_onSide;
uniform bool u_inks;
uniform vec3 u_over;
uniform vec3 u_under;
int shear(int place) { return int(texelFetch(u_shear, ivec2(place, 0), 0).r); }
float toned(float v) { return texelFetch(u_tone, ivec2(int(v * 255.0 + 0.5), 0), 0).r; }
vec3 moved(ivec2 at, int row) {
  vec2 m = texelFetch(u_moves, ivec2(at.x, row), 0).rg;
  int word = int(m.r * 255.0 + 0.5) + int(m.g * 255.0 + 0.5) * 256, from = word & 4095;
  if (u_inks) return (word >= 32768 ? u_over : u_under) / 255.0;
  int c = at.y - shear(at.x) + shear(from);
  vec3 rgb = texelFetch(u_grid, u_onSide ? ivec2(c, from) : ivec2(from, c), 0).rgb;
  return vec3(toned(rgb.r), toned(rgb.g), toned(rgb.b));
}`;

// The sorted picture in lane order, a pixel of the grid each
const MOVED = `${MOVE}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  o_col = vec4(moved(p, p.y), 1.0);
}`;

// A draft from the lanes it sorted: each of its pixels stands for a few pixels of the grid, across the lanes and along
// them. It shows the one lane of them that was sorted, two of its pixels averaged.
const DRAFT = `${MOVE}
uniform ivec2 u_lanes;  // the grid in lane order: a lane's length, the lanes across
uniform ivec2 u_rows;   // u_moves' first lane, and every which lane it holds
vec3 lane(int place, int across) {
  int e = u_rows.y, c = across + (shear(place) - across + 8192 * e) % e; // the row of these whose lane's number divides by e (a remainder of a number below 0 is undefined here)
  if (c >= u_lanes.y) c -= e;
  return moved(ivec2(place, c), (c - shear(place) - u_rows.x) / e);
}
void main() {
  vec2 at = floor(u_onSide ? gl_FragCoord.yx : gl_FragCoord.xy), size = u_onSide ? u_size.yx : u_size;
  float along = float(u_lanes.x) / size.x;
  int across = int(at.y * float(u_lanes.y) / size.y);
  o_col = vec4((lane(min(u_lanes.x - 1, int((at.x + 0.25) * along)), across) + lane(min(u_lanes.x - 1, int((at.x + 0.75) * along)), across)) * 0.5, 1.0);
}`;

// The sorted grid at the drawn size: enlarged past 4000 px smoothly, or with hard edges in inks; a grid on its side is
// read with its two sides swapped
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

const sorted: Kept<Moves> = new WeakMap();

const glitchEffect: Effect = {
  shaders: [MOVED, DRAFT, SHOW],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values, colours } = input, tone = steadyTone(input.tone); // a redraw a hair apart keeps the tone's work
    const k = Math.min(1, MOST_SIDE / Math.max(W, H)), cols = Math.max(8, Math.round(W * k)), rows = Math.max(8, Math.round(H * k));
    const grid = readGrid(gpu, input.source, cols, rows), { width, height } = input.size;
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
    // drawn at half the grid's size or less (a draft), only the lanes that will show are sorted
    const side = onSide(s.dir), every = Math.max(1, Math.floor(side ? cols / width : rows / height));
    const m = keptFor(sorted, grid, JSON.stringify([s, tone.contrast, tone.light, every]), () => sortedMoves(grid, cols, rows, s, tone, every), 2);
    // a typed array's bytes run low byte first on every device a browser runs on
    const moves = gpu.upload(m.len, every > 1 ? m.rows : m.cross, "rg8", new Uint8Array(m.moves.buffer)), shear = gpu.upload(m.len, 1, "r32f", m.shear);
    const table = gpu.upload(256, 1, "r8", toneBytes(tone)), picture = s.inks ? null : gridSurface(gpu, input.source, cols, rows);
    const { over, under } = inksBySide(colours, tone.invert);
    const move = { u_grid: picture ?? moves, u_moves: moves, u_shear: shear, u_tone: table, u_onSide: side, u_inks: s.inks, u_over: [...over], u_under: [...under] };
    const drawn = every > 1 ? gpu.target(width, height) : gpu.target(m.len, m.cross);
    if (every > 1) gpu.draw(DRAFT, drawn, { ...move, u_lanes: [m.len, m.cross], u_rows: [m.first, every] });
    else gpu.draw(MOVED, drawn, move);
    gpu.release(moves, shear, table);
    gpu.release(picture);
    if (every > 1 || (!side && cols === width && rows === height)) return drawn;
    const out = gpu.target(width, height);
    gpu.draw(SHOW, out, { u_sorted: drawn, u_hard: s.inks && width > cols, u_onSide: side });
    gpu.release(drawn);
    return out;
  },
};

export default glitchEffect;
