import { type Rgb, lightMarks } from "../colour";
import type { EffectInput, Size } from "../effect";
import type { Gpu, Surface } from "../gpu/gpu";
import { bilinear, clamp01, coverage } from "../grid";
import { fieldOf, readGrid } from "./read";

// Ribbons: filled bands whose width follows the ink they stand for, the engraver's line screen. Shared by the effects
// that draw them (Lines, Crosshatch, One line, Linocut…), ported from his `lines` and `drawRibbons`, so no effect
// keeps its own copy. Geometry is laid out in the full render's pixels; drawing scales it to the size drawn.

export type Point = readonly [number, number];
/** A ribbon: its top edge, left to right, and its bottom edge, matching point for point where it can. Filled as top forward, bottom back. */
export type Ribbon = readonly [top: readonly Point[], bottom: readonly Point[]];

/** Lines' own styles. Its Angles kind is ticket 09's, drawn to proportions of our own (the spec). */
export type LineStyle = "straight" | "wave" | "hatch";
export type LinesLook = {
  readonly style: LineStyle;
  /** Lines across the frame's height. */
  readonly detail: number;
  /** Degrees. */
  readonly angle: number;
};

/**
 * The line screen for a layer: ribbons over the full render's frame, swelling with the ink the picture needs there
 * (Contrast, Light and Invert applied, the marks light or dark by the colours). Wave bends the lines; Hatch crosses a
 * second set in the shadows.
 */
export function lines(gpu: Gpu, input: Pick<EffectInput, "source" | "full" | "tone" | "colours">, look: LinesLook): Ribbon[] {
  const { width: W, height: H } = input.full;
  const n = Math.max(6, Math.round(look.detail)), sp = H / n, cols = Math.max(8, Math.round(W / (sp / 2))), rows = Math.max(8, Math.round(H / (sp / 2)));
  const field = fieldOf(readGrid(gpu, input.source, cols, rows), cols, rows);
  const c = coverage(field, input.tone.contrast, input.tone.light, lightMarks(input.colours, input.tone.invert));
  const at = (x: number, y: number) => bilinear(c, cols, rows, (x / W) * cols, (y / H) * rows);
  const sets: [number, (v: number) => number][] = look.style === "hatch" ? [[look.angle, (v) => clamp01(v / 0.62)], [look.angle + 90, (v) => clamp01((v - 0.5) / 0.5)]] : [[look.angle, (v) => v]];
  const paths: Ribbon[] = [];
  for (const [deg, f] of sets) {
    const a = (deg * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a), R = Math.hypot(W, H) / 2, cx = W / 2, cy = H / 2;
    const step = Math.max(sp / 2, H / 900); // about two points a line width: enough for a smooth swell
    for (let v = -R; v <= R; v += sp) {
      let top: Point[] = [], bot: Point[] = [];
      for (let u = -R; u <= R + step; u += step) {
        const wv = look.style === "wave" ? Math.sin(u / (sp * 2.2)) * sp * 0.45 : 0;
        const x = cx + u * ca - (v + wv) * sa, y = cy + u * sa + (v + wv) * ca;
        if (x < -sp || y < -sp || x > W + sp || y > H + sp) {
          if (top.length) paths.push([top, bot]);
          top = [];
          bot = [];
          continue;
        }
        const h = f(at(x, y)) * sp * 0.5 * 0.96;
        top.push([x + h * sa, y - h * ca]);
        bot.push([x - h * sa, y + h * ca]);
      }
      if (top.length) paths.push([top, bot]);
    }
  }
  return paths;
}

/** A ribbon whose edges match point for point as a band for Gpu.coverage's strips (top, bottom, top, bottom…), scaled from the full render to the size drawn. */
function band([top, bot]: Ribbon, kx: number, ky: number): Float32Array {
  const out = new Float32Array(top.length * 4);
  for (let i = 0, at = 0; i < top.length; i++) {
    out[at++] = top[i][0] * kx;
    out[at++] = top[i][1] * ky;
    out[at++] = bot[i][0] * kx;
    out[at++] = bot[i][1] * ky;
  }
  return out;
}

/** A ribbon as one closed polygon, scaled from the full render to the size drawn. */
function outline([top, bot]: Ribbon, kx: number, ky: number): Float32Array {
  const out = new Float32Array((top.length + bot.length) * 2);
  let at = 0;
  for (const [x, y] of top) {
    out[at++] = x * kx;
    out[at++] = y * ky;
  }
  for (let i = bot.length - 1; i >= 0; i--) {
    out[at++] = bot[i][0] * kx;
    out[at++] = bot[i][1] * ky;
  }
  return out;
}

const OVER = `
uniform sampler2D u_cov;
uniform sampler2D u_under;
uniform bool u_flat;
uniform vec3 u_back;
uniform vec3 u_fill;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 under = u_flat ? u_back : texelFetch(u_under, p, 0).rgb;
  o_col = vec4(mix(under, u_fill, texelFetch(u_cov, p, 0).r), 1.0);
}`;

/**
 * Ribbons filled in one colour, antialiased, over a plain ground or over a surface of `size` (which stays the
 * caller's): a new surface of `size`. Ribbons fill 300 to a path, as his did, so crossing sets stay solid.
 */
export function drawRibbons(gpu: Gpu, under: Rgb | Surface, ribbons: readonly Ribbon[], fill: Rgb, size: Size, full: Size): Surface {
  const kx = size.width / full.width, ky = size.height / full.height;
  const strips = ribbons.every(([top, bot]) => top.length === bot.length); // as bands when every ribbon's edges match: the same fill, drawn faster
  const cov = gpu.coverage(size.width, size.height, ribbons.map((r) => (strips ? band(r, kx, ky) : outline(r, kx, ky))), 300, strips);
  const out = gpu.target(size.width, size.height);
  const flat = Array.isArray(under);
  gpu.draw(OVER, out, { u_cov: cov, u_under: flat ? cov : (under as Surface), u_flat: flat, u_back: flat ? (under as Rgb).map((v) => v / 255) : [0, 0, 0], u_fill: fill.map((v) => v / 255) });
  gpu.release(cov);
  return out;
}

export const SHADERS = [OVER];
