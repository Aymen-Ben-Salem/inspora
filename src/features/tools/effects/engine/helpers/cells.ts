import type { Rgb } from "../colour";
import type { Size } from "../effect";
import type { Gpu, Surface } from "../gpu/gpu";
import { BLUE_SIDE, blueNoise } from "./blue-noise";

// Cells: a grid of tone indices drawn as big pixels, edge to edge or as squares and dots with a gap. Shared by the
// effects that work on cells (Dither, Pixel, Receipt…), ported from his `ditherTones` and `drawCells`, so no effect
// keeps its own copy.

/** Bayer's 8 × 8 ordered-dither thresholds, (v + 0.5) / 64. */
export const BAYER: Float32Array = (() => {
  let b = [[0]];
  for (let n = 1; n < 8; n *= 2) b = [...b.map((r) => [...r.map((v) => 4 * v), ...r.map((v) => 4 * v + 2)]), ...b.map((r) => [...r.map((v) => 4 * v + 3), ...r.map((v) => 4 * v + 1)])];
  return Float32Array.from(b.flat(), (v) => (v + 0.5) / 64);
})();

/** Error-diffusion kernels: [dx, dy, weight] for the cells after the one being set. */
export const DIFFUSE: Readonly<Record<string, readonly (readonly [number, number, number])[]>> = Object.fromEntries(
  Object.entries({
    floyd: [16, [1, 0, 7], [-1, 1, 3], [0, 1, 5], [1, 1, 1]],
    // Atkinson spreads only 6/8 of the error, which keeps highlights clean
    atkinson: [8, [1, 0, 1], [2, 0, 1], [-1, 1, 1], [0, 1, 1], [1, 1, 1], [0, 2, 1]],
    jarvis: [48, [1, 0, 7], [2, 0, 5], [-2, 1, 3], [-1, 1, 5], [0, 1, 7], [1, 1, 5], [2, 1, 3], [-2, 2, 1], [-1, 2, 3], [0, 2, 5], [1, 2, 3], [2, 2, 1]],
    stucki: [42, [1, 0, 8], [2, 0, 4], [-2, 1, 2], [-1, 1, 4], [0, 1, 8], [1, 1, 4], [2, 1, 2], [-2, 2, 1], [-1, 2, 2], [0, 2, 4], [1, 2, 2], [2, 2, 1]],
    // Sierra Lite: soft, little worming
    sierra: [4, [1, 0, 2], [-1, 1, 1], [0, 1, 1]],
    burkes: [32, [1, 0, 8], [2, 0, 4], [-2, 1, 2], [-1, 1, 4], [0, 1, 8], [1, 1, 4], [2, 1, 2]],
  } as Record<string, [number, ...[number, number, number][]]>).map(([k, [d, ...r]]) => [k, r.map(([x, y, w]) => [x, y, w / d] as const)]),
);

/** Whether a method sets each cell on its own against a threshold (ordered), rather than diffusing error. */
export const isOrdered = (method: string) => method === "bayer" || method === "noise" || method === "blue";

/**
 * An ordered method's threshold for a cell, in [0, 1): Bayer's grid, blue noise (an even scatter with no grid or
 * grain, helpers/blue-noise.ts), or interleaved gradient noise (no grid, a fine even grain).
 */
export function threshold(method: string): (x: number, y: number) => number {
  if (method === "bayer") return (x, y) => BAYER[(y & 7) * 8 + (x & 7)];
  if (method === "blue") {
    const map = blueNoise(), m = BLUE_SIDE - 1;
    return (x, y) => map[(y & m) * BLUE_SIDE + (x & m)];
  }
  return (x, y) => (52.9829189 * ((0.06711056 * x + 0.00583715 * y) % 1)) % 1;
}

/**
 * A tone index per cell, from 0 (paper) to levels − 1 (full ink), for coverage 0..1 a cell: ordered against a
 * threshold, or with the error diffused (floyd, atkinson, jarvis, stucki, sierra, burkes). His `ditherTones`.
 */
export function dither(cov: ArrayLike<number>, method: string, cols: number, rows: number, levels: number): Uint8Array {
  const q = new Uint8Array(cols * rows), top = levels - 1;
  if (isOrdered(method)) {
    const th = threshold(method);
    for (let y = 0, k = 0; y < rows; y++) for (let x = 0; x < cols; x++, k++) q[k] = Math.max(0, Math.min(top, Math.floor(cov[k] * top + th(x, y))));
    return q;
  }
  const e = Float32Array.from(cov), K = DIFFUSE[method] ?? DIFFUSE.floyd, m = K.length;
  // the kernel in flat arrays: a cell's few neighbours are visited for every cell, and unpacking [dx, dy, w] each time
  // cost more than the diffusion (twice as slow on a thermal roll's 100k dots)
  const kx = new Int32Array(m), ky = new Int32Array(m), at = new Int32Array(m), kw = new Float64Array(m);
  K.forEach(([dx, dy, w], t) => {
    kx[t] = dx;
    ky[t] = dy;
    at[t] = dy * cols + dx;
    kw[t] = w;
  });
  for (let y = 0, k = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++, k++) {
      const v = Math.min(top, Math.max(0, Math.round(e[k] * top))), err = e[k] - v / top;
      q[k] = v;
      for (let t = 0; t < m; t++) {
        const xx = x + kx[t];
        if (xx >= 0 && xx < cols && y + ky[t] < rows) e[k + at[t]] += err * kw[t];
      }
    }
  }
  return q;
}

/**
 * A grid of cells: a tone index per cell, the tones' colours, and the index left as background (−1: none). A
 * `surface`, one grey a cell, lies over everything as an overlay (an e-paper panel's mottle).
 */
export type Cells = {
  readonly cols: number;
  readonly rows: number;
  readonly idx: Uint8Array;
  readonly tones: readonly Rgb[];
  readonly skip: number;
  readonly surface?: Uint8Array;
};

export type CellLook = {
  /** The share of each cell left empty, 0..1: 0 draws the cells edge to edge. */
  readonly gap: number;
  /**
   * Sized: one dot of the last tone in each cell on the background, growing with the tone index, from a small upright
   * capsule to a rounded square the cell's size less the gap (Dither's Sized dots).
   */
  readonly shape: "square" | "round" | "sized";
  /** What shows in the gaps and in the background cells: the paper, or a palette's darkest colour. */
  readonly background: Rgb;
};

const CELLS = `
uniform sampler2D u_idx;
uniform sampler2D u_tones;
uniform int u_skip;
uniform vec3 u_back;
uniform vec2 u_full;
uniform int u_mode;
uniform float u_side;
uniform sampler2D u_surface;
uniform bool u_hasSurface;
vec3 toneAt(ivec2 c) { return texelFetch(u_tones, ivec2(int(texelFetch(u_idx, c, 0).r * 255.0 + 0.5), 0), 0).rgb; }
float overlap(float a0, float a1, float b0, float b1) { return max(0.0, min(a1, b1) - max(a0, b0)); }
// a box of half sides b with corners of radius r: the signed distance from its edge
float roundBox(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
// Overlay of a grey s over b, as the W3C compositing spec defines it
vec3 overlay(vec3 b, float s) { return mix(2.0 * b * s, 1.0 - 2.0 * (1.0 - b) * (1.0 - s), step(0.5, b)); }
vec3 cellsAt(vec2 P, vec2 k, vec2 cell, ivec2 grid, ivec2 here) {
  if (u_mode == 0) return toneAt(here);
  // a square or dot in each cell: the share of this pixel each one covers (the pixel's footprint is k full-size pixels)
  vec3 acc = vec3(0.0);
  float covered = 0.0;
  vec2 half_ = cell * u_side * 0.5;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    ivec2 c = here + ivec2(i, j);
    if (any(lessThan(c, ivec2(0))) || any(greaterThanEqual(c, grid))) continue;
    int t = int(texelFetch(u_idx, c, 0).r * 255.0 + 0.5);
    if (t == u_skip) continue;
    vec2 centre = (vec2(c) + 0.5) * cell;
    float a;
    if (u_mode == 3) {
      // a dot of the last tone (skip is 0, so t > 0), its width growing with the tone and its height with the
      // tone's square root
      float f = float(t) / float(textureSize(u_tones, 0).x - 1), d0 = min(cell.x, cell.y) * u_side;
      vec2 r = vec2(d0 * f * 0.92, d0 * sqrt(f)) * 0.5;
      float w = max(k.x, k.y);
      a = clamp(0.5 - roundBox(P - centre, r, min(r.x, r.y) * (1.0 - 0.35 * f * f)) / w, 0.0, 1.0);
    } else if (u_mode == 1) a = overlap(P.x - k.x / 2.0, P.x + k.x / 2.0, centre.x - half_.x, centre.x + half_.x) * overlap(P.y - k.y / 2.0, P.y + k.y / 2.0, centre.y - half_.y, centre.y + half_.y) / (k.x * k.y);
    else {
      float w = max(k.x, k.y); // a pixel's footprint: the dot's edge is a pixel soft, and inks the disc's own area
      a = clamp(discEdge(min(half_.x, half_.y) / w) - distance(P, centre) / w + 0.5, 0.0, 1.0);
    }
    acc += a * texelFetch(u_tones, ivec2(u_mode == 3 ? textureSize(u_tones, 0).x - 1 : t, 0), 0).rgb;
    covered += a;
  }
  return acc + (1.0 - min(1.0, covered)) * u_back;
}
void main() {
  ivec2 grid = textureSize(u_idx, 0);
  vec2 k = u_full / u_size, P = gl_FragCoord.xy * k, cell = u_full / vec2(grid);
  ivec2 here = clamp(ivec2(floor(P / cell)), ivec2(0), grid - 1);
  vec3 col = cellsAt(P, k, cell, grid, here);
  if (u_hasSurface) col = overlay(col, texelFetch(u_surface, here, 0).r);
  o_col = vec4(col, 1.0);
}`;

const byte = (v: number) => Math.round(Math.max(0, Math.min(255, v)));

/**
 * Cells drawn over the frame at `size`: edge to edge as big pixels (gap 0), else squares, dots or sized dots on the
 * background. Sized dots need a background index (skip 0, your inks); cells without one draw squares.
 */
export function drawCells(gpu: Gpu, cells: Cells, look: CellLook, size: Size, full: Size): Surface {
  const idx = gpu.upload(cells.cols, cells.rows, "r8", cells.idx);
  const tones = gpu.upload(cells.tones.length, 1, "rgba8", Uint8Array.from(cells.tones.flatMap(([r, g, b]) => [byte(r), byte(g), byte(b), 255])));
  const surface = cells.surface ? gpu.upload(cells.cols, cells.rows, "r8", cells.surface) : null;
  const out = gpu.target(size.width, size.height);
  const mode = !(look.gap > 0) ? 0 : look.shape === "round" ? 2 : look.shape === "sized" && cells.skip === 0 ? 3 : 1;
  gpu.draw(CELLS, out, {
    u_idx: idx,
    u_tones: tones,
    u_skip: cells.skip,
    u_back: look.background.map((v) => v / 255),
    u_full: [full.width, full.height],
    u_mode: mode,
    u_side: 1 - look.gap,
    u_surface: surface ?? idx,
    u_hasSurface: surface !== null,
  });
  gpu.release(idx, tones, surface);
  return out;
}

export const SHADERS = [CELLS];
