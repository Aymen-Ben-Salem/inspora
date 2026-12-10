import { type Effect, type EffectInput, num } from "../engine/effect";
import type { Gpu, Surface } from "../engine/gpu/gpu";
import { blur3 } from "../engine/gpu/passes";
import { bilinear, blur } from "../engine/grid";
import { LINEAR } from "../engine/helpers/oklab";
import { type Quantised, quantise } from "../engine/helpers/quantise";
import { readGrid } from "../engine/helpers/read";
import { subjectOf } from "../engine/helpers/subject";
import { ghash } from "../engine/random";

// Stained glass: the picture as a window of coloured glass lit from behind, filling the frame. Small pieces (Pieces
// across the frame's height) are leaded in fine came, and heavy iron bars on a coarse grid of their own cut straight
// across them, each casting a shadow. Each piece takes one colour, the picture's at its middle, a touch more saturated,
// in a shade of its own, a few pale or opal, and mottled like cathedral glass; the subject's outline is leaded as
// heavily as the bars, and a piece it crosses is cut along it, each side its own glass. The light comes from above,
// brightest in a broad glow over the frame's middle; it goes through a soft shoulder, burns to white as film does,
// and blooms over the lead. The picture's colours are levelled first, so a misty photo still has dark and light
// glass; Colours above 1 limit the glass to that many.
//
// Ported from his `drawStained` at its final version (the Nov 29 fix, effects.js at dd71277), with only its Full
// window: the Arch window, its room, its floor and its fixed light are not ported. His light sat at the upper right
// as in the post it came from; ours is our own, from above. Fixed from his: the bloom's blocks cut by the frame's
// right and bottom edges average the pixels they hold, where his divided by a whole block's, dimming the glow there;
// and Colours' few colours are picked from at most 4,096 of the grid's cells, spread over its rows and columns, where
// his searched every cell at every step of a drag.

/** The lead's colour, near-black (his default for the room's colour, which the Full window gives the lead). */
const LEAD = [10, 9, 7].map((v) => LINEAR[v]);

const GLASS = `
uniform sampler2D u_pieces;
uniform sampler2D u_grid;
uniform sampler2D u_mask;
uniform sampler2D u_noise;
uniform vec2 u_full;
uniform vec3 u_v1; // the pieces' grid: pitch, jitter, columns of sites
uniform vec3 u_v2; // the bars' grid
uniform ivec2 u_salt; // the pieces' and the bars' seeds
uniform int u_sd;
uniform vec2 u_maskScale;
uniform float u_conf;
uniform int u_quantised;
uniform vec4 u_light; // Light, exposure, the glow's size, the bars
uniform vec2 u_glow;
uniform vec3 u_lead; // the came's width, the bars' width, the smoothing
uniform vec2 u_shadow;
uniform vec2 u_noiseScale;
float N(float x, float y) { return vnoise(u_noise, vec2(x, y)); }
vec2 site(ivec2 c, vec3 v, int salt) { return (vec2(c) + 0.5 + (vec2(ghash(c.x, c.y, salt), ghash(c.x, c.y, salt + 101)) - 0.5) * v.y) * v.x; }
int siteIndex(ivec2 c, vec3 v) { return (c.y + 2) * int(v.z) + c.x + 2; }
// the distance from p to the nearest edge of a Voronoi grid, its nearest site's cell and the cell across that edge
float voronoi(vec2 p, vec3 v, int salt, out ivec2 near, out ivec2 across) {
  p = clamp(p, vec2(0.0), u_full - 0.01);
  ivec2 c = ivec2(floor(p / v.x));
  float best = 1e18;
  near = c;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    ivec2 k = c + ivec2(i, j);
    vec2 s = site(k, v, salt), d = s - p;
    if (dot(d, d) < best) { best = dot(d, d); near = k; }
  }
  // each loop keeps only which cell won, and its distance is worked out again after: Chrome's Direct3D 11 compiler
  // can mangle a value set conditionally in a loop (see glass.ts)
  vec2 ns = site(near, v, salt), dn = ns - p;
  best = dot(dn, dn);
  float e = 1e18;
  across = near;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    if (i == 0 && j == 0) continue;
    ivec2 k = near + ivec2(i, j);
    vec2 s = site(k, v, salt), d = s - p;
    float w = (dot(d, d) - best) / (2.0 * length(s - ns));
    if (w < e) { e = w; across = k; }
  }
  vec2 sa = site(across, v, salt), da = sa - p;
  return (dot(da, da) - best) / (2.0 * length(sa - ns));
}
float maskAt(vec2 p) { return u_conf > 0.0 ? bilin(u_mask, p * u_maskScale).r : 0.0; }
// how far p lies from the subject's outline, in pixels (far off it: 1e9)
float outline(vec2 p) {
  if (!(u_conf > 0.0)) return 1e9;
  vec2 q = p * u_maskScale;
  float m = bilin(u_mask, q).r;
  if (m < 0.08 || m > 0.92) return 1e9;
  vec2 g = vec2(bilin(u_mask, q + vec2(0.5, 0.0)).r - bilin(u_mask, q - vec2(0.5, 0.0)).r, bilin(u_mask, q + vec2(0.0, 0.5)).r - bilin(u_mask, q - vec2(0.0, 0.5)).r) * u_maskScale;
  return abs(m - 0.5) / max(1e-4, length(g));
}
vec3 linear(vec3 b) { vec3 v = b / 255.0; return mix(v / 12.92, pow((v + 0.055) / 1.055, vec3(2.4)), step(0.04045, v)); }
// the picture's levelled colour at p, linear light: between the grid's cells, or its nearest cell's colour of the few
vec3 colourAt(vec2 p) {
  vec2 size = vec2(textureSize(u_grid, 0)), q = p / u_full * size;
  if (u_quantised == 1) return linear(texelFetch(u_grid, ivec2(round(clamp(q - 0.5, vec2(0.0), size - 1.001))), 0).rgb);
  return linear(floor(bilin(u_grid, q).rgb + 0.5));
}
float shoulder(float v) { return v < 0.62 ? v : 0.62 + 0.38 * (1.0 - exp(-(v - 0.62) / 0.38)); } // linear, with a soft shoulder to white
void main() {
  vec2 P = gl_FragCoord.xy * u_full / u_size;
  float aa = u_lead.z, p1 = u_v1.x;
  ivec2 n1, a1, n2, a2, n3, a3;
  float e3 = outline(P), e1 = voronoi(P, u_v1, u_salt.x, n1, a1), e2 = voronoi(P, u_v2, u_salt.y, n2, a2);
  int k1 = siteIndex(n1, u_v1), b1 = siteIndex(n2, u_v2), b2 = siteIndex(a2, u_v2);
  float wv = 0.6 + 0.8 * ghash(min(b1, b2), max(b1, b2), u_sd + 9); // each bar a little wider or narrower
  float es = voronoi(P + u_shadow, u_v2, u_salt.y, n3, a3);
  float mot = 1.0 + 0.5 * (N(P.x * u_noiseScale.x + float(k1 % 97) * 7.3, P.y * u_noiseScale.x + float(k1 % 89) * 5.1) - 0.5) + 0.2 * (N(P.x * u_noiseScale.y + 31.0, P.y * u_noiseScale.y + 17.0) - 0.5);
  float edge = 1.0 - 0.1 * (1.0 - smooth01(0.0, 0.16 * p1, e1));
  vec2 dh = (P - u_glow) / u_light.z;
  float lit = (0.62 + 0.26 * (1.0 - P.y / u_full.y) + u_light.x * 1.2 * exp(-0.5 * dot(dh, dh))) * u_light.y * mot * edge;
  float w2 = u_lead.y * wv, shd = 1.0 - 0.5 * u_light.w * (1.0 - smooth01(w2 * 0.8 - aa, w2 * 0.8 + aa * 2.0, es));
  vec4 piece = texelFetch(u_pieces, n1 + 2, 0); // its colour, and its shade (negative: its middle lies on the subject)
  vec3 pc = piece.rgb;
  if (u_conf > 0.3 && e3 < p1 * 1.5 && (maskAt(P) > 0.5) != (piece.a < 0.0)) pc = colourAt(P) * abs(piece.a); // cut along the outline: this side takes its own glass
  vec3 c = vec3(shoulder(pc.r * lit), shoulder(pc.g * 0.95 * lit), shoulder(pc.b * 0.85 * lit));
  c += (vec3(1.0, 1.0, 0.97) - c) * smooth01(0.5, 1.8, dot(piece.rgb, LUMA) * lit); // burnt to white, as film does
  c *= shd * vec3(1.0, 0.975, 0.92); // the light behind is warm
  float ld = max(1.0 - smooth01(u_lead.x - aa, u_lead.x + aa, e1), max(u_light.w * (1.0 - smooth01(w2 - aa, w2 + aa, e2)), u_conf * (1.0 - smooth01(u_lead.y - aa, u_lead.y + aa, e3))));
  o_col = vec4(c, ld);
}`;

/** The glass's light, before the lead, averaged over each block of the bloom's grid. */
const BLOCKS = `
uniform sampler2D u_glass;
uniform vec2 u_full;
uniform float u_q;
void main() {
  vec2 s = vec2(textureSize(u_glass, 0)) / u_full, lo = floor(gl_FragCoord.xy) * u_q, hi = min(lo + u_q, u_full);
  ivec2 a = ivec2(ceil(lo * s - 0.5)), b = ivec2(ceil(hi * s - 0.5)) - 1;
  vec3 sum = vec3(0.0);
  float n = 0.0;
  for (int y = a.y; y <= b.y; y++) for (int x = a.x; x <= b.x; x++) { sum += texelFetch(u_glass, ivec2(x, y), 0).rgb; n += 1.0; }
  o_col = vec4(n > 0.0 ? sum / n : vec3(0.0), 1.0);
}`;

/** The bloom's sources from the blocks: the light, its brightest parts most (u_burnt 0), or only the burnt-out lights (1). */
const SOURCES = `
uniform sampler2D u_blocks;
uniform int u_burnt;
void main() {
  vec3 c = texelFetch(u_blocks, ivec2(gl_FragCoord.xy), 0).rgb;
  float l = dot(c, LUMA);
  o_col = vec4(c * (u_burnt == 1 ? smooth01(0.7, 1.0, l) : 0.12 + smooth01(0.4, 0.9, l) * 1.2), 1.0);
}`;

const SRGB = `
// linear light to an sRGB byte, in 4096 steps as his table
float srgbByte(float v) {
  float s = (v >= 1.0 ? 4096.0 : v > 0.0 ? floor(v * 4096.0) : 0.0) / 4096.0;
  return floor(255.0 * (s <= 0.0031308 ? 12.92 * s : 1.055 * pow(s, 1.0 / 2.4) - 0.055) + 0.5);
}`;

/** The bloom: narrow and wide blurs of the light and a wide flare of the burnt-out lights, as sRGB bytes. */
const BLOOM = `
${SRGB}
uniform sampler2D u_narrow;
uniform sampler2D u_wide;
uniform sampler2D u_flare;
uniform float u_gain;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 v = (texelFetch(u_narrow, p, 0).rgb * 0.15 + texelFetch(u_wide, p, 0).rgb * 0.06 + texelFetch(u_flare, p, 0).rgb * 0.6) * u_gain;
  o_col = vec4(srgbByte(v.r), srgbByte(v.g), srgbByte(v.b), 255.0) / 255.0;
}`;

/** The glass and its lead as sRGB bytes, the bloom screened over them. */
const FINAL = `
${SRGB}
uniform sampler2D u_glass;
uniform sampler2D u_bloom;
uniform vec3 u_leadColour;
uniform int u_bloomOn;
void main() {
  vec4 g = texelFetch(u_glass, ivec2(gl_FragCoord.xy), 0);
  vec3 c = g.rgb + (u_leadColour + vec3(0.05, 0.03, 0.012) * g.rgb - g.rgb) * g.a;
  vec3 d = vec3(srgbByte(c.r), srgbByte(c.g), srgbByte(c.b));
  if (u_bloomOn == 1) { vec3 e = floor(texture(u_bloom, gl_FragCoord.xy / u_size).rgb * 255.0 + 0.5); d = d + e - d * e / 255.0; }
  o_col = vec4(d / 255.0, 1.0);
}`;

/** The picture's colours after Contrast, Light and Invert, 0..255 three a cell, then levelled (1st to 99th percentile of light, three fifths of the way). */
function levelled(grid: Uint8Array, tone: EffectInput["tone"]): Float32Array {
  const n = grid.length / 4, T = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < 3; j++) {
      let v = Math.min(1, Math.max(0, (grid[i * 4 + j] / 255 - 0.5) * tone.contrast + 0.5 + tone.light));
      if (tone.invert) v = 1 - v;
      T[i * 3 + j] = v * 255;
    }
  }
  const hl = new Uint32Array(256);
  for (let i = 0; i < n; i++) hl[Math.min(255, (0.2126 * T[i * 3] + 0.7152 * T[i * 3 + 1] + 0.0722 * T[i * 3 + 2]) | 0)]++;
  let lo = 0, hi = 255;
  for (let c = 0; lo < 255 && (c += hl[lo]) < n * 0.01; ) lo++;
  for (let c = 0; hi > 0 && (c += hl[hi]) < n * 0.01; ) hi--;
  const sp = Math.max(60, hi - lo);
  for (let i = 0; i < T.length; i++) T[i] = Math.max(0, Math.min(255, T[i] + (((T[i] - lo) * 255) / sp - T[i]) * 0.6));
  return T;
}

/** At most this many of the grid's cells pick its few colours: a drag of Colours picks them anew at every step, and
 * picking them from all of a wide picture's 49,000 cells took 18–72 ms a step, holding drafts to 12 a second. */
const PICKED_FROM = 4096;

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/**
 * The grid's few colours, picked from cells spread over its rows and its columns, then each cell's nearest of them.
 * The cells are every step-th in reading order, the step sharing no factor with the grid's width, so each row's picks
 * fall a little along from the last's and a narrow upright accent is picked too (a step dividing the width would pick
 * the same columns on every row).
 */
function fewColours(T: Float32Array, cols: number, k: number): Quantised {
  const n = T.length / 3;
  let step = Math.ceil(n / PICKED_FROM);
  while (gcd(step, cols) > 1) step++;
  const picked = new Float32Array(Math.ceil(n / step) * 3);
  for (let i = 0, m = 0; i < n; i += step, m += 3) picked.set(T.subarray(i * 3, i * 3 + 3), m);
  return quantise(T, k, [], quantise(picked, k).cols);
}

const glazes = new WeakMap<Uint8Array, Map<string, { T: Float32Array; Q: Quantised | null }>>();

/** How many tones and counts a grid keeps worked out: each holds up to a megabyte, and a drag of Contrast makes one a step. */
const GLAZES_KEPT = 4;

/** The levelled grid and, with Colours above 1, its few colours: worked out once per grid, tone and count. */
function glazeOf(grid: Uint8Array, cols: number, tone: EffectInput["tone"], colours: number): { T: Float32Array; Q: Quantised | null } {
  let byKey = glazes.get(grid);
  if (!byKey) glazes.set(grid, (byKey = new Map()));
  const k = colours > 1 ? Math.round(colours) : 0, key = `${tone.contrast}|${tone.light}|${tone.invert}|${k}`, hit = byKey.get(key);
  if (hit) {
    byKey.delete(key); // the latest used goes last, so the oldest is let go first
    byKey.set(key, hit);
    return hit;
  }
  const T = levelled(grid, tone), glaze = { T, Q: k ? fewColours(T, cols, k) : null };
  byKey.set(key, glaze);
  if (byKey.size > GLAZES_KEPT) byKey.delete(byKey.keys().next().value as string);
  return glaze;
}

function render(gpu: Gpu, input: EffectInput): Surface {
  const { width: W, height: H } = input.full, { values } = input, cells = num(values, "cells");
  // the picture on a grid of about three cells a piece, levelled
  const rows = Math.min(320, Math.round(cells * 3)), cols = Math.max(4, Math.round((rows * W) / H));
  const { T, Q } = glazeOf(readGrid(gpu, input.source, cols, rows), cols, input.tone, num(values, "colours"));
  const colAt = (fx: number, fy: number): [number, number, number] => {
    const u = Math.max(0, Math.min(cols - 1.001, (fx / W) * cols - 0.5)), v = Math.max(0, Math.min(rows - 1.001, (fy / H) * rows - 0.5));
    if (Q) {
      const c = Q.cols[Q.lab[Math.round(v) * cols + Math.round(u)]];
      return [LINEAR[c[0]], LINEAR[c[1]], LINEAR[c[2]]];
    }
    const i0 = u | 0, j0 = v | 0, a = u - i0, b = v - j0, p = (j0 * cols + i0) * 3, q = p + cols * 3;
    const c = (k: number) => LINEAR[Math.round(T[p + k] * (1 - a) * (1 - b) + T[p + 3 + k] * a * (1 - b) + T[q + k] * (1 - a) * b + T[q + 3 + k] * a * b)];
    return [c(0), c(1), c(2)];
  };
  // the subject, its outline leaded
  const S = subjectOf(gpu, input.source, input.full), mask = blur(S.mask, S.cols, S.rows, 1), conf = S.conf;
  const maskAt = (x: number, y: number) => (conf > 0 ? bilinear(mask, S.cols, S.rows, (x * S.cols) / W, (y * S.rows) / H) : 0);
  // each piece of the pieces' grid: its colour, a random shade, a few pale or opal ones, a little more saturated
  const sd = input.seed * 31 + 5, p1 = H / cells, nx = Math.ceil(W / p1) + 5, ny = Math.ceil(H / p1) + 5, pieces = new Float32Array(nx * ny * 4);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const ci = i - 2, cj = j - 2, sx = (ci + 0.5 + (ghash(ci, cj, sd) - 0.5) * 0.85) * p1, sy = (cj + 0.5 + (ghash(ci, cj, sd + 101) - 0.5) * 0.85) * p1;
      let [r, g, b] = colAt(sx, sy);
      const h1 = ghash(i, j, sd + 3), h2 = ghash(i, j, sd + 4), h3 = ghash(i, j, sd + 5), m = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      r = Math.max(0, m + (r - m) * 1.15);
      g = Math.max(0, m + (g - m) * 1.15);
      b = Math.max(0, m + (b - m) * 1.15);
      const pale = h3 < 0.04 ? 0.4 : 0.14 * h2 * h2 * h2, sh = 0.55 + 0.6 * h1, wm = Math.min(1, m * 1.6); // pale: toward a warm white of the same light
      let R = (r + (wm - r) * pale) * sh, G = (g + (wm * 0.93 - g) * pale) * sh, B = (b + (wm * 0.82 - b) * pale) * sh;
      if (h3 > 0.985) { // an opal piece, lilac
        const o = Math.max(R, G, B);
        R = R * 0.6 + o * 0.35;
        G *= 0.7;
        B = B * 0.6 + o * 0.4;
      }
      pieces.set([R, G, B, maskAt(sx, sy) > 0.5 ? -sh : sh], (j * nx + i) * 4);
    }
  }
  const gridData = new Float32Array(cols * rows * 4);
  for (let k = 0; k < cols * rows; k++) {
    const c = Q ? Q.cols[Q.lab[k]] : null;
    for (let j = 0; j < 3; j++) gridData[k * 4 + j] = c ? c[j] : T[k * 3 + j];
    gridData[k * 4 + 3] = 255;
  }
  const lead = num(values, "lead"), bars = num(values, "bars"), L = num(values, "light"), fs = W / input.size.width;
  const piecesTex = gpu.upload(nx, ny, "rgba32f", pieces), gridTex = gpu.upload(cols, rows, "rgba32f", gridData), maskTex = gpu.upload(S.cols, S.rows, "r32f", mask);
  // the glass's light stays within 0..1, so half floats hold it to well under a byte; 32-bit ones took 865 MB at
  // 6600 × 8192 and held the page up to 0.7 s while they came and went
  const glass = gpu.target(input.size.width, input.size.height, gpu.float === "rgba8" ? "rgba8" : "rgba16f");
  gpu.draw(GLASS, glass, {
    u_pieces: piecesTex,
    u_grid: gridTex,
    u_mask: maskTex,
    u_noise: gpu.noise,
    u_full: [W, H],
    u_v1: [p1, 0.85, nx],
    u_v2: [H / 6, 0.95, Math.ceil(W / (H / 6)) + 5],
    u_salt: [sd, sd + 7],
    u_sd: sd,
    u_maskScale: [S.cols / W, S.rows / H],
    u_conf: conf,
    u_quantised: Q ? 1 : 0,
    u_light: [L, 0.85 + 0.45 * L, 0.4 * H, Math.min(1, bars * 2.5)],
    u_glow: [0.5 * W, -0.1 * H], // above the frame's middle
    u_lead: [H * (0.0004 + 0.0024 * lead), H * (0.0012 + 0.0036 * lead) * (0.6 + 0.7 * bars), 0.7 * fs],
    u_shadow: [-0.006 * H, 0.008 * H],
    u_noiseScale: [1 / (0.3 * p1), 1 / (0.09 * p1)],
  });
  gpu.release(piecesTex, gridTex, maskTex);
  // the bloom: the glass's light, its brightest parts most, blurred narrow and wide and screened over the lead
  let bloom: Surface | null = null;
  if (L > 0) {
    // his blocks, laid out at the full size; a draft's are as many of its own pixels as his are full ones, so its
    // glow (smooth, the same light made smaller) costs about an eighth: at his it held drafts under 30 a second
    const q = Math.max(2, Math.round(H / 360)) * Math.max(1, W / input.size.width), bw = Math.ceil(W / q), bh = Math.ceil(H / q);
    const blocks = gpu.target(bw, bh, gpu.float), light = gpu.target(bw, bh, gpu.float), burnt = gpu.target(bw, bh, gpu.float);
    gpu.draw(BLOCKS, blocks, { u_glass: glass, u_full: [W, H], u_q: q });
    gpu.draw(SOURCES, light, { u_blocks: blocks, u_burnt: 0 });
    gpu.draw(SOURCES, burnt, { u_blocks: blocks, u_burnt: 1 });
    const r1 = Math.max(1, Math.round((0.006 * H) / q)), r2 = Math.max(1, Math.round((0.03 * H) / q));
    const narrow = blur3(gpu, light, r1), wide = blur3(gpu, light, r2), flare = blur3(gpu, burnt, r2);
    bloom = gpu.target(bw, bh);
    gpu.draw(BLOOM, bloom, { u_narrow: narrow, u_wide: wide, u_flare: flare, u_gain: L * 0.7 });
    gpu.release(blocks, light, burnt, narrow, wide, flare);
  }
  const out = gpu.target(input.size.width, input.size.height);
  gpu.draw(FINAL, out, { u_glass: glass, u_bloom: bloom ?? glass, u_leadColour: LEAD, u_bloomOn: bloom ? 1 : 0 });
  gpu.release(glass, bloom);
  return out;
}

const stained: Effect = { shaders: [GLASS, BLOCKS, SOURCES, BLOOM, FINAL], render };

export default stained;
