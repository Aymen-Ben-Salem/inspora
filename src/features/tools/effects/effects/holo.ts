import { choice, type Effect, num } from "../engine/effect";
import type { Gpu, Surface } from "../engine/gpu/gpu";
import { blur3, steadyTone } from "../engine/grid";
import { averagedMain } from "../engine/helpers/averaged";
import { FILM_STEPS, filmSurface } from "../engine/helpers/film";
import { type Kept, keptFor } from "../engine/helpers/kept";
import { LINEAR } from "../engine/helpers/oklab";
import { fieldOf, readGrid } from "../engine/helpers/read";
import { TONED_SHADERS, tonedPicture } from "../engine/helpers/toned";
import { mulberry32, valueNoise } from "../engine/random";

// Holo: a holographic foil over the picture, as on a rare trading card. Ported from his `drawHolo` as his Nov 29 fix
// left it (effects.js at dd71277), with his two later kinds.
//
// Smooth, Lines, Cracked ice and Strips: the foil is a thin film whose thickness follows the picture's light (the
// lights thinnest, in the vivid first orders), with a slow drift of its own so a flat wall still shows bands, seen
// against a gentle relief so the colour shifts with Tilt; Lines adds a fine grating, Cracked ice a step per shard,
// Strips a step per lenticular strip. The foil takes the picture's shading in linear light and shows where Where lets
// it, strongest on the slopes; Lights follows this picture's own light (its percentiles), and every surface keeps a
// little foil, as a real card does.
//
// Thin film: the card is a flag in a slow ripple seen from in front, the
// film's thickness drifting across it; its chroma alone is added to the picture, a few levels of 255, more where the
// ripple turns the card away. Oil slick (his own): a film of oil on dark water, its thickness a swirled noise, clean
// water below a level and a real slick's rim at each edge, its reflection added in linear light over the picture.
//
// Sparkle puts stars where the picture is lightest (this picture's brightest few per cent), the same ones every time.

const KINDS = ["smooth", "lines", "ice", "strips", "film", "oil"];
const WHERE = ["light", "all", "dark"];

const FOIL = `
uniform sampler2D u_pic; // the toned picture at the size drawn
uniform sampler2D u_relief; // the foil's height and its slope across and down, on a grid
uniform sampler2D u_oil; // Oil slick's thickness, 0..1, on a grid of its own
uniform sampler2D u_film; // the thin film's muted colours (engine/helpers/film.ts)
uniform sampler2D u_raw; // and its raw ones
uniform sampler2D u_noise;
uniform vec2 u_full;
uniform vec2 u_grid;
uniform vec2 u_ogrid;
uniform int u_kind;
uniform int u_where;
uniform vec3 u_lights; // Lights' low and high thresholds and the foil every surface keeps (linear light)
uniform float u_tilt;
uniform float u_scale;
uniform float u_amount;
uniform int u_seed;
uniform vec3 u_phase; // Thin film: the ripple's phases
uniform vec4 u_drift; // the film's drift: its direction, cos and sin, and the noise's offset
vec3 lin(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 srgb(vec3 v) { v = clamp(v, 0.0, 1.0); return mix(v * 12.92, 1.055 * pow(v, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, v)); }
vec4 film(sampler2D t, float i) { return texelFetch(t, ivec2(clamp(int(i), 0, ${FILM_STEPS - 1}), 0), 0); }
vec3 thinFilm(vec2 at, vec3 D) {
  float m = max(u_full.x, u_full.y), T = 6.28318531, u = (at.x - u_full.x / 2.0) / m, v = (at.y - u_full.y / 2.0) / m;
  float a1 = T * (0.6 * u + 0.22 * v) + u_phase.x, a2 = T * (0.95 * u - 0.5 * v) + u_phase.y, a3 = T * (0.3 * u + 0.7 * v) + u_phase.z, f1 = 0.6 + u; // a flag: the first ripple grows away from the pole
  float z = 0.06 * sin(a1) * f1 + 0.025 * sin(a2) + 0.03 * sin(a3);
  float zu = 0.06 * (cos(a1) * T * 0.6 * f1 + sin(a1)) + 0.025 * cos(a2) * T * 0.95 + 0.03 * cos(a3) * T * 0.3;
  float zv = 0.06 * cos(a1) * T * 0.22 * f1 - 0.025 * cos(a2) * T * 0.5 + 0.03 * cos(a3) * T * 0.7;
  vec3 view = vec3(-u, -0.08 - v, 1.1 - z);
  float nn = 1.0 / sqrt(1.0 + zu * zu + zv * zv), ci = min(1.0, abs(dot(vec3(-zu, -zv, 1.0), view) * nn / length(view))), ct = sqrt(1.0 - (1.0 - ci * ci) / 1.96); // into the film by Snell, n 1.4
  float tf = (u * u_drift.x + v * u_drift.y) * 0.95 + 0.18 * (vnoise(u_noise, vec2(u, v) * 1.6 + u_drift.zw) - 0.5); // the film's own slow drift in thickness
  vec4 c = film(u_raw, (950.0 + u_tilt * 600.0 + (200.0 + u_scale * 600.0) * tf) * ct / 0.97 / 2.0);
  float l = dot(D, LUMA), mk = u_where == 1 ? 1.0 - 0.55 * l : u_where == 0 ? 0.25 + 0.75 * smooth01(0.1, 0.75, l) : (1.0 - l) * (1.0 - l) * 1.15;
  float w = u_amount * 24.0 / 1.7 * mk * (0.7 + 4.0 * (1.0 - ci)); // stronger where the card turns away
  return clamp(D + (c.rgb - c.a) * w / 255.0, 0.0, 1.0); // the film's chroma alone, in display values
}
vec3 oilSlick(vec2 at, vec3 D) {
  float t = bilin(u_oil, (at + 0.5) * u_ogrid / u_full).r, c0 = 0.62 - u_tilt * 0.6;
  float i2 = t > c0 ? min(${FILM_STEPS - 1}.0, floor(pow((t - c0) / max(0.2, 1.0 - c0), 0.55) * (900.0 + u_scale * 1200.0) / 2.0)) : 0.0;
  vec3 R = lin(D);
  float l = dot(R, LUMA), mk = u_where == 1 ? 1.0 : u_where == 0 ? smooth01(0.03, 0.45, l) : 1.0 - smooth01(0.02, 0.3, l), a = u_amount * 2.4 * mk;
  float keep = 1.0 - min(0.5, a * 0.045 * min(1.0, i2 / 60.0));
  return srgb(R * keep + a * 0.024 * film(u_raw, i2).rgb);
}
vec3 foil(vec2 at) {
  vec3 D = texelFetch(u_pic, ivec2(gl_FragCoord.xy), 0).rgb;
  if (u_kind == 4) return thinFilm(at, D);
  if (u_kind == 5) return oilSlick(at, D);
  float m = max(u_full.x, u_full.y);
  vec3 f = bilin(u_relief, (at + 0.5) * u_grid / u_full).rgb;
  float vx = (u_tilt - 0.5) * 0.9, vy = -0.35, vn = 1.0 / sqrt(1.0 + vx * vx + vy * vy);
  float nz = 1.0 / sqrt(1.0 + f.y * f.y + f.z * f.z), ct = min(1.0, abs(-f.y * nz * vx - f.z * nz * vy + nz) * vn); // the view against the slope
  float t = 420.0 + u_tilt * 700.0 + (350.0 + u_scale * 900.0) * (1.0 - f.x) + (at.x / m - 0.5) * 140.0 * u_tilt; // a little drift across the card, as a tilted foil has
  float cell = m * (0.02 + u_scale * 0.05);
  if (u_kind == 1) t += 90.0 * sin((at.x * cos(0.6) - at.y * sin(0.6)) / (m * 0.0026));
  else if (u_kind == 2) { // a step of thickness a shard
    vec2 c = at / cell, c0 = floor(c);
    float b1 = 9.0, hh = 0.0;
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
      ivec2 g = ivec2(c0) + ivec2(i, j);
      vec2 d = c - vec2(g) - vec2(ghash(g.x, g.y, 1 + u_seed), ghash(g.x, g.y, 2 + u_seed));
      float d2 = dot(d, d);
      if (d2 < b1) { b1 = d2; hh = ghash(g.x, g.y, 3 + u_seed); }
    }
    t += (hh - 0.5) * 260.0;
  } else if (u_kind == 3) { // a step a lenticular strip
    float q = at.x / (cell * 0.35);
    t += mod(floor(q), 5.0) * 55.0 + fract(q) * 70.0;
  }
  vec4 F = film(u_film, t * (0.86 + 0.14 * ct) / 2.0);
  vec3 R = lin(D);
  float l = dot(R, LUMA), mk = u_where == 1 ? 1.0 : u_where == 0 ? u_lights.z + (1.0 - u_lights.z) * smooth01(u_lights.x, u_lights.y, l) : 1.0 - smooth01(0.02, 0.3, l);
  float a = u_amount * mk, sheen = min(1.0, (1.0 - ct) * 2.5), w = min(1.0, a * (0.6 + sheen * 0.6));
  float sh = l * (0.82 + 0.3 * F.a) * (1.0 + sheen * 0.35) + sheen * a * 0.05; // the picture's light, brighter where the film is and on the slopes
  return srgb(R + (F.rgb * sh - R) * w);
}
${averagedMain("foil")}`;

/** The picture's grid toned as his `framePx` tones bytes, with this picture's light thresholds and the cells' light. */
type Lights = { readonly lo: number; readonly hi: number; readonly star: number; readonly dens: number; readonly light: Uint8Array };
const lightsKept: Kept<Lights> = new WeakMap();

/**
 * Lights' thresholds from the toned picture's percentiles (his `holoLights`): the high one its 90th in linear light
 * (0.04..0.45), the low one under its 20th; the stars' threshold under its 97th (0.3..0.6), and their density, fewer
 * when only a sliver of the picture is that light. `light` holds each cell's light, 0..255, for placing the stars.
 */
export function lightsOf(grid: Uint8Array, n: number, tone: { contrast: number; light: number; invert: boolean }): Lights {
  const lut = new Uint8ClampedArray(256), hist = new Uint32Array(256), light = new Uint8Array(n);
  for (let i = 0; i < 256; i++) {
    const v = (i - 128) * tone.contrast + 128 + tone.light * 255;
    lut[i] = tone.invert ? 255 - v : v;
  }
  for (let i = 0; i < n; i++) {
    const l = (0.2126 * lut[grid[i * 4]] + 0.7152 * lut[grid[i * 4 + 1]] + 0.0722 * lut[grid[i * 4 + 2]]) | 0;
    light[i] = l;
    hist[l]++;
  }
  const pct = (p: number) => {
    let c = 0;
    for (let v = 0; v < 256; v++) if ((c += hist[v]) >= n * p) return v;
    return 255;
  };
  const p20 = LINEAR[pct(0.2)], p90 = LINEAR[pct(0.9)], p97 = pct(0.97) / 255;
  const hi = Math.max(0.04, Math.min(0.45, p90)), lo = Math.min(0.03, p20 * 0.6, hi * 0.25), star = Math.max(0.3, Math.min(0.6, p97 - 0.04));
  let c = 0;
  for (let v = Math.ceil(star * 255); v < 256; v++) c += hist[v];
  return { lo, hi, star, dens: Math.min(1, Math.sqrt(c / n / 0.12)), light };
}

const reliefs: Kept<Float32Array> = new WeakMap();

/** The foil's relief on the grid: the picture's light, a fine and a wide blur mixed, with a slow drift of its own; its slope. */
export function reliefOf(grid: Uint8Array, cols: number, rows: number, seed: number): Float32Array {
  const n = cols * rows, L0 = fieldOf(grid, cols, rows), A = blur3(L0, cols, rows, Math.max(1, Math.round(rows * 0.008))), B = blur3(L0, cols, rows, Math.max(1, Math.round(rows * 0.04)));
  const h = new Float32Array(n), q = 2.6 / rows, kn = rows * 0.9, out = new Float32Array(n * 4);
  for (let j = 0, k = 0; j < rows; j++) for (let i = 0; i < cols; i++, k++) h[k] = 0.55 * A[k] + 0.45 * B[k] + 0.22 * (valueNoise(i * q + seed, j * q * 1.3) - 0.5);
  for (let j = 0, k = 0; j < rows; j++)
    for (let i = 0; i < cols; i++, k++) {
      out[k * 4] = h[k];
      out[k * 4 + 1] = (h[i < cols - 1 ? k + 1 : k] - h[i > 0 ? k - 1 : k]) * 0.5 * kn;
      out[k * 4 + 2] = (h[j < rows - 1 ? k + cols : k] - h[j > 0 ? k - cols : k]) * 0.5 * kn;
    }
  return out;
}

/** Oil slick's thickness on a grid, 0..1: noise warped twice by itself, from his sequence for the seed. Kept for the last few. */
const oils = new Map<string, Float32Array>();
export function oilOf(cols: number, rows: number, seed: number): Float32Array {
  const key = `${cols}x${rows}|${seed}`, kept = oils.get(key);
  if (kept) return kept;
  const r = mulberry32(seed * 977 + 13), th = new Float32Array(cols * rows), f = 2.0 / Math.max(cols, rows), ox = r() * 60, oy = r() * 60;
  const fbm = (x: number, y: number) => {
    let a = 0, w = 0.5;
    for (let o = 0; o < 4; o++) {
      a += w * valueNoise(x + o * 17.3, y + o * 9.1);
      x = x * 2.03 + 3.1;
      y = y * 2.03 - 1.7;
      w *= 0.5;
    }
    return a / 0.9375;
  };
  let lo = 1, hi = 0;
  for (let j = 0, k = 0; j < rows; j++)
    for (let i = 0; i < cols; i++, k++) {
      const x = i * f + ox, y = j * f + oy, q1 = fbm(x, y), q2 = fbm(x + 5.2, y + 1.3), w1 = fbm(x + 3 * q1 + 1.7, y + 3 * q2 + 9.2), w2 = fbm(x + 3 * q1 + 8.3, y + 3 * q2 + 2.8);
      const t = fbm(x + 2.6 * w1, y + 2.6 * w2);
      th[k] = t;
      if (t < lo) lo = t;
      if (t > hi) hi = t;
    }
  const ir = 1 / Math.max(1e-3, hi - lo);
  for (let k = 0; k < th.length; k++) th[k] = (th[k] - lo) * ir;
  oils.set(key, th);
  if (oils.size > 3) oils.delete(oils.keys().next().value!);
  return th;
}

/** What the kept star glow hangs on (gpu.kept). */
const GLOW = {};
const GLOW_SIDE = 64;

/** A star's glow: white, its alpha 0.9 at the centre falling to nothing at 0.6 of the half side, as his radial gradient. */
function glowSurface(gpu: Gpu): Surface {
  return gpu.kept(GLOW, "glow", () => {
    const s = GLOW_SIDE, data = new Uint8Array(s * s * 4).fill(255);
    for (let y = 0; y < s; y++)
      for (let x = 0; x < s; x++) data[(y * s + x) * 4 + 3] = Math.round(255 * 0.9 * Math.max(0, 1 - Math.hypot(x + 0.5 - s / 2, y + 0.5 - s / 2) / (0.6 * (s / 2))));
    return gpu.upload(s, s, "rgba8", data);
  });
}

/**
 * The stars (his `holoSparkle`): up to Sparkle × 140 of them for a 1.5-megapixel frame, at random points where the
 * picture is at least as light as the stars' threshold, each a soft glow and a thin cross. Glows as sprite marks and
 * crosses as stroke marks, in full-render pixels. Both are white laid on screen, so their order doesn't matter.
 */
export function starsOf(L: Lights, cols: number, rows: number, W: number, H: number, sparkle: number, seed: number): { glows: Float32Array; crosses: Float32Array } {
  const r = mulberry32(seed * 61 + 7), n = Math.round(sparkle * 140 * L.dens * Math.sqrt((W * H) / 1.5e6)), sz = Math.max(W, H) * 0.012, glows: number[] = [], crosses: number[] = [];
  for (let i = 0, tries = 0; i < n && tries < n * 20; tries++) {
    const sx = r() * W, sy = r() * H;
    if (L.light[Math.min(rows - 1, Math.floor((sy * rows) / H)) * cols + Math.min(cols - 1, Math.floor((sx * cols) / W))] / 255 < L.star) continue;
    i++;
    const z = sz * (0.4 + r() * r() * 1.6), w = Math.max(0.6, z * 0.06);
    glows.push(sx, sy, 2 * z, 2 * z, 0, 1, 255, 255, 255);
    crosses.push(sx - z, sy, sx + z, sy, w, 0.85, 255, 255, 255, sx, sy - z, sx, sy + z, w, 0.85, 255, 255, 255);
  }
  return { glows: Float32Array.from(glows), crosses: Float32Array.from(crosses) };
}

const holo: Effect = {
  shaders: [FOIL, ...TONED_SHADERS],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values, tone, seed } = input, kind = Math.max(0, KINDS.indexOf(choice(values, "pattern")));
    const rows = Math.max(1, Math.min(Math.round(H), 360)), cols = Math.max(4, Math.round((W * rows) / H)), grid = readGrid(gpu, input.source, cols, rows);
    const steady = steadyTone(tone), L = keptFor(lightsKept, grid, `${steady.contrast}|${steady.light}|${steady.invert}`, () => lightsOf(grid, cols * rows, steady));
    const pic = tonedPicture(gpu, input), filmMuted = filmSurface(gpu), raw = filmSurface(gpu, "raw");
    const relief = kind < 4 ? gpu.uploadKept(cols, rows, "rgba32f", keptFor(reliefs, grid, `${seed}`, () => reliefOf(grid, cols, rows, seed))) : null;
    const orows = Math.max(1, Math.min(Math.round(H), 420)), ocols = Math.max(4, Math.round((W * orows) / H));
    const oil = kind === 5 ? gpu.uploadKept(ocols, orows, "r32f", oilOf(ocols, orows, seed)) : null;
    // Thin film's ripple and drift, from his sequence for the seed
    const r = mulberry32(seed * 977 + 13), T = Math.PI * 2, phase = [r() * T, r() * T, r() * T], ga = Math.PI / 4 + Math.floor(r() * 4) * (Math.PI / 2) + (r() - 0.5) * 0.5;
    const drift = [Math.cos(ga), Math.sin(ga), r() * 50, r() * 50];
    const out = gpu.target(input.size.width, input.size.height);
    gpu.draw(FOIL, out, {
      u_pic: pic,
      u_relief: relief ?? filmMuted,
      u_oil: oil ?? filmMuted,
      u_film: filmMuted,
      u_raw: raw,
      u_noise: gpu.noise,
      u_full: [W, H],
      u_grid: [cols, rows],
      u_ogrid: [ocols, orows],
      u_kind: kind,
      u_where: Math.max(0, WHERE.indexOf(choice(values, "where"))),
      u_lights: [L.lo, L.hi, 0.14],
      u_tilt: num(values, "tilt"),
      u_scale: num(values, "scale"),
      u_amount: num(values, "amount"),
      u_seed: seed,
      u_phase: phase,
      u_drift: drift,
    });
    gpu.release(pic, filmMuted, raw);
    if (relief) gpu.release(relief);
    if (oil) gpu.release(oil);
    const sparkle = kind < 4 ? num(values, "sparkle") : 0; // Thin film and Oil slick hide Sparkle, so it can't draw there
    if (sparkle > 0) {
      const { glows, crosses } = starsOf(L, cols, rows, W, H, sparkle, seed), kx = input.size.width / W, ky = input.size.height / H, k = Math.min(kx, ky);
      for (let o = 0; o < glows.length; o += 9) {
        glows[o] *= kx;
        glows[o + 1] *= ky;
        glows[o + 2] *= kx;
        glows[o + 3] *= ky;
      }
      for (let o = 0; o < crosses.length; o += 9) {
        crosses[o] *= kx;
        crosses[o + 1] *= ky;
        crosses[o + 2] *= kx;
        crosses[o + 3] *= ky;
        crosses[o + 4] *= k;
      }
      const glow = glowSurface(gpu);
      gpu.marks(out, "sprites", glows, "over", { surface: glow, cell: [GLOW_SIDE, GLOW_SIDE], per: 1 });
      gpu.release(glow);
      gpu.marks(out, "strokes", crosses);
    }
    return out;
  },
};

export default holo;
