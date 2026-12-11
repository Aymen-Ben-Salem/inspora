import { type Effect, type EffectInput, num } from "../engine/effect";
import type { Gpu, Surface } from "../engine/gpu/gpu";
import { blur3 } from "../engine/gpu/passes";
import { kthSmallest, smooth, steadyTone } from "../engine/grid";
import { readGrid } from "../engine/helpers/read";
import { TONED_SHADERS, tonedPicture } from "../engine/helpers/toned";
import { mulberry32, valueNoise } from "../engine/random";

// Luminous fog: drifting banks of glowing fog. Where they pass, the picture smokes away into a soft airbrushed haze
// (a blur that deepens with the fog, pulled a little along the flow, so shapes stream out on one side), lifts into a
// wide pale veil of its own light, and its lights bloom in lumpy clouds; everywhere else it stays sharp. A noise churned
// by a second noise decides where the fog lies (Cover); Drift moves it. Ported from his `drawLumFogFix_fog` (effects.js
// at dd71277, his Nov 29 fix). The fog's fields are worked out on his coarse grid on the CPU; the blur levels, the
// smoke, the veil and the glow on the GPU at his working size, about 540 rows; the mix with the sharp frame at the size
// drawn. A draft is laid out on the full render's working copy, so it shows the same fog.

/** sRGB decode and encode, exact, as his LIN table and the SRGB table he wrote the frame through. */
const SRGB_GLSL = `
float linOf(float c) { c /= 255.0; return c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4); }
vec3 linOf(vec3 c) { return vec3(linOf(c.r), linOf(c.g), linOf(c.b)); }
float srgbOut(float e) {
  float v = clamp(floor(e * 4096.0), 0.0, 4096.0) / 4096.0;
  return roundEven(clamp(255.0 * (v <= 0.0031308 ? 12.92 * v : 1.055 * pow(v, 1.0 / 2.4) - 0.055) + 0.5, 0.0, 255.0));
}
`;

// a coarse field read between its cells (cell corners at whole cells), and the working copy read between its pixels
const READS = `
uniform float u_cell;
vec4 fld(sampler2D g, vec2 X) {
  vec2 n = vec2(textureSize(g, 0));
  return bilin(g, clamp(X / u_cell, vec2(0.0), n - 1.001) + 0.5);
}
vec4 rd(sampler2D g, vec2 X) {
  vec2 n = vec2(textureSize(g, 0));
  return bilin(g, clamp(X, vec2(0.0), n - 1.001) + 0.5);
}
`;

// The lights for the glow: each channel in linear light, kept where the light stands out from most of the frame
const LIGHTS = `
${SRGB_GLSL}
uniform sampler2D u_small;
uniform float u_thr;
void main() {
  vec3 c = floor(texelFetch(u_small, ivec2(gl_FragCoord.xy), 0).rgb * 255.0 + 0.5);
  float t = clamp((dot(c, LUMA) / 255.0 - u_thr) / max(0.08, 0.98 - u_thr), 0.0, 1.0);
  o_col = vec4(linOf(c) * t * t * (3.0 - 2.0 * t), 1.0);
}`;

// The smoke: the blur level the fog's depth asks for, read at four points back along the flow (a soft tail, the head
// sharper), squared back to about linear light; its alpha the fog itself
const SMOKE = `
uniform sampler2D u_f; // the fog, the flow across and down, the glow's lumps
uniform sampler2D u_l0;
uniform sampler2D u_l1;
uniform sampler2D u_l2;
uniform sampler2D u_l3;
uniform float u_amt;
uniform float u_deep;
${READS}
vec3 level(int l, vec2 X) { return (l == 0 ? rd(u_l0, X) : l == 1 ? rd(u_l1, X) : l == 2 ? rd(u_l2, X) : rd(u_l3, X)).rgb; }
void main() {
  vec2 X = floor(gl_FragCoord.xy);
  vec4 f = fld(u_f, X);
  float m = f.x * u_amt;
  vec3 s = vec3(0.0);
  if (m > 0.004) {
    float lb = min(2.999, m * u_deep), fl = fract(lb);
    int l0 = int(lb);
    vec3 acc = vec3(0.0);
    for (int i = 0; i < 4; i++) {
      float t = float(i) / 3.0, tw = i == 0 ? 1.0 : i == 1 ? 0.75 : i == 2 ? 0.5 : 0.3;
      vec2 Y = X - f.yz * t;
      vec3 a = level(l0, Y);
      acc += tw * (a + (level(l0 + 1, Y) - a) * fl);
    }
    s = acc / 2.55;
    s *= s;
  }
  o_col = vec4(s, m);
}`;

// The veil: the scene's own colour, very wide, lifted toward the frame's light (up to 5x, so a dark lens under it does
// not stay a brown smudge), half desaturated
const VEIL = `
uniform sampler2D u_l3;
uniform float u_ll;
void main() {
  vec3 c = texelFetch(u_l3, ivec2(gl_FragCoord.xy), 0).rgb;
  c *= c;
  float yl = dot(c, LUMA) + 1e-4, f = min(5.0, max(1.0, u_ll * 0.8 / yl)), ye = min(1.0, yl * f);
  o_col = vec4(ye + (min(vec3(1.0), c * f) - ye) * 0.45, 1.0);
}`;

// The glow: the lights blurred wide and pushed down the flow; outside the fog only light that has spread off its source,
// in it the lights burn brighter; broken into lumps. Kept at a quarter, so it fits bytes on a device without floats.
const GLOW = `
uniform sampler2D u_f;
uniform sampler2D u_g0;
uniform sampler2D u_g1;
uniform sampler2D u_g2;
uniform float u_amt;
uniform float u_gk;
${READS}
void main() {
  vec2 X = floor(gl_FragCoord.xy);
  vec4 f = fld(u_f, X);
  float m = f.x * u_amt;
  vec2 Y = X - f.yz * 0.45;
  vec3 wide = 0.8 * rd(u_g0, Y).rgb + 0.45 * rd(u_g1, Y).rgb, sp = wide - 1.25 * texelFetch(u_g2, ivec2(X), 0).rgb;
  o_col = vec4((max(sp, 0.0) * (1.0 - m) + 0.75 * m * wide) * f.w * u_gk * 0.25, 1.0);
}`;

// The frame: sharp, smoked and veiled where the fog lies, the glow added, a faint mottle of the clouds over it, the
// lights rolled off softly past 0.85
const FOG = `
${SRGB_GLSL}
uniform sampler2D u_pic;
uniform sampler2D u_smoke;
uniform sampler2D u_veil;
uniform sampler2D u_glow;
uniform sampler2D u_hz;
uniform vec2 u_small;
uniform float u_amt;
uniform float u_hzK;
${READS}
void main() {
  vec2 X = (floor(gl_FragCoord.xy) + 0.5) * u_small / u_size - 0.5;
  vec4 sm = rd(u_smoke, X);
  float m = sm.a, hz = 1.0 + 0.14 * u_amt * (fld(u_hz, X).x - 0.5) * (0.4 + 0.6 * m);
  vec3 p = linOf(floor(texelFetch(u_pic, ivec2(gl_FragCoord.xy), 0).rgb * 255.0 + 0.5)), b = p;
  if (m > 0.004) {
    b = p + (sm.rgb - p) * m;
    b += (rd(u_veil, X).rgb - b) * pow(m, 1.2) * u_hzK;
  }
  vec3 v = (b + rd(u_glow, X).rgb * 4.0) * hz, e = mix(v, 0.85 + 0.15 * (1.0 - exp(-(v - 0.85) / 0.15)), step(0.85, v));
  o_col = vec4(srgbOut(e.r), srgbOut(e.g), srgbOut(e.b), 255.0) / 255.0;
}`;

/** His fbm: octaves of the value noise, each twice as fine and half as strong, offset by `o`. */
function fbm(px: number, py: number, oct: number, o: number): number {
  let v = 0, a = 1, t = 0, f = 1;
  for (let k = 0; k < oct; k++) {
    v += a * valueNoise(px * f + o + k * 13.7, py * f + o * 0.7 + k * 7.3);
    t += a;
    a *= 0.5;
    f *= 2.03;
  }
  return v / t;
}

type Drift = { angle: number; size: number; drift: number; cover: number; smoke: number; seed: number };

/**
 * The fog's noise on the coarse grid (gw × gh cells of `cell` working pixels, h the working copy's height), which only
 * its angle, size, drift and seed move: the banks' depth and its spread, the flow's way (cos, sin), the lumps and the
 * mottle. Kept, so a drag of Amount, Cover, Smoke or Shine draws from it.
 */
type Noise = { D: Float32Array; T: Float32Array; cosA: Float64Array; sinA: Float64Array; mottle: Float32Array; lo: number; hi: number; flows: Map<string, Float32Array> };

function fogNoise(gw: number, gh: number, cell: number, h: number, s: Omit<Drift, "cover" | "smoke">): Noise {
  const gn = gw * gh, so = mulberry32(s.seed * 97 + 5)() * 40, A = (s.angle * Math.PI) / 180, dx = Math.cos(A), dy = Math.sin(A), F = 1 / (0.22 + 0.7 * s.size), dr = s.drift * 6;
  const D = new Float32Array(gn), AN = new Float32Array(gn), T = new Float32Array(gn), mottle = new Float32Array(gn * 4);
  for (let j = 0; j < gh; j++) {
    for (let i = 0; i < gw; i++) {
      const fx = (i * cell) / h, fy = (j * cell) / h, k = j * gw + i;
      const px = fx * F - dx * dr + so, py = fy * F - dy * dr + so; // the bank slides with the wind…
      const wx = fbm(px * 0.8 + dr * 0.35, py * 0.8, 3, 31), wy = fbm(px * 0.8, py * 0.8 - dr * 0.35, 3, 57); // …and churns as it goes
      const ux = px + 1.1 * (wx - 0.5), uy = py + 1.1 * (wy - 0.5);
      D[k] = fbm(ux, uy, 5, 3);
      AN[k] = A + (fbm(ux * 0.9 + 4.1, uy * 0.9, 3, 91) - 0.5) * 2.6;
      T[k] = fbm(fx * 18 + so - dx * dr * 3, fy * 18 - dy * dr * 3, 3, 17);
      mottle[k * 4] = fbm(ux * 2.6, uy * 2.6, 3, 71);
    }
  }
  const cosA = new Float64Array(gn), sinA = new Float64Array(gn);
  for (let k = 0; k < gn; k++) {
    cosA[k] = Math.cos(AN[k]);
    sinA[k] = Math.sin(AN[k]);
  }
  return { D, T, cosA, sinA, mottle, lo: kthSmallest(D.slice(), (gn * 0.04) | 0), hi: kthSmallest(D.slice(), (gn * 0.96) | 0), flows: new Map() };
}

/** The fog (soft-edged banks), its flow across and down, and the glow's lumps, four a cell, from the noise. */
function fogFlow({ D, T, cosA, sinA, lo, hi }: Noise, cover: number, smoke: number, h: number): Float32Array {
  const gn = D.length, c0 = 1.2 - 1.4 * cover, Lmax = (0.012 + 0.08 * smoke) * h, flow = new Float32Array(gn * 4);
  for (let k = 0; k < gn; k++) {
    const m = smooth(c0 - 0.24, c0 + 0.2, (D[k] - lo) / Math.max(1e-4, hi - lo)), len = Lmax * m * (0.6 + 0.8 * T[k]); // soft bank edges: a hard rim reads as a pasted cloud
    flow[k * 4] = m;
    flow[k * 4 + 1] = cosA[k] * len;
    flow[k * 4 + 2] = sinA[k] * len;
    flow[k * 4 + 3] = 0.5 + 0.95 * smooth(0.25, 0.78, T[k]);
  }
  return flow;
}

/** The fog's fields on the coarse grid: the flow (fogFlow) and the mottle, one a cell. */
export function fogFields(gw: number, gh: number, cell: number, h: number, s: Drift): { flow: Float32Array; mottle: Float32Array } {
  const noise = fogNoise(gw, gh, cell, h, s);
  return { flow: fogFlow(noise, s.cover, s.smoke, h), mottle: noise.mottle };
}

/** fogFlow, the last two kept on the noise: a drag of Amount or Shine uploads the same flow (gpu.uploadKept). */
function keptFlow(noise: Noise, cover: number, smoke: number, h: number): Float32Array {
  const key = `${cover}|${smoke}|${h}`;
  let flow = noise.flows.get(key);
  if (flow) noise.flows.delete(key);
  else flow = fogFlow(noise, cover, smoke, h);
  noise.flows.set(key, flow);
  if (noise.flows.size > 2) noise.flows.delete(noise.flows.keys().next().value!);
  return flow;
}

const noises = new Map<string, Noise>(); // the last two: a drag of Amount, Cover, Smoke or Shine works from the same noise
function keptNoise(gw: number, gh: number, cell: number, h: number, s: Omit<Drift, "cover" | "smoke">): Noise {
  const key = `${gw}x${gh}|${cell}|${h}|${s.angle}|${s.size}|${s.drift}|${s.seed}`;
  let found = noises.get(key);
  if (found) noises.delete(key);
  else found = fogNoise(gw, gh, cell, h, s);
  noises.set(key, found);
  if (noises.size > 2) noises.delete(noises.keys().next().value!);
  return found;
}

/** The 92nd percentile of the toned working copy's light, 0..255 (his p80): where the lights start. */
function lightLevel(grid: Uint8Array, tone: EffectInput["tone"]): number {
  const lut = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    const v = (i - 128) * tone.contrast + 128 + tone.light * 255;
    lut[i] = Math.round(Math.max(0, Math.min(255, tone.invert ? 255 - v : v)));
  }
  const n = grid.length / 4, hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) hist[(0.2126 * lut[grid[i * 4]] + 0.7152 * lut[grid[i * 4 + 1]] + 0.0722 * lut[grid[i * 4 + 2]]) | 0]++;
  let p = 0;
  for (let c = 0; p < 255 && (c += hist[p]) < n * 0.92; ) p++;
  return p;
}

const linear = (i: number) => (i / 255 <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4);

/** `src` blurred by three boxes of radius r into a new float surface; under 1, a plain float copy. */
function blurred(gpu: Gpu, src: Surface, r: number): Surface {
  return blur3(gpu, src, Math.max(0, r), gpu.float);
}

const fog: Effect = {
  shaders: [LIGHTS, SMOKE, VEIL, GLOW, FOG, ...TONED_SHADERS],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values, seed } = input, tone = steadyTone(input.tone), amt = num(values, "amount"), smokeK = num(values, "smoke");
    // the working copy: about 540 rows, laid out on the full render
    const q = Math.max(1, H / 540), w = Math.max(2, Math.round(W / q)), h = Math.max(2, Math.round(H / q)), grid = readGrid(gpu, input.source, w, h);
    const p80 = lightLevel(grid, tone), thr = Math.min(0.9, Math.max(0.3, p80 / 255 + 0.05)); // the lights stand out from most of the frame: white type on blue, not a pale ground
    // the smoke's levels, the glow's blurs and the veil hang on the picture and its tone alone: kept on the GPU, so a
    // drag of any setting draws from them (the working copy and its lights are drawn only when one is missing)
    const keep = (tag: string, make: () => Surface) => gpu.kept(grid, `${w}x${h}|${tone.contrast}|${tone.light}|${tone.invert}|${gpu.float}|${tag}`, make);
    let small: Surface | null = null, lights: Surface | null = null;
    const smallOf = () => (small ??= tonedPicture(gpu, { ...input, tone }, w, h));
    const lightsOf = () => {
      if (!lights) gpu.draw(LIGHTS, (lights = gpu.target(w, h, gpu.float)), { u_small: smallOf(), u_thr: thr });
      return lights;
    };
    // the smoke's blur levels, in gamma space, each blurring the last further (sigma adds in squares)
    const RAD = [0.003, 0.016, 0.036, 0.075].map((v) => Math.round(v * h)), levels: Surface[] = [];
    let prev = smallOf, pr = 0;
    for (const [i, r] of RAD.entries()) {
      const from = prev, by = Math.round(Math.sqrt(Math.max(0, r ** 2 - pr ** 2))), level = keep(`level ${i}|${RAD.slice(0, i + 1)}`, () => blurred(gpu, from(), by));
      prev = () => level;
      pr = r;
      levels.push(level);
    }
    const g0 = keep(`g0|${thr}`, () => blurred(gpu, lightsOf(), Math.round(0.02 * h))), g1 = keep(`g1|${thr}`, () => blurred(gpu, g0, Math.round(0.045 * h)));
    const g2 = keep(`g2|${thr}|${RAD[0]}`, () => blurred(gpu, lightsOf(), Math.max(1, RAD[0])));
    gpu.release(small, lights);
    // the fog's fields on the coarse grid
    const cell = Math.max(1, h / 180), gw = Math.ceil(w / cell) + 2, gh = Math.ceil(h / cell) + 2;
    const noise = keptNoise(gw, gh, cell, h, { angle: num(values, "angle"), size: num(values, "size"), drift: num(values, "drift"), seed });
    const flow = gpu.uploadKept(gw, gh, "rgba32f", keptFlow(noise, num(values, "cover"), smokeK, h)), mottle = gpu.uploadKept(gw, gh, "rgba32f", noise.mottle);
    const smoke = gpu.target(w, h, gpu.float), glow = gpu.target(w, h, gpu.float);
    gpu.draw(SMOKE, smoke, { u_f: flow, u_l0: levels[0], u_l1: levels[1], u_l2: levels[2], u_l3: levels[3], u_amt: amt, u_deep: (0.35 + 0.65 * smokeK) * 2.6, u_cell: cell });
    const veil = keep(`veil|${RAD}|${p80}`, () => { // the frame's light level: fog over a night scene stays dim, over a day scene it is a pale veil
      const v = gpu.target(w, h, gpu.float);
      gpu.draw(VEIL, v, { u_l3: levels[3], u_ll: linear(Math.min(255, p80)) });
      return v;
    });
    gpu.draw(GLOW, glow, { u_f: flow, u_g0: g0, u_g1: g1, u_g2: g2, u_amt: amt, u_gk: num(values, "shine") * 2.4, u_cell: cell });
    gpu.release(...levels, g0, g1, g2, flow);
    const pic = tonedPicture(gpu, input), out = gpu.target(input.size.width, input.size.height);
    gpu.draw(FOG, out, { u_pic: pic, u_smoke: smoke, u_veil: veil, u_glow: glow, u_hz: mottle, u_small: [w, h], u_amt: amt, u_hzK: 0.7 * amt, u_cell: cell });
    gpu.release(pic, smoke, veil, glow, mottle);
    return out;
  },
};

export default fog;
