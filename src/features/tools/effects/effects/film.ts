import { choice, type Effect, num } from "../engine/effect";
import type { Format, Surface } from "../engine/gpu/gpu";
import { blur3, sample } from "../engine/gpu/passes";
import { mulberry32 } from "../engine/random";

// Film: a stock's look. Its own tone curve and colour per channel (white balance, saturation, an S-curve, black and
// white points, Fade lifting the blacks toward a colour), red halation round the lights, a warm light leak off one edge
// if asked for, and its own grain, finest in the mid tones and a little coloured on colour stocks. Ported from his
// `drawFilm` and `STOCKS` (effects.js at dd71277); the stocks are his own hand-tuned curves, under our names.
//
// The curves are a lookup per channel, built here as his were. Halation is worked out on a small grid laid out on the
// full render; the leak, at every pixel from its seeded shape (his was put on the grid and read bilinear); the grain
// is two layers of hashed noise, enlarged bilinear as his canvas did, and averaged over the full render's pixels a
// draft pixel stands for, so a draft is the full render made smaller.

type Stock = {
  /** Saturation, white balance (multipliers), or a mono mix for a black and white stock. */
  sat?: number;
  wb?: readonly [number, number, number];
  mono?: readonly [number, number, number];
  /** The S-curve's steepness and pivot per channel (a lower pivot lifts that channel's mids). */
  k: readonly [number, number, number];
  p: readonly [number, number, number];
  /** Black and white points, and the colour Fade lifts the blacks toward, in bytes. */
  lo: readonly [number, number, number];
  hi: readonly [number, number, number];
  ft: readonly [number, number, number];
  /** Halation's tint and strength. */
  hal: readonly [number, number, number, number];
  /** Grain: rows of the frame per grain, amount, and how coloured it is. */
  g: readonly [number, number, number];
};

const STOCKS: Readonly<Record<string, Stock>> = {
  portra: { sat: 0.86, wb: [1.02, 1, 0.96], k: [3.6, 3.7, 3.6], p: [0.43, 0.45, 0.48], lo: [24, 21, 22], hi: [252, 247, 236], ft: [74, 66, 64], hal: [1, 0.34, 0.14, 0.6], g: [1500, 0.8, 0.35] },
  gold: { sat: 1.08, wb: [1.04, 1.01, 0.95], k: [4.2, 4.2, 4], p: [0.42, 0.45, 0.48], lo: [18, 14, 10], hi: [255, 246, 224], ft: [82, 66, 50], hal: [1, 0.38, 0.12, 0.65], g: [1300, 1, 0.4] },
  ektachrome: { sat: 1.24, wb: [0.98, 1, 1.03], k: [4.9, 4.8, 4.7], p: [0.48, 0.47, 0.45], lo: [6, 8, 14], hi: [250, 252, 255], ft: [52, 58, 74], hal: [1, 0.3, 0.12, 0.45], g: [1800, 0.6, 0.3] },
  cinestill: { sat: 1.04, wb: [0.92, 0.99, 1.1], k: [4.8, 4.6, 4.3], p: [0.5, 0.46, 0.42], lo: [8, 16, 22], hi: [255, 246, 230], ft: [40, 62, 70], hal: [1, 0.22, 0.07, 1.5], g: [1250, 1.05, 0.45] },
  trix: { mono: [0.36, 0.5, 0.14], k: [5.8, 5.8, 5.8], p: [0.47, 0.47, 0.47], lo: [12, 12, 12], hi: [246, 246, 243], ft: [70, 70, 68], hal: [0.85, 0.85, 0.85, 0.45], g: [1000, 1.5, 0] },
};

/** Entries in a curve: inputs up to 1.5 times white, so halation and a leak can push past it, 1023 a white. */
const CURVE = 1536;
/** Halation's grid holds h / HALO_SPAN, so a byte grid (no float targets) still holds its brightest. */
const HALO_SPAN = 2.25;

/** The three curves, as a 1536 × 1 picture (red, green and blue each in its channel), in bytes as his were. */
function curves(st: Stock, contrast: number, light: number, fade: number): Uint8Array {
  const out = new Uint8Array(CURVE * 4), ex = 2 ** (light * 1.6); // Exposure: about a stop either way
  for (let c = 0; c < 3; c++) {
    const k = st.k[c] * contrast, p = st.p[c], sg = (v: number) => 1 / (1 + Math.exp(-k * (v - p))), y0 = sg(0), y1 = sg(1);
    const lo = st.lo[c] + (st.ft[c] - st.lo[c]) * fade, hi = st.hi[c] - st.hi[c] * 0.07 * fade;
    for (let i = 0; i < CURVE; i++) {
      const y = Math.max(0, (sg((i / 1023) * ex) - y0) / (y1 - y0));
      // a soft shoulder: past white it nears paper white and never flattens into a hard edge
      const v = lo + (hi - lo) * (y < 0.94 ? y : 0.94 + 0.06 * (1 - Math.exp((0.94 - y) / 0.06)));
      out[i * 4 + c] = Math.max(0, Math.min(255, Math.round(v)));
    }
  }
  for (let i = 0; i < CURVE; i++) out[i * 4 + 3] = 255;
  return out;
}

const MASK = `
uniform sampler2D u_src;
uniform bool u_invert;
void main() {
  vec3 c = texelFetch(u_src, ivec2(gl_FragCoord.xy), 0).rgb;
  float v = max(c.r, max(c.g, c.b));
  float m = smooth01(0.7, 1.0, u_invert ? 1.0 - v : v);
  o_col = vec4(m * m, 0.0, 0.0, 1.0); // the lights only, coloured ones too (neon)
}`;

const HALO = `
uniform sampler2D u_m;
uniform sampler2D u_b1;
uniform sampler2D u_b2;
uniform float u_k;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  float m = texelFetch(u_m, p, 0).r;
  // a tight rim and a wider glow; inside the light itself it adds nothing you could see
  float h = (0.6 * texelFetch(u_b1, p, 0).r + 0.9 * texelFetch(u_b2, p, 0).r) * u_k * (1.0 - 0.85 * m);
  o_col = vec4(h / ${HALO_SPAN.toFixed(2)}, 0.0, 0.0, 1.0);
}`;

const FILM = `
uniform sampler2D u_pic;
uniform sampler2D u_curve;
uniform sampler2D u_halo;
uniform vec2 u_full;
uniform bool u_invert;
uniform bool u_mono;
uniform vec3 u_mix;
uniform vec3 u_wb;
uniform float u_sat;
uniform bool u_halation;
uniform vec3 u_tint;
// the leak: its side (0 left, 1 right, 2 top, 3 bottom), where along the edge, its size, and its second spot's
uniform int u_side;
uniform vec4 u_leak; // at, size, at2, size2
uniform float u_lk;
uniform float u_ga;
uniform float u_cc;
uniform vec2 u_g1;
uniform vec2 u_g2;
uniform int u_seed;
float curveOf(float v, int c) {
  int i = v <= 0.0 ? 0 : v >= 382.6 ? ${CURVE - 1} : int(v * 4.0118); // 1023 / 255 a byte step, 1.5 times white at most
  return texelFetch(u_curve, ivec2(i, 0), 0)[c] * 255.0;
}
// the leak's light at a point of the frame (fractions), as his Gaussians: one factor across the edge, one along it
vec3 leak(vec2 f) {
  float asp = u_full.x / u_full.y;
  float qd = u_side < 2 ? f.x : f.y, qa = u_side < 2 ? f.y : f.x;
  float across = u_side == 0 ? qd * asp : u_side == 1 ? (1.0 - qd) * asp : u_side == 2 ? qd : 1.0 - qd;
  float along = u_side < 2 ? qa : qa * asp, c0 = u_side < 2 ? u_leak.x : u_leak.x * asp, c1 = u_side < 2 ? u_leak.z : u_leak.z * asp;
  float sz = u_leak.y, sz2 = u_leak.w;
  float a1 = exp(-pow(across / (sz * 0.5), 2.0)), a2 = exp(-pow(across / (sz2 * 0.5), 2.0)), a3 = 0.3 * exp(-across / (sz * 0.7));
  float b1 = exp(-pow((along - c0) / (sz * 1.3), 2.0)), b2 = 0.45 * exp(-pow((along - c1) / sz2, 2.0));
  float I = min(1.3, a1 * b1 + a3 + a2 * b2), t = min(1.0, I) * 2.0;
  // deep red at the fringe, orange, a warm core; it takes a little blue, so it burns orange over a blue sky too
  vec3 c = t < 1.0 ? mix(vec3(0.6, 0.02, -0.1), vec3(1.0, 0.26, -0.12), t) : mix(vec3(1.0, 0.26, -0.12), vec3(1.0, 0.55, 0.1), t - 1.0);
  return u_lk * I * c;
}
// a layer of grain at a point of the full render (P in pixels): one value a channel a cell, read bilinear between cells
float grainCell(ivec2 a, int k, int ch) {
  float m = ghash(a.x, a.y, k) + ghash(a.x, a.y, k + 1) - 1.0, n = ghash(a.x, a.y, k + 2 + 2 * ch) + ghash(a.x, a.y, k + 3 + 2 * ch) - 1.0;
  return clamp(128.0 + 127.0 * (m * (1.0 - u_cc) + n * u_cc), 0.0, 255.0);
}
vec3 grainLayer(vec2 P, vec2 cells, int k) {
  vec2 q = clamp(P * cells / u_full - 0.5, vec2(0.0), cells - 1.0), fl = floor(q), f = q - fl;
  ivec2 a = ivec2(fl), b = min(a + 1, ivec2(cells) - 1);
  vec3 o;
  for (int ch = 0; ch < 3; ch++) {
    float v00 = grainCell(a, k, ch), v10 = grainCell(ivec2(b.x, a.y), k, ch), v01 = grainCell(ivec2(a.x, b.y), k, ch), v11 = grainCell(b, k, ch);
    o[ch] = mix(mix(v00, v10, f.x), mix(v01, v11, f.x), f.y);
  }
  return o;
}
void main() {
  vec3 c = texelFetch(u_pic, ivec2(gl_FragCoord.xy), 0).rgb * 255.0;
  if (u_invert) c = 255.0 - c;
  if (u_mono) c = vec3(dot(c, u_mix));
  else { c *= u_wb; float l = dot(c, LUMA); c = l + (c - l) * u_sat; } // saturation about the pixel's own light
  vec2 f = gl_FragCoord.xy / u_size;
  if (u_halation) c += bilin(u_halo, f * vec2(textureSize(u_halo, 0))).r * ${HALO_SPAN.toFixed(2)} * u_tint * 255.0;
  if (u_lk > 0.0) c += leak(f) * 255.0;
  vec3 o = vec3(curveOf(c.r, 0), curveOf(c.g, 1), curveOf(c.b, 2));
  if (u_ga > 0.0) {
    // the full render's pixels this one stands for, their grain averaged (1 at full size, 4 in a half-size draft)
    vec2 k = u_full / u_size;
    ivec2 n = ivec2(ceil(k - 0.001));
    vec3 g = vec3(0.0);
    for (int j = 0; j < n.y; j++) for (int i = 0; i < n.x; i++) {
      vec2 P = (floor(gl_FragCoord.xy) + (vec2(i, j) + 0.5) / vec2(n)) * k;
      g += 0.6 * grainLayer(P, u_g1, u_seed) + 0.4 * grainLayer(P, u_g2, u_seed + 8); // the clumps at a third of the size, over at 0.4
    }
    g /= float(n.x * n.y);
    float ly = dot(o, LUMA) / 255.0, w = u_ga * (0.3 + 3.0 * ly * (1.0 - ly) * (1.15 - 0.3 * ly)); // most in the mids, a little in the deep shadows, least in the lights
    o += (g - 128.0) * w;
  }
  o_col = vec4(roundEven(clamp(o, 0.0, 255.0)) / 255.0, 1.0);
}`;

const film: Effect = {
  shaders: [MASK, HALO, FILM],
  ownGrain: true,
  render(gpu, input) {
    const { values, tone } = input, { width: W, height: H } = input.full;
    const st = STOCKS[choice(values, "stock")] ?? STOCKS.portra, fade = num(values, "fade"), halation = num(values, "halation"), leakAmt = num(values, "leak");
    const curve = gpu.upload(CURVE, 1, "rgba8", curves(st, tone.contrast, tone.light, fade));
    const pic = sample(gpu, input.source, input.size.width, input.size.height);

    // halation on a grid at most 400 rows tall, laid out on the full render
    let halo: Surface | null = null;
    if (halation > 0) {
      const rows = Math.min(H, 400), cols = Math.max(4, Math.round((W * rows) / H)), fmt: Format = gpu.float === "rgba8" ? "rgba8" : gpu.floatOne;
      const small = sample(gpu, input.source, cols, rows), mask = gpu.target(cols, rows, fmt);
      gpu.draw(MASK, mask, { u_src: small, u_invert: tone.invert });
      const b1 = blur3(gpu, mask, Math.max(1, Math.round(rows * 0.004))), b2 = blur3(gpu, mask, Math.max(1, Math.round(rows * 0.016)));
      halo = gpu.target(cols, rows, fmt);
      gpu.draw(HALO, halo, { u_m: mask, u_b1: b1, u_b2: b2, u_k: halation * st.hal[3] });
      gpu.release(small, mask, b1, b2);
    }

    // the leak's shape, from his seeded stream in his order: mostly a side, as through a camera back
    const r = mulberry32(input.seed * 7919 + 13);
    const side = r() < 0.72 ? (r() < 0.5 ? 0 : 1) : r() < 0.5 ? 2 : 3;
    const at = 0.15 + 0.7 * r(), sz = 0.22 + 0.3 * r(), at2 = (at + 0.35 + 0.3 * r()) % 1, sz2 = sz * (0.4 + 0.3 * r());

    const g = Math.max(1.15, H / st.g[0]);
    const out = gpu.target(input.size.width, input.size.height);
    gpu.draw(FILM, out, {
      u_pic: pic,
      u_curve: curve,
      u_halo: halo ?? curve,
      u_full: [W, H],
      u_invert: tone.invert,
      u_mono: Boolean(st.mono),
      u_mix: st.mono ?? [0, 0, 0],
      u_wb: st.wb ?? [1, 1, 1],
      u_sat: (st.sat ?? 1) * (1 - 0.3 * fade),
      u_halation: halo !== null,
      u_tint: st.hal.slice(0, 3),
      u_side: side,
      u_leak: [at, sz, at2, sz2],
      u_lk: leakAmt,
      u_ga: input.grain * st.g[1] * 0.42,
      u_cc: st.g[2],
      u_g1: [Math.ceil(W / g), Math.ceil(H / g)],
      u_g2: [Math.ceil(W / g / 2.6), Math.ceil(H / g / 2.6)],
      u_seed: (input.seed * 16 + 0x51ed27) | 0,
    });
    gpu.release(curve, pic, halo);
    return out;
  },
};

export default film;
