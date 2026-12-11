import { choice, type Effect, type EffectInput, num } from "../engine/effect";
import type { Gpu, Surface } from "../engine/gpu/gpu";
import { blur3 as blurOnGpu, boxBlur } from "../engine/gpu/passes";
import { DISPERSION } from "../engine/gpu/tone";
import { bilinear, blur3, smooth } from "../engine/grid";
import { FIELDS_GLSL } from "../engine/helpers/fields";
import { type Kept, keptFor } from "../engine/helpers/kept";
import { readGrid } from "../engine/helpers/read";
import { subjectOf } from "../engine/helpers/subject";
import { TONED_SHADERS, tonedPicture } from "../engine/helpers/toned";
import { ghash } from "../engine/random";

// Light: light added to the picture from its own brightest parts, worked out on a grid at most 360 rows tall and
// screened over the picture. Rays stream from a source (the brightest region off the subject, or a point you place),
// broken by angle as through leaves, held back over the subject; Stars are four-way glints; Streaks long anamorphic
// flares; Bokeh soft discs at the brightest spots; Bloom a wide glow in each light's own colour, which Dispersion
// spreads to a width per colour (violet close to the light, warm further out). Ported from his `drawLight` as his
// Nov 29 fix left it (effects.js at dd71277), with his `DISP` (engine/gpu/tone.ts DISPERSION, which Glow also uses).
// The blurs and the rays', stars' and streaks' long sums run on the GPU at the grid's size; the brightness histogram,
// the source search, the anamorphic streak and the bokeh discs on the CPU, as his did. Dispersion is Bloom's alone
// (the effects table shows it only there); his other kinds took it too.

/** A light's colour: white, warm or cool. */
const TINTS: Readonly<Record<string, readonly [number, number, number]>> = { white: [1, 1, 1], warm: [1, 0.86, 0.66], cool: [0.7, 0.86, 1] };
/** G is kept at a quarter, so it fits a byte surface on a device that can't draw floats. */
const G_SCALE = 4;

// Rays: each cell sums the bright pass along its way toward the source, fading, broken by angle
const RAYS = `
uniform sampler2D u_pass;
uniform sampler2D u_noise;
uniform vec2 u_src;
uniform float u_dec;
uniform float u_reach;
uniform float u_seed;
void main() {
  vec2 p = floor(gl_FragCoord.xy) + 0.5, s = p, step = (u_src - p) / 40.0 * u_reach;
  float acc = 0.0, wt = 1.0;
  for (int q = 0; q < 40; q++) {
    acc += bilin(u_pass, s).r * wt;
    wt *= u_dec;
    s += step;
  }
  float a = atan(p.y - u_src.y, p.x - u_src.x), v = vnoise(u_noise, vec2(9.0 * cos(a) + 40.0 + u_seed, 9.0 * sin(a) + 40.0));
  o_col = vec4(acc / 40.0 * 3.0 * (0.4 + 0.6 * smooth01(0.25, 0.8, v)) / ${G_SCALE.toFixed(1)}, 0.0, 0.0, 1.0);
}`;

// Stars and Streaks: the bright pass summed along each direction, fading with distance
const GLINTS = `
uniform sampler2D u_pass;
uniform int u_star;
uniform int u_len;
void main() {
  vec2 p = floor(gl_FragCoord.xy) + 0.5;
  int stepN = max(1, u_len >> 5), dirs = u_star == 1 ? 4 : 1;
  float fall = float(u_len) * 0.35, g = 0.0;
  for (int k = 0; k < 4; k++) {
    if (k >= dirs) break;
    vec2 d = k == 0 ? vec2(1.0, 0.0) : k == 1 ? vec2(cos(1.5707963), 1.0) : k == 2 ? vec2(cos(0.7853982), sin(0.7853982)) : vec2(cos(-0.7853982), sin(-0.7853982));
    float acc = 0.0;
    for (int q = -u_len; q <= u_len; q += stepN) acc += bilin(u_pass, p + d * float(q)).a * exp(-abs(float(q)) / fall);
    g += acc * (k < 2 ? 1.0 : 0.45) * float(stepN) / fall * 0.5;
  }
  o_col = vec4(g / ${G_SCALE.toFixed(1)}, 0.0, 0.0, 1.0);
}`;

// The light per cell: the shapes, the bloom's layers and the streak, tone-mapped per channel and tinted, dithered
// where the halo is split so the dark shows no bands
const CELLS = `
uniform sampler2D u_g;
uniform sampler2D u_c1;
uniform sampler2D u_c2;
uniform sampler2D u_h3;
uniform sampler2D u_h4;
uniform sampler2D u_st;
uniform sampler2D u_ms;
uniform vec3 u_tint;
uniform vec3 u_streakTint;
uniform vec3 u_g3;
uniform vec3 u_w4;
uniform float u_a;
uniform float u_bl;
uniform float u_b2;
uniform float u_sk;
uniform float u_cap;
uniform int u_dither;
uniform bool u_shapes;
uniform bool u_ring;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  // a texture this pass has none of is a 1 x 1 stand-in, never read
  float cap = u_cap > 0.0 ? 1.0 - u_cap * texelFetch(u_ms, p, 0).r : 1.0;
  float g0 = u_shapes ? texelFetch(u_g, p, 0).r * ${G_SCALE.toFixed(1)} * u_a * cap : 0.0, st = u_sk > 0.0 ? texelFetch(u_st, p, 0).r * u_sk * cap : 0.0;
  float dn = 0.0;
  if (u_dither == 1) {
    uint u = uint(p.y * int(u_size.x) + p.x + 1);
    u = (u ^ (u >> 16u)) * 0x45d9f3bu;
    u = (u ^ (u >> 16u)) * 0x45d9f3bu;
    dn = float(u ^ (u >> 16u)) / 4294967296.0 - 0.5;
  }
  vec3 v = g0 + (texelFetch(u_c1, p, 0).rgb * 0.35 + texelFetch(u_c2, p, 0).rgb * u_b2 + texelFetch(u_h3, p, 0).rgb * 0.45 * u_g3 + (u_ring ? texelFetch(u_h4, p, 0).rgb * u_w4 : vec3(0.0))) * u_bl * cap;
  vec3 e = 0.9 * (1.0 - exp(-1.4 * v));
  o_col = vec4(roundEven(clamp(min(vec3(1.0), e * u_tint + st * u_streakTint) * 255.0 + dn, 0.0, 255.0)) / 255.0, 1.0);
}`;

// The picture, stopped down a little on a light frame, with the light screened over it, read smoothly from its grid
const LIGHT = `
uniform sampler2D u_pic;
uniform sampler2D u_cells;
uniform float u_keep;
${FIELDS_GLSL}
void main() {
  vec3 c = texelFetch(u_pic, ivec2(gl_FragCoord.xy), 0).rgb * u_keep;
  vec3 s = clamp(fieldsAt(u_cells, gl_FragCoord.xy / u_size * vec2(textureSize(u_cells, 0))).rgb, 0.0, 1.0);
  o_col = vec4(1.0 - (1.0 - c) * (1.0 - s), 1.0);
}`;

/** His rowGlow: a two-sided exponential blur along the rows, an anamorphic streak of any length at one cost. */
export function rowGlow(g: Float32Array, w: number, h: number, len: number): Float32Array {
  const o = new Float32Array(g.length), a = Math.exp(-1 / Math.max(1, len)), nm = (1 - a) / (1 + a);
  for (let j = 0; j < h; j++) {
    const r0 = j * w;
    let f = 0;
    for (let i = 0; i < w; i++) {
      f = g[r0 + i] + a * f;
      o[r0 + i] = f;
    }
    f = 0;
    for (let i = w - 1; i >= 0; i--) {
      o[r0 + i] += a * f;
      f = g[r0 + i] + a * f;
    }
    for (let i = 0; i < w; i++) o[r0 + i] *= nm;
  }
  return o;
}

/** Bokeh: soft discs, brighter at the rim, at the local maxima of the bright pass, added up. G per cell, 0..1. */
function bokehOf(Bp: Float32Array, w: number, h: number, length: number, seed: number): Float32Array {
  const B2 = blur3(Bp, w, h, 2), canvas = new OffscreenCanvas(w, h), x = canvas.getContext("2d", { willReadFrequently: true });
  if (!x) throw new Error("No 2D canvas to draw Light's bokeh on.");
  const rad = h * (0.02 + length * 0.06);
  x.fillStyle = "#000";
  x.fillRect(0, 0, w, h);
  x.globalCompositeOperation = "lighter";
  for (let j = 2; j < h - 2; j += 2) {
    for (let i = 2; i < w - 2; i += 2) {
      const k = j * w + i, v = B2[k];
      if (v < 0.08 || v < B2[k - 2] || v < B2[k + 2] || v < B2[k - 2 * w] || v < B2[k + 2 * w]) continue;
      const rr = rad * (0.6 + 0.8 * ghash(i, j, seed)), g = x.createRadialGradient(i, j, rr * 0.7, i, j, rr), a = Math.min(0.6, v * 0.9);
      g.addColorStop(0, `rgba(255,255,255,${a * 0.55})`);
      g.addColorStop(0.92, `rgba(255,255,255,${a})`);
      g.addColorStop(1, "rgba(255,255,255,0)");
      x.fillStyle = g;
      x.beginPath();
      x.arc(i, j, rr, 0, 6.283);
      x.fill();
    }
  }
  const d = x.getImageData(0, 0, w, h).data, G = new Float32Array(w * h);
  for (let k = 0; k < G.length; k++) G[k] = d[k * 4] / 255 / G_SCALE;
  return G;
}

/** The subject on the light's grid, softened and weighted by how sure the estimate is: where Rays lay less light. */
function subjectMask(gpu: Gpu, input: EffectInput, w: number, h: number): Float32Array {
  const Su = subjectOf(gpu, input.source, input.full), Ms = new Float32Array(w * h);
  if (!(Su.conf > 0)) return Ms;
  for (let j = 0, k = 0; j < h; j++) for (let i = 0; i < w; i++, k++) Ms[k] = bilinear(Su.mask, Su.cols, Su.rows, ((i + 0.5) * Su.cols) / w, ((j + 0.5) * Su.rows) / h) * Su.conf;
  return blur3(Ms, w, h, Math.max(1, Math.round(h * 0.012)));
}

/**
 * The light's work on the CPU, for one picture and the settings that shape it (not Amount, Tint or Dispersion): the
 * frame's mean light, the bright pass (four a cell), the rays' lit cells and source, the subject they keep off, the
 * bokeh and the anamorphic streak. Kept, so a drag of Amount, Tint or Dispersion draws from it.
 */
type Shapes = { mean: number; P: Float32Array; lit: Float32Array | null; px: number; py: number; Ms: Float32Array | null; bokeh: Float32Array | null; St: Float32Array | null };

function shapesOf(gpu: Gpu, input: EffectInput, D: Uint8Array, w: number, h: number): Shapes {
  const { values, seed } = input, mode = choice(values, "mode"), bm = mode === "bloom", thresh = num(values, "thresh"), L = num(values, "length"), n = w * h;
  // From: the brightest few per cent, whatever the picture
  const Ls = new Float32Array(n), hist = new Uint32Array(256);
  let mean = 0;
  for (let k = 0; k < n; k++) {
    Ls[k] = (0.2126 * D[k * 4] + 0.7152 * D[k * 4 + 1] + 0.0722 * D[k * 4 + 2]) / 255;
    hist[Math.min(255, (Ls[k] * 255) | 0)]++;
    mean += Ls[k];
  }
  mean /= n;
  let q = 255;
  for (let c = 0, want = n * (0.02 + 0.28 * (1 - thresh)); q > 0 && (c += hist[q]) < want; ) q--;
  const t0 = Math.max(thresh * 0.85 * 0.6, q / 255), span = Math.max(0.05, 1 - t0);
  // the bright pass: in Bloom per channel, from the light's strongest channel as well as its luma, so a saturated neon blooms too
  const Bp = new Float32Array(n), P = new Float32Array(n * 4);
  for (let k = 0; k < n; k++) {
    Bp[k] = Math.max(0, (Ls[k] - t0) / span) ** 1.5;
    if (bm) {
      const r = D[k * 4], g = D[k * 4 + 1], b = D[k * 4 + 2], mx = Math.max(r, g, b, 1), v = Math.max(0, (Math.max(Ls[k], (0.8 * mx) / 255) - t0) / span);
      P[k * 4] = (v * r) / mx;
      P[k * 4 + 1] = (v * g) / mx;
      P[k * 4 + 2] = (v * b) / mx;
    } else P[k * 4] = P[k * 4 + 1] = P[k * 4 + 2] = Bp[k];
    P[k * 4 + 3] = Bp[k];
  }
  const r1 = Math.max(1, Math.round(h * 0.01)), r2 = Math.max(1, Math.round(h * 0.04)), r3 = Math.max(1, Math.round(h * 0.07));
  const out: Shapes = { mean, P, lit: null, px: 0, py: 0, Ms: null, bokeh: null, St: null };
  if (mode === "rays") {
    const aimed = choice(values, "aim") !== "point", Ms = aimed ? subjectMask(gpu, input, w, h) : null;
    let px = num(values, "cx") * w, py = num(values, "cy") * h;
    if (Ms) { // the brightest region with room round it, a little higher up (light falls from above), and off the subject: a face is not the sun
      const B2 = blur3(Bp, w, h, r2), B3 = blur3(B2, w, h, r3), Md = blur3(Ms, w, h, Math.max(1, Math.round(h * 0.035)));
      let b = -1, b0 = -1, qx = px;
      for (let j = 0, k = 0; j < h; j++) {
        for (let i = 0; i < w; i++, k++) {
          const v0 = (B3[k] + B2[k] * 0.5 + Ls[k] * 1e-3) * (1.15 - (0.3 * j) / h), v = v0 * (1 - Math.min(0.95, Md[k] * 2.2));
          if (v > b) [b, px, py] = [v, i + 0.5, j + 0.5];
          if (v0 > b0) [b0, qx] = [v0, i + 0.5];
        }
      }
      if (b < 0.45 * b0) [px, py] = [qx, -h * 0.08]; // nothing bright beside the subject: the light comes from over the frame's top edge, above its brightest part
    }
    // light only where the picture is light: a dark subject blocks it
    const sg = 2 * (h * (0.05 + 0.08 * L)) ** 2, lo = t0 * 0.45, hi = t0 * 0.9 + 0.03, lit = new Float32Array(n);
    for (let j = 0, k = 0; j < h; j++) for (let i = 0; i < w; i++, k++) lit[k] = (Bp[k] * 0.9 + Math.exp(-((i + 0.5 - px) ** 2 + (j + 0.5 - py) ** 2) / sg) * 0.35) * smooth(lo, hi, Ls[k]);
    Object.assign(out, { lit, px, py, Ms });
  } else if (mode === "bokeh") out.bokeh = bokehOf(Bp, w, h, L, seed);
  // the anamorphic streak through the hottest lights (in Streaks the kind itself carries it; Bloom has none)
  if (!bm) {
    const B1 = blur3(Bp, w, h, r1);
    for (let k = 0; k < n; k++) B1[k] *= B1[k];
    out.St = rowGlow(B1, w, h, w * (0.12 + 0.3 * L));
  }
  return out;
}

const kept: Kept<Shapes> = new WeakMap();
/** A field the mode never reads, as a 1 × 1 stand-in. */
const NONE = new Float32Array(1);

const light: Effect = {
  shaders: [RAYS, GLINTS, CELLS, LIGHT, ...TONED_SHADERS],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values, seed } = input, mode = choice(values, "mode"), bm = mode === "bloom";
    const amount = num(values, "amount"), L = num(values, "length"), tn = TINTS[choice(values, "tint")] ?? TINTS.warm;
    const h = Math.min(H, 360), w = Math.max(8, Math.round((W * h) / H)), D = readGrid(gpu, input.source, w, h);
    const key = `${W}x${H}|${mode}|${num(values, "thresh")}|${L}|${choice(values, "aim")}|${num(values, "cx")}|${num(values, "cy")}|${seed}`;
    const { mean, P, lit, px, py, Ms, bokeh, St } = keptFor(kept, D, key, () => shapesOf(gpu, input, D, w, h));
    const fmt = gpu.float, pass = gpu.uploadKept(w, h, "rgba32f", P), r1 = Math.max(1, Math.round(h * 0.01)), r2 = Math.max(1, Math.round(h * 0.04)), r3 = Math.max(1, Math.round(h * 0.07));
    // the halos and shapes hang on the kept shapes and the settings below, not on Amount or Tint: kept on the GPU too
    const keep = (tag: string, make: () => Surface) => gpu.kept(P, `${w}x${h}|${fmt}|${tag}`, make), none = () => gpu.uploadKept(1, 1, "r32f", NONE);
    const c1 = keep(`c1|${r1}`, () => blurOnGpu(gpu, pass, r1, fmt)), c2 = keep(`c2|${r2}`, () => blurOnGpu(gpu, pass, r2, fmt));
    // Bloom's halos: the wide one per channel at its own width (red widest, blue tightest), and a wider warm ring, both widened by Length
    const dp = bm ? Math.min(1, Math.max(0, num(values, "disperse"))) : 0, big = 1 + 0.6 * L;
    const m = DISPERSION.widths(dp).map((v) => v * big), radii = (k: number) => [...m.map((v) => Math.max(1, Math.round(h * k * v))), r3] as [number, number, number, number];
    const r4 = bm ? radii(0.07) : r3, h3 = keep(`h3|${r2}|${r4}`, () => blurOnGpu(gpu, c2, r4, fmt)), h4 = bm ? keep(`h4|${r2}|${r4}|${radii(0.06)}`, () => blurOnGpu(gpu, h3, radii(0.06), fmt)) : null;
    const g3 = bm ? DISPERSION.wideGain(dp) : [1, 1, 1], w4 = bm ? DISPERSION.ringWeight(dp).map((v) => v + 0.05) : [0, 0, 0];
    // the shapes
    let G: Surface;
    if (lit) {
      G = keep(`rays|${px}|${py}|${L}|${seed}`, () => {
        const litPass = gpu.uploadKept(w, h, "r32f", lit), raw = gpu.target(w, h, gpu.floatOne);
        gpu.draw(RAYS, raw, { u_pass: litPass, u_noise: gpu.noise, u_src: [px, py], u_dec: 0.935 + L * 0.055, u_reach: 0.35 + L * 0.65, u_seed: seed });
        const rays = boxBlur(gpu, raw, 1, 1);
        gpu.release(litPass, raw);
        return rays;
      });
    } else if (mode === "star" || mode === "streak") {
      const len = Math.round(h * (mode === "star" ? 0.04 + L * 0.12 : 0.15 + L * 0.6));
      G = keep(`glints|${mode}|${len}`, () => {
        const raw = gpu.target(w, h, gpu.floatOne);
        gpu.draw(GLINTS, raw, { u_pass: pass, u_star: mode === "star" ? 1 : 0, u_len: len });
        const glints = boxBlur(gpu, raw, 1, 1);
        gpu.release(raw);
        return glints;
      });
    } else if (bokeh) G = gpu.uploadKept(w, h, "r32f", bokeh);
    else G = none(); // Bloom: no shapes, the halo is the whole of it
    const sk = bm ? 0 : mode === "streak" ? 9 : 4, aimed = Ms !== null;
    const streak = St ? gpu.uploadKept(w, h, "r32f", St) : none(), subject = Ms ? gpu.uploadKept(w, h, "r32f", Ms) : none(), cells = gpu.target(w, h);
    gpu.draw(CELLS, cells, {
      u_g: G,
      u_c1: c1,
      u_c2: c2,
      u_h3: h3,
      u_h4: h4 ?? h3,
      u_st: streak,
      u_ms: subject,
      u_shapes: !bm,
      u_ring: h4 !== null,
      u_tint: tn,
      u_streakTint: [0.62, 0.8, 1].map((v, c) => v * 0.6 + tn[c] * 0.4),
      u_g3: g3,
      u_w4: w4,
      u_a: amount * 2.4,
      u_bl: amount * (bm ? 1.8 : 0.55),
      u_b2: bm ? 0.5 : 0.4,
      u_sk: sk * amount,
      u_cap: aimed ? 0.45 : 0, // the rays, glow and streak over the subject held to 55%
      u_dither: bm ? 1 : 0,
    });
    gpu.release(pass, c1, c2, h3, G, streak, subject);
    if (h4) gpu.release(h4);
    // a light picture is stopped down a little first, as a camera does against the sun, so the shafts still read on a white wall
    const dim = amount * 0.32 * smooth(0.3, 0.75, mean), pic = tonedPicture(gpu, input), out = gpu.target(input.size.width, input.size.height);
    gpu.draw(LIGHT, out, { u_pic: pic, u_cells: cells, u_keep: dim > 0 ? Math.round(255 * (1 - dim)) / 255 : 1 });
    gpu.release(pic, cells);
    return out;
  },
};

export default light;
