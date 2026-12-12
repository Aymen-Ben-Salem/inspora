import { choice, type Effect, num } from "../engine/effect";
import { sample } from "../engine/gpu/passes";
import { blur3, clamp01, steadyTone } from "../engine/grid";
import { FILM_STEPS, filmSurface } from "../engine/helpers/film";
import { type Kept, keptFor } from "../engine/helpers/kept";
import { readGrid } from "../engine/helpers/read";

// Chrome: the picture melted into polished metal. Its light, blurred by Melt (a fine and a wide blur, so small marks
// round off and large forms swell) and tilted by Depth, becomes a relief that reflects a photo studio: a grey sweep,
// darker toward the floor, two tall softbox strips at the sides and a long one overhead, so every curve carries crisp
// highlight streaks. The picture's own light sets how much of the studio a part reflects, Fresnel brightens the steep
// edges with red and blue parting a little there, the metal tints it (Holo takes a thin film's colour from the slope
// and height), and Keep colour brings the picture's hue back at the metal's brightness. Ported from his `drawChrome`
// as his Nov 29 fix left it (effects.js at dd71277): the light stretched by percentiles without a halo, and busy
// texture (foliage, grass, hair) flattened by how busy it is, so only shapes the eye reads as objects swell.

const METALS: Record<string, readonly [number, number, number]> = { silver: [0.96, 0.97, 1], gold: [1, 0.76, 0.38], copper: [1, 0.58, 0.42], black: [0.42, 0.44, 0.5], holo: [1, 1, 1] };

const METAL = `
uniform sampler2D u_relief; // a grid cell's height, its light (softened a little), and the height's slope across and down
uniform sampler2D u_pic; // the picture at the size drawn, untoned (Keep colour)
uniform sampler2D u_film; // the thin film's colour by path (engine/helpers/film.ts)
uniform vec2 u_full;
uniform vec2 u_grid;
uniform float u_dk; // Depth: the slope's scale
uniform float u_keep;
uniform vec3 u_metal; // the metal's colour, squared
uniform bool u_holo;
float box(float v, float a, float b, float e) { return smooth01(a - e, a + e, v) * (1.0 - smooth01(b - e, b + e, v)); } // 1 inside a..b, soft by e
// the studio along the reflected ray (up is -y), in linear light: the sweep, then the softboxes
float env(float rx, float ry) {
  float e = 0.09 + 0.6 * smooth01(0.25, -0.8, ry) + 0.12 * smooth01(0.3, 0.9, ry) - 0.05 * exp(-pow((ry - 0.16) / 0.07, 2.0));
  return e + 1.7 * box(rx, -0.6, -0.42, 0.06) * box(ry, -0.85, 0.3, 0.14) + 1.0 * box(rx, 0.42, 0.54, 0.05) * box(ry, -0.6, 0.25, 0.1) + 1.3 * box(ry, -0.72, -0.58, 0.06) * box(rx, -0.25, 0.25, 0.14);
}
vec3 lin(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 srgb(vec3 v) { v = clamp(v, 0.0, 1.0); return mix(v * 12.92, 1.055 * pow(v, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, v)); }
void main() {
  vec2 p = gl_FragCoord.xy * u_full / u_size; // the point of the full render this pixel stands for
  vec4 f = bilin(u_relief, p * u_grid / u_full);
  float hv = f.x, ld = f.y, gx = f.z * u_dk, gy = f.w * u_dk;
  float nz = 1.0 / sqrt(1.0 + gx * gx + gy * gy), nx = -gx * nz, ny = -gy * nz, rx = 2.0 * nz * nx, ry = 2.0 * nz * ny - (hv - 0.5) * 0.35;
  float c5 = pow(1.0 - nz, 5.0), sp = 0.045 * (1.0 - nz), lit = 0.12 + 0.88 * pow(0.35 * hv + 0.65 * ld, 1.15);
  vec3 e = vec3(env(rx + sp, ry), env(rx, ry), env(rx - sp, ry)) * lit, m = u_metal;
  if (u_holo) m = 0.25 + 0.75 * texelFetch(u_film, ivec2(clamp(int((420.0 + 520.0 * (1.0 - hv) + 700.0 * (1.0 - nz)) / 2.0), 0, ${FILM_STEPS - 1}), 0), 0).rgb * 0.8;
  vec3 c = e * (m + (1.0 - m) * c5);
  if (u_keep > 0.0) { // the picture's hue at the metal's brightness: rgb over its own luminance, so a dark picture tints, never blackens
    vec3 q = lin(texelFetch(u_pic, ivec2(gl_FragCoord.xy), 0).rgb);
    float y = dot(q, LUMA) + 0.01;
    c *= 1.0 - u_keep + u_keep * pow(min(vec3(2.2), (q + 0.004) / y), vec3(0.7));
  }
  o_col = vec4(srgb(c), 1.0);
}`;

/** The relief and its light on the grid, four numbers a cell (height, softened light, slope across, slope down). */
type Relief = Float32Array;
/** What the relief takes from the picture and its tone, whatever Melt is: its light, that softened, and how much fine form each part keeps. */
type Lit = { L: Float32Array; sm: Float32Array; fine: Float32Array };
const lits: Kept<Lit> = new WeakMap();
const reliefs: Kept<Relief> = new WeakMap();

/**
 * The picture's side of the relief (his Nov 29 `drawChrome`): the light stretched between its 1st and 99th percentiles
 * (never more than a 0.2 span), toned; and how busy each part is (fine texture over little large form), as the share
 * of the fine blur its height keeps.
 */
export function litOf(grid: Uint8Array, cols: number, rows: number, tone: { contrast: number; light: number }): Lit {
  const n = cols * rows, L = new Float32Array(n), hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) {
    const l = (0.2126 * grid[i * 4] + 0.7152 * grid[i * 4 + 1] + 0.0722 * grid[i * 4 + 2]) / 255;
    L[i] = l;
    hist[Math.min(255, (l * 255) | 0)]++;
  }
  let lo = 0, hi = 255;
  for (let c = 0; lo < 255 && (c += hist[lo]) < n * 0.01; ) lo++;
  for (let c = 0; hi > 0 && (c += hist[hi]) < n * 0.01; ) hi--;
  const span = Math.max(0.2, (hi - lo) / 255), from = Math.min(lo / 255, 1 - span);
  for (let i = 0; i < n; i++) L[i] = clamp01((clamp01((L[i] - from) / span) - 0.5) * tone.contrast + 0.5 + tone.light);
  // busy texture: the local mean of |L - a small blur|, against that of the large forms under it
  const sm = blur3(L, cols, rows, Math.max(1, Math.round(rows * 0.006))), sm2 = blur3(L, cols, rows, Math.max(1, Math.round(rows * 0.03))), hf = new Float32Array(n), lf = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    hf[i] = Math.abs(L[i] - sm[i]);
    lf[i] = Math.abs(sm[i] - sm2[i]);
  }
  const rb = Math.max(1, Math.round(rows * 0.02)), E = blur3(hf, cols, rows, rb), Ec = blur3(lf, cols, rows, rb), fine = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const busy = clamp01((E[i] / (Ec[i] + 0.015) - 0.35) / 0.5) * clamp01((E[i] - 0.015) / 0.03);
    fine[i] = 0.35 * (1 - busy); // fine forms only where the picture is calm
  }
  return { L, sm, fine };
}

/**
 * The relief for Melt: the height, a fine and a wide blur of the light (by Melt) mixed toward the wide one where the
 * picture is busy. Its slope is the height's central difference, before Depth.
 */
export function reliefOf({ L, sm, fine }: Lit, cols: number, rows: number, melt: number): Relief {
  const n = cols * rows, r0 = Math.max(1, Math.round(rows * (0.006 + melt * 0.02))), A = blur3(L, cols, rows, r0), B = blur3(L, cols, rows, Math.round(r0 * 2 + rows * 0.02)), h = A;
  for (let i = 0; i < n; i++) h[i] = fine[i] * A[i] + (1 - fine[i]) * B[i];
  const out = new Float32Array(n * 4);
  for (let j = 0, q = 0; j < rows; j++)
    for (let i = 0; i < cols; i++, q++) {
      out[q * 4] = h[q];
      out[q * 4 + 1] = sm[q];
      out[q * 4 + 2] = (h[i < cols - 1 ? q + 1 : q] - h[i > 0 ? q - 1 : q]) * 0.5;
      out[q * 4 + 3] = (h[j < rows - 1 ? q + cols : q] - h[j > 0 ? q - cols : q]) * 0.5;
    }
  return out;
}

const chrome: Effect = {
  shaders: [METAL],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values } = input, tone = steadyTone(input.tone);
    const rows = Math.max(1, Math.min(Math.round(H), 600)), cols = Math.max(4, Math.round((W * rows) / H)), melt = num(values, "melt"), keep = num(values, "keep");
    const metal = METALS[choice(values, "metal")] ?? METALS.silver, holo = choice(values, "metal") === "holo";
    const grid = readGrid(gpu, input.source, cols, rows);
    const lit = keptFor(lits, grid, `${tone.contrast}|${tone.light}`, () => litOf(grid, cols, rows, tone), 2);
    const relief = keptFor(reliefs, grid, `${tone.contrast}|${tone.light}|${melt}`, () => reliefOf(lit, cols, rows, melt));
    const { width: w, height: h } = input.size, field = gpu.uploadKept(cols, rows, "rgba32f", relief), film = filmSurface(gpu);
    const pic = keep > 0 ? sample(gpu, input.source, w, h) : film, out = gpu.target(w, h);
    gpu.draw(METAL, out, {
      u_relief: field,
      u_pic: pic,
      u_film: film,
      u_full: [W, H],
      u_grid: [cols, rows],
      u_dk: rows * (0.015 + num(values, "depth") * 0.11),
      u_keep: keep,
      u_metal: metal.map((v) => v * v),
      u_holo: holo,
    });
    gpu.release(field, film);
    if (pic !== film) gpu.release(pic);
    return out;
  },
};

export default chrome;
