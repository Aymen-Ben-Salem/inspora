import type { Rgb } from "../engine/colour";
import { choice, type Effect, num } from "../engine/effect";
import { sample } from "../engine/gpu/passes";
import { blur, clamp01, smooth, toned } from "../engine/grid";
import { averagedMain } from "../engine/helpers/averaged";
import { FIELDS_GLSL } from "../engine/helpers/fields";
import { HIGH_PASS_GLSL, lightRows, SHADERS as HIGH_PASS_SHADERS } from "../engine/helpers/highpass";
import { oklabOfBytes, unlab } from "../engine/helpers/oklab";
import { fieldOf, readGrid } from "../engine/helpers/read";
import { mulberry32 } from "../engine/random";

// Thermal: a low-resolution heat sensor. Each cell's heat is guessed from its light and warmth, the middle of the frame
// (the subject) a little hotter, blue or pale grey toward the top (sky) cold. Half the gain follows the tone and half
// the histogram, as a camera's automatic gain spreads its bands; the cells are enlarged smoothly and mapped through a
// palette blended in OKLab. Edges lays the full picture's high-pass over the heat, which makes heat pictures read
// sharp; Sensor adds a faint scan and each sensor column's own offset. Ported from his `drawThermal` (effects.js at
// dd71277), drawn pixel by pixel of the full render so a draft is the full render made smaller.

const THERMAL = `
uniform sampler2D u_heat;
uniform sampler2D u_offset;
uniform sampler2D u_lut;
uniform sampler2D u_pic;
uniform sampler2D u_rows;
uniform vec2 u_full;
uniform int u_r;
uniform float u_gain;
uniform float u_cell;
uniform float u_scan;
${FIELDS_GLSL}
${HIGH_PASS_GLSL}
vec3 thermal(vec2 at) {
  vec2 grid = vec2(textureSize(u_heat, 0));
  float heat = fieldsAt(u_heat, (at + 0.5) * grid / u_full).x;
  int col = min(int(at.x / u_full.x * grid.x), int(grid.x) - 1);
  int j = int(clamp(floor((heat + texelFetch(u_offset, ivec2(col, 0), 0).r) * 1023.0), 0.0, 1023.0));
  vec3 c = texelFetch(u_lut, ivec2(j, 0), 0).rgb * 255.0;
  float e = u_gain == 0.0 ? 0.0 : highPass(u_pic, u_rows, ivec2(at), u_r) * u_gain;
  float scan = 1.0 - 0.06 * u_scan * (0.5 + 0.5 * cos(at.y / u_cell * 6.283185307));
  return roundEven(clamp((c + e) * scan, 0.0, 255.0)) / 255.0;
}
${averagedMain("thermal")}`;

/** The fixed palettes, cold to hot. */
const FIXED: Readonly<Record<string, readonly string[]>> = {
  iron: ["#000004", "#1b0c5a", "#6a0f9a", "#c42d75", "#ee6a2c", "#fbb52a", "#fff6d8"],
  white: ["#030303", "#ffffff"],
};

const labOfHex = (hex: string) => oklabOfBytes(Number.parseInt(hex.slice(1, 3), 16), Number.parseInt(hex.slice(3, 5), 16), Number.parseInt(hex.slice(5, 7), 16));
const labOfRgb = (c: Rgb) => oklabOfBytes(c[0], c[1], c[2]);

/** 1024 colours from cold to hot, blended in OKLab between the palette's stops: RGBA bytes, one row. */
export function heatScale(map: string, cold: Rgb, warm: Rgb, hot: Rgb): Uint8Array {
  const fixed = FIXED[map];
  let stops: [number, [number, number, number]][];
  if (fixed) stops = fixed.map((c, i) => [i / (fixed.length - 1), labOfHex(c)]);
  else {
    const [c, w, h] = [labOfRgb(cold), labOfRgb(warm), labOfRgb(hot)];
    // the Cold colour deepened below it, the Hot one paled to near white above it
    stops = [[0, [c[0] * 0.4, c[1] * 0.6, c[2] * 0.6]], [0.16, c], [0.55, w], [0.86, h], [1, [h[0] + (1 - h[0]) * 0.75, h[1] * 0.3, h[2] * 0.3]]];
  }
  const lut = new Uint8Array(1024 * 4);
  for (let i = 0; i < 1024; i++) {
    const t = i / 1023, q = stops.findIndex((p) => p[0] >= t), a = stops[Math.max(0, q - 1)], b = stops[Math.max(0, q)], f = b[0] > a[0] ? (t - a[0]) / (b[0] - a[0]) : 0;
    const rgb = unlab(a[1][0] + (b[1][0] - a[1][0]) * f, a[1][1] + (b[1][1] - a[1][1]) * f, a[1][2] + (b[1][2] - a[1][2]) * f);
    lut.set(rgb, i * 4);
    lut[i * 4 + 3] = 255;
  }
  return lut;
}

/**
 * Each cell's heat, 0..1: its toned light, its warmth and a little for the middle of the frame, cooled where it reads
 * as sky; then inverted if asked and half spread by the histogram.
 */
export function heatOf(grid: Uint8Array, light: Float32Array, cols: number, rows: number, invert: boolean): Float32Array {
  const n = cols * rows;
  let T: Float32Array = new Float32Array(n);
  for (let j = 0, i = 0; j < rows; j++) {
    for (let c = 0; c < cols; c++, i++) {
      const r = grid[i * 4], g = grid[i * 4 + 1], b = grid[i * 4 + 2], mx = Math.max(r, g, b), sat = (mx - Math.min(r, g, b)) / (mx || 1);
      const y = j / rows, dx = c / cols - 0.5, dy = y - 0.45;
      const top = clamp01(1.2 - 1.6 * y), centre = Math.exp(-(dx * dx + dy * dy) / 0.08), blue = clamp01((b - Math.max(r, g) * 0.92) / 50);
      const cold = Math.max(blue * (0.45 + 0.55 * top), (1 - sat) * smooth(0.55, 0.9, light[i]) * top * top * 0.7) * (1 - 0.35 * centre); // sky: blue anywhere, pale grey up high
      T[i] = clamp01((0.65 * light[i] + 0.25 * clamp01(((r - b) / 255) * 1.5 + 0.3) + 0.1 * centre) * (1 - 0.8 * cold));
    }
  }
  if (invert) for (let i = 0; i < n; i++) T[i] = 1 - T[i];
  const h = new Float64Array(257);
  for (let i = 0; i < n; i++) h[(T[i] * 256) | 0]++;
  for (let i = 0, c = 0; i <= 256; i++) {
    c += h[i];
    h[i] = c / n;
  }
  for (let i = 0; i < n; i++) T[i] = 0.5 * T[i] + 0.5 * h[(T[i] * 256) | 0];
  if (rows > 40) T = blur(T, cols, rows, 1);
  return T;
}

const thermal: Effect = {
  shaders: [THERMAL, ...HIGH_PASS_SHADERS],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values, colours, tone } = input;
    const rows = Math.max(8, Math.round(num(values, "detail"))), cell = H / rows, cols = Math.max(8, Math.round(W / cell));
    const grid = readGrid(gpu, input.source, cols, rows);
    const heat = gpu.upload(cols, rows, "r32f", heatOf(grid, toned(fieldOf(grid, cols, rows), tone.contrast, tone.light), cols, rows, tone.invert));
    const lut = gpu.upload(1024, 1, "rgba8", heatScale(choice(values, "map"), colours.paper, colours.ink, colours.ink2));
    // each sensor column's own offset, faint, and the scan, both only with Sensor
    const scan = num(values, "scan"), r = mulberry32(input.seed * 59 + 1);
    const offset = gpu.upload(cols, 1, "r32f", Float32Array.from({ length: cols }, () => (r() - 0.5) * 0.022 * scan));
    const edges = num(values, "edges"), out = gpu.target(input.size.width, input.size.height);
    const uniforms = { u_heat: heat, u_offset: offset, u_lut: lut, u_full: [W, H], u_cell: cell, u_scan: smooth(2, 4, cell) * scan };
    if (edges > 0) { // the edges: the picture's light (before Contrast and Light) less a small blur of it, at full size
      const pic = sample(gpu, input.source, W, H), rr = Math.max(1, Math.round(H / 500)), rowsBlur = lightRows(gpu, pic, rr);
      gpu.draw(THERMAL, out, { ...uniforms, u_pic: pic, u_rows: rowsBlur, u_r: rr, u_gain: edges * 420 * (tone.invert ? -1 : 1) });
      gpu.release(pic, rowsBlur);
    } else gpu.draw(THERMAL, out, { ...uniforms, u_pic: heat, u_rows: heat, u_r: 1, u_gain: 0 });
    gpu.release(heat, lut, offset);
    return out;
  },
};

export default thermal;
