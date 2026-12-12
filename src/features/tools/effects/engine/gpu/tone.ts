import type { Rgb } from "../colour";
import { WHOLE } from "../framing";
import type { Gpu, Surface } from "./gpu";
import { blur3, sample } from "./passes";

// The tone pass every layer gets after its effect, in his order: Chroma's lens split, Glow, Vignette, then Grain.
// Contrast, Light and Invert are not here: each effect applies them itself, the way it reads the picture.

/** Tints for n copies along the spectrum: bumps for red, green and blue, as whole bytes adding up to exactly 255 a channel, so white stays white. */
export function lensTints(n: number): { t: number[]; tint: number[][] } {
  const t = Array.from({ length: n }, (_, i) => i / (n - 1) - 0.5), centres = [-0.3, 0, 0.3], tint = t.map(() => [0, 0, 0]);
  for (let c = 0; c < 3; c++) {
    const raw = t.map((v) => Math.exp(-(((v - centres[c]) / 0.17) ** 2))), sum = raw.reduce((p, v) => p + v, 0);
    const exact = raw.map((v) => (v / sum) * 255), whole = exact.map(Math.floor);
    let left = 255 - whole.reduce((p, v) => p + v, 0);
    const order = exact.map((v, i) => [v - whole[i], i]).sort((p, q) => q[0] - p[0]); // the largest remainders take the last bytes
    for (const [, i] of order) {
      if (left <= 0) break;
      whole[i]++;
      left--;
    }
    whole.forEach((v, i) => (tint[i][c] = v));
  }
  return { t, tint };
}

const LENS = `
uniform sampler2D u_src;
uniform int u_n;
uniform float u_scale[24];
uniform vec3 u_tint[24];
void main() {
  vec2 uv = gl_FragCoord.xy / u_size;
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 24; i++) {
    if (i >= u_n) break;
    vec2 q = 0.5 + (uv - 0.5) / u_scale[i];
    // a shrunk copy leaves its margin as the frame was
    bool inside = all(greaterThanEqual(q, vec2(0.0))) && all(lessThanEqual(q, vec2(1.0)));
    acc += texture(u_src, inside ? q : uv).rgb * u_tint[i];
  }
  o_col = vec4(acc, 1.0);
}`;

/**
 * Chroma: the picture split along the spectrum as a lens does, copies scaled about the middle: red smallest, blue widest.
 * Our strength: at Chroma 1 red and blue sit 0.025 H apart at the frame's edge, the whole spectrum between.
 */
function lensSplit(gpu: Gpu, src: Surface, amount: number): Surface {
  const span = amount * 0.05, edge = span * 0.5 * src.height, n = Math.max(8, Math.min(24, Math.ceil(edge / 2.2) + 1)); // a copy every ~2 px at the frame's edge
  const { t, tint } = lensTints(n);
  const out = gpu.target(src.width, src.height, "rgba8");
  gpu.draw(LENS, out, { u_src: src, u_n: n, u_scale: pad(t.map((v) => 1 + span * v), 24, 1), u_tint: pad(tint.flatMap((c) => c.map((v) => v / 255)), 72, 0) });
  return out;
}

const pad = (values: number[], length: number, fill: number) => Float32Array.from({ length }, (_, i) => values[i] ?? fill);

/** Light's dispersion (his DISP): each channel's halo at its own width and gain, violet close in, a warm ring far out. */
export const DISPERSION = {
  widths: (dp: number) => [1 + 0.3 * dp, 1 + 0.1 * dp, 1 - 0.2 * dp],
  wideGain: (dp: number) => [Math.max(0.1, 1 - 1.3 * dp), Math.max(0.1, 1 - 0.65 * dp), 1 + 2 * dp],
  ringWeight: (dp: number) => [0.95 * dp, 0.38 * dp, 0],
};
/** Glow's fixed, gentle dispersion. */
export const GLOW_DISPERSION = 0.35;

const GLOW_PRE = `
uniform sampler2D u_src;
uniform sampler2D u_mean;
uniform float u_keep; // what the pass is kept at: a quarter in bytes, where the dark frame's 2.4× gain would clip at 1
void main() {
  // the frame's mean light: 0 a dark frame, 1 a light one, blended between, so no cliff
  float mean = dot(texelFetch(u_mean, ivec2(0), 0).rgb, LUMA);
  float lt = smooth01(0.18, 0.26, mean);
  vec3 c = texelFetch(u_src, ivec2(gl_FragCoord.xy), 0).rgb;
  float y = dot(c, LUMA);
  o_col = vec4(c * (smooth01(0.02, 0.3, y) * 2.4 * (1.0 - lt) + smooth01(0.5, 1.0, y) * 0.8 * lt) * u_keep, 1.0);
}`;

const GLOW_SUM = `
uniform sampler2D u_b1;
uniform sampler2D u_b2;
uniform sampler2D u_b3;
uniform sampler2D u_b4;
uniform vec3 u_g3;
uniform vec3 u_w4;
uniform float u_keep;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 g = (texelFetch(u_b1, p, 0).rgb * 0.45 + texelFetch(u_b2, p, 0).rgb * 0.35 + texelFetch(u_b3, p, 0).rgb * 0.3 * u_g3 + texelFetch(u_b4, p, 0).rgb * 0.3 * u_w4) / u_keep;
  uint i = uint(p.y) * uint(u_size.x) + uint(p.x);
  float dn = float(i * 2654435761u) / 4294967296.0 - 0.5; // a little dither: no bands in the haze
  o_col = vec4(g + dn / 255.0, 1.0);
}`;

/**
 * A bloom's halo, at most 240 rows tall, to be screened over the picture: his `bloom`, and with a dispersion his
 * `bloomSplit` (Glow's, GLOW_DISPERSION). Effects that glow (CRT) take it with none. Linear filtering reads it.
 */
export function bloomHalo(gpu: Gpu, src: Surface, dispersion: number): Surface {
  const h = Math.max(8, Math.min(src.height, 240)), w = Math.max(8, Math.round((h * src.width) / src.height));
  gpu.mipmaps(src);
  const small = sample(gpu, { surface: src, rect: WHOLE, key: "" }, w, h);
  const fmt = gpu.float === "rgba8" ? "rgba8" : "rgba16f";
  // the frame's mean colour, averaged down through 16 x 16 cells to one pixel. Not the last mip level: on a size that
  // isn't a power of two each level drops an odd last row or column, so at 429 x 240 the last level held only about the
  // top left 256 x 128 pixels, and a frame lighter there than over all (night vision in its scope) got a light one's glow.
  const cells = sample(gpu, { surface: small, rect: WHOLE, key: "" }, 16, 16), mean = sample(gpu, { surface: cells, rect: WHOLE, key: "" }, 1, 1);
  const pre = gpu.target(w, h, fmt);
  const keep = fmt === "rgba8" ? 0.25 : 1;
  gpu.draw(GLOW_PRE, pre, { u_src: small, u_mean: mean, u_keep: keep });
  gpu.release(small, cells, mean);
  const m = DISPERSION.widths(dispersion), radii = (k: number): [number, number, number, number] => [0, 1, 2, 2].map((c) => Math.max(1, Math.round(h * k * m[c]))) as [number, number, number, number];
  const b1 = blur3(gpu, pre, Math.max(1, Math.round(h * 0.01))), b2 = blur3(gpu, pre, radii(0.035)), b3 = blur3(gpu, pre, radii(0.1));
  const b4 = dispersion > 0 ? blur3(gpu, b3, radii(0.12)) : null; // the warm ring far out, which a bloom with no dispersion lacks
  const halo = gpu.target(w, h, fmt);
  gpu.draw(GLOW_SUM, halo, { u_b1: b1, u_b2: b2, u_b3: b3, u_b4: b4 ?? b3, u_g3: DISPERSION.wideGain(dispersion), u_w4: DISPERSION.ringWeight(dispersion), u_keep: keep });
  gpu.release(pre, b1, b2, b3, b4);
  return halo;
}

const FINISH = `
uniform sampler2D u_src;
uniform sampler2D u_glow;
uniform float u_glowAmt;
uniform float u_vignette;
uniform vec3 u_deep;
uniform float u_grain;
uniform int u_seed;
uniform vec2 u_g1;
uniform vec2 u_g2;
// a layer of grain: one value a cell of a lattice cells across the frame, read smooth between cells
float grain(vec2 cells, int k, float spread) {
  vec2 q = clamp(gl_FragCoord.xy * cells / u_size - 0.5, vec2(0.0), cells - 1.0);
  vec2 fl = floor(q), f = q - fl;
  ivec2 a = ivec2(fl), b = min(a + 1, ivec2(cells) - 1);
  float v00 = ghash(a.x, a.y, k), v10 = ghash(b.x, a.y, k), v01 = ghash(a.x, b.y, k), v11 = ghash(b.x, b.y, k);
  return 0.5 + (mix(mix(v00, v10, f.x), mix(v01, v11, f.x), f.y) - 0.5) * spread;
}
void main() {
  vec3 c = texelFetch(u_src, ivec2(gl_FragCoord.xy), 0).rgb;
  if (u_glowAmt > 0.0) {
    vec3 g = texture(u_glow, gl_FragCoord.xy / u_size).rgb;
    c = mix(c, 1.0 - (1.0 - c) * (1.0 - clamp(g, 0.0, 1.0)), min(1.0, u_glowAmt));
  }
  if (u_vignette > 0.0) {
    vec2 d = gl_FragCoord.xy / u_size * 2.0 - 1.0;
    float f = u_vignette * smooth01(0.3, 1.08, sqrt(dot(d, d) / 2.0));
    c *= 1.0 - f * (1.0 - u_deep);
  }
  if (u_grain > 0.0) {
    float n1 = grain(u_g1, u_seed, 120.0 / 255.0), n2 = grain(u_g2, u_seed + 1, 70.0 / 255.0);
    vec3 s1 = vec3(softLight(c.r, n1), softLight(c.g, n1), softLight(c.b, n1));
    c = mix(c, s1, min(1.0, u_grain * 1.2));
    vec3 s2 = vec3(softLight(c.r, n2), softLight(c.g, n2), softLight(c.b, n2));
    c = mix(c, s2, min(1.0, u_grain * 0.9));
  }
  o_col = vec4(c, 1.0);
}`;

export type PostTone = { readonly glow: number; readonly chroma: number; readonly vignette: number; readonly grain: number };

/**
 * The tone pass over a layer's drawing: a new surface, the input given back. Grain's size follows the output (a
 * cell about 1/1100 of the height), so a 4K export's grain reads like the stage's.
 */
export function post(gpu: Gpu, drawn: Surface, tone: PostTone, paper: Rgb, seed: number, grain: boolean): Surface {
  const grainAmt = grain ? tone.grain : 0;
  if (!(tone.chroma > 0 || tone.glow > 0 || tone.vignette > 0 || grainAmt > 0)) return drawn;
  let src = drawn;
  if (tone.chroma > 0) {
    src = lensSplit(gpu, drawn, tone.chroma);
    gpu.release(drawn);
  }
  const halo = tone.glow > 0 ? bloomHalo(gpu, src, GLOW_DISPERSION) : null;
  const W = src.width, H = src.height, g = Math.max(1, H / 1100);
  const out = gpu.target(W, H, "rgba8");
  gpu.draw(FINISH, out, {
    u_src: src,
    u_glow: halo ?? src,
    u_glowAmt: halo ? tone.glow : 0,
    u_vignette: Math.max(0, tone.vignette),
    u_deep: paper.map((v) => 0.22 + 0.42 * (v / 255) ** 2),
    u_grain: grainAmt,
    u_seed: (seed ^ 0x9e3779b9) | 0,
    u_g1: [Math.max(1, Math.floor(W / g)), Math.max(1, Math.floor(H / g))],
    u_g2: [Math.max(1, Math.ceil((24 * W) / H)), 24],
  });
  gpu.release(src, halo);
  return out;
}

export const SHADERS = [LENS, GLOW_PRE, GLOW_SUM, FINISH];
