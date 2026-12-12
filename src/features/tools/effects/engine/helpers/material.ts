import type { Rgb } from "../colour";
import { blur, clamp01, smooth } from "../grid";
import { coons, edgeRing, ringBlur, ringSides } from "./ground";
import { type Quantised, quantise } from "./quantise";

// The picture's own colours for the Material effects that dye threads, yarns, beads, bricks and tiles, and the plain
// ground those colours are judged against. His Nov 29 fixes (effects.js at dd71277) wrote one copy into each effect
// (`stitchPrep`, `knitPrep`, `perlerPrep`, `mosaicPrep`…; `stitchQuant`, `knitQuant`, `embroideryQuant`;
// `perlerLift`, `mosaicGround`), the same code with a different number or two: they are one function each here.

/** How the picture's own colours are levelled: how far toward the full range, and the largest local-contrast step. */
export type Levels = { readonly pull: number; readonly step: number };

/** Threads, yarns and beads: levelled most of the way, a firmer local contrast. */
export const THREADS: Levels = { pull: 0.6, step: 0.08 };

/**
 * The picture's own colours, levelled (his `*Prep`): sRGB 0..255, three a cell, from a grid's RGBA bytes. Each channel
 * is pulled `pull` of the way toward the stretch that takes the light's 1st percentile to black and its 99th to white
 * (never more than a 0.3 span, so a flat picture isn't stretched into noise), a mild local contrast is added whose
 * step is clamped to `step` (a bright rim by a plain ground leaves no halo to cut the subject's outline), then
 * Contrast, Light and Invert. The same amounts go on all three channels, so hues hold and a pale subject never greys.
 */
export function ownColours(rgba: ArrayLike<number>, cols: number, rows: number, tone: { readonly contrast: number; readonly light: number; readonly invert: boolean }, levels: Levels = THREADS): Float32Array {
  const n = cols * rows, L = new Float32Array(n), hist = new Uint32Array(256), out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const l = (0.2126 * rgba[i * 4] + 0.7152 * rgba[i * 4 + 1] + 0.0722 * rgba[i * 4 + 2]) / 255;
    L[i] = l;
    hist[Math.min(255, (l * 255) | 0)]++;
  }
  let lo = 0, hi = 255;
  for (let c = 0; lo < 255 && (c += hist[lo]) < n * 0.01; ) lo++;
  for (let c = 0; hi > 0 && (c += hist[hi]) < n * 0.01; ) hi--;
  const span = Math.max(0.3, (hi - lo) / 255), from = Math.min(lo / 255, 1 - span), r = Math.max(1, Math.round(Math.min(cols, rows) * 0.04));
  const B = blur(blur(L, cols, rows, r), cols, rows, r), { pull, step } = levels, { contrast, light, invert } = tone;
  for (let i = 0; i < n; i++) {
    const d = Math.max(-step, Math.min(step, L[i] - B[i])) * 0.5;
    for (let j = 0; j < 3; j++) {
      const v0 = rgba[i * 4 + j] / 255, v = clamp01((v0 + ((v0 - from) / span - v0) * pull + d - 0.5) * contrast + 0.5 + light);
      out[i * 3 + j] = (invert ? 1 - v : v) * 255;
    }
  }
  return out;
}

/**
 * A plain ground modelled from the colours' edge ring (his `groundLift`, a channel at a time): each channel's ring
 * averaged along the frame's four sides and joined across it as a Coons patch, so a studio sweep or a vignette is
 * ground too. `ground` holds the model's three channels, 0..1; `off`, each cell's distance from it; `busy`, how far
 * the ring's cells stray from their own blur, on average (a plain backdrop is under 0.035).
 */
export type ColourGround = { readonly ground: readonly [Float32Array, Float32Array, Float32Array]; readonly off: Float32Array; readonly busy: number };

export function colourGround(P: ArrayLike<number>, cols: number, rows: number): ColourGround {
  const n = cols * rows, { ring, r } = edgeRing(cols, rows), off = new Float32Array(n), ground: Float32Array[] = [];
  let busy = 0, count = 0;
  for (let c = 0; c < 3; c++) {
    const g = new Float32Array(n);
    for (let i = 0; i < n; i++) g[i] = P[i * 3 + c] / 255;
    const B = ringBlur(g, cols, rows, ring, r), sides = ringSides(B, cols, rows, ring), M = new Float32Array(n);
    for (let y = 0; y < rows; y++) {
      const v = y / Math.max(1, rows - 1), edge = y < ring || y >= rows - ring;
      for (let x = 0; x < cols; x++) {
        const i = y * cols + x;
        M[i] = coons(sides, x, y, x / Math.max(1, cols - 1), v);
        off[i] += (g[i] - M[i]) ** 2;
        if (edge || x < ring || x >= cols - ring) {
          busy += Math.abs(g[i] - B[i]);
          count++;
        }
      }
    }
    ground.push(M);
  }
  for (let i = 0; i < n; i++) off[i] = Math.sqrt(off[i]);
  return { ground: ground as [Float32Array, Float32Array, Float32Array], off, busy: busy / count };
}

/** How far a cell's light lies from the ground's, in bytes: what the subject is pushed by, lightness only. */
const lightOff = (P: ArrayLike<number>, G: ColourGround["ground"], i: number) =>
  0.2126 * (P[i * 3] - G[0][i] * 255) + 0.7152 * (P[i * 3 + 1] - G[1][i] * 255) + 0.0722 * (P[i * 3 + 2] - G[2][i] * 255);

/**
 * k colours for the cells with the subject kept apart from a plain ground (his `stitchQuant`, `knitQuant` and
 * `embroideryQuant`): on a plain ground the cells far from it (grown by a cell, so a rim that mirrors the ground joins
 * them) are pushed a little further from the ground's light and quantised on their own, so a chrome heart's lobes take
 * its own whites, not the pale backdrop's. A busy edge, or a subject of under 2% or over 70% of the frame: one palette
 * for all. `fixed` colours (a cloth left bare) stay the first entries, for the ground's cells only.
 */
export function quantiseApart(P: ArrayLike<number>, cols: number, rows: number, k: number, fixed: readonly Rgb[] = []): Quantised {
  const n = cols * rows, { ground, off, busy } = colourGround(P, cols, rows);
  if (busy >= 0.035) return quantise(P, k, fixed);
  const subject = new Uint8Array(n);
  let ns = 0;
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      const i = y * cols + x, far = (j: number) => off[j] > 0.09;
      if (far(i) || (x > 0 && far(i - 1)) || (x < cols - 1 && far(i + 1)) || (y > 0 && far(i - cols)) || (y < rows - 1 && far(i + cols))) {
        subject[i] = 1;
        ns++;
      }
    }
  if (ns < n * 0.02 || ns > n * 0.7) return quantise(P, k, fixed);
  const kg = Math.max(2 + fixed.length, Math.round(k * 0.4)), ks = Math.max(2, k - kg), pg = new Float32Array((n - ns) * 3), ps = new Float32Array(ns * 3);
  for (let i = 0, a = 0, b = 0; i < n; i++) {
    if (subject[i]) {
      const dl = 0.35 * lightOff(P, ground, i);
      for (let c = 0; c < 3; c++) ps[b * 3 + c] = Math.max(0, Math.min(255, P[i * 3 + c] + dl));
      b++;
    } else {
      for (let c = 0; c < 3; c++) pg[a * 3 + c] = P[i * 3 + c];
      a++;
    }
  }
  const Qg = quantise(pg, kg, fixed), Qs = quantise(ps, ks), lab = new Uint8Array(n), first = Qg.cols.length;
  for (let i = 0, a = 0, b = 0; i < n; i++) lab[i] = subject[i] ? first + Qs.lab[b++] : Qg.lab[a++];
  return { lab, cols: [...Qg.cols, ...Qs.cols] };
}

/**
 * On a plain ground, the subject's colours pushed a little further from the ground's light, in place (his
 * `perlerLift`): a cell more than 0.06 from the ground moves 0.35 of its light's distance from it, on all three
 * channels alike, so a white horse in fog or a chrome heart separates from its backdrop. A busy edge changes nothing.
 */
export function liftOffGround(P: Float32Array, cols: number, rows: number): Float32Array {
  const { ground, off, busy } = colourGround(P, cols, rows);
  if (busy >= 0.035) return P;
  for (let i = 0; i < cols * rows; i++) {
    if (off[i] <= 0.06) continue;
    const dl = 0.35 * lightOff(P, ground, i);
    for (let c = 0; c < 3; c++) P[i * 3 + c] = Math.max(0, Math.min(255, P[i * 3 + c] + dl));
  }
  return P;
}

/**
 * The same push, eased in (his `mosaicGround`, for tiles): as much as the edge is plain (from a busy 0.05 to a plain
 * 0.025), as much as a cell departs from the ground (0.05 to 0.14), and at most a nudge, 16 levels darker or 22
 * lighter, so a grey horse in white fog only goes a shade deeper. In place.
 */
export function nudgeOffGround(P: Float32Array, cols: number, rows: number): Float32Array {
  const { ground, off, busy } = colourGround(P, cols, rows), k = clamp01((0.05 - busy) / 0.025);
  if (!(k > 0)) return P;
  for (let i = 0; i < cols * rows; i++) {
    const w = k * smooth(0.05, 0.14, off[i]) * 0.6;
    if (!(w > 0)) continue;
    const dl = Math.max(-16, Math.min(22, lightOff(P, ground, i) * w));
    for (let c = 0; c < 3; c++) P[i * 3 + c] = Math.max(0, Math.min(255, P[i * 3 + c] + dl));
  }
  return P;
}
