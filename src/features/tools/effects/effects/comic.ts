import type { Rgb } from "../engine/colour";
import { choice, type Effect, type EffectInput, num } from "../engine/effect";
import type { Gpu, Surface } from "../engine/gpu/gpu";
import { blur3, boxBlur, sample } from "../engine/gpu/passes";
import { blur, smooth, tunedColours } from "../engine/grid";
import { averagedMain } from "../engine/helpers/averaged";
import { FIELDS_GLSL } from "../engine/helpers/fields";
import { OKLAB_GLSL, oklabOfBytes, oklabOfBytesInto, unlab } from "../engine/helpers/oklab";
import { type Kept, keptFor } from "../engine/helpers/kept";
import { quantise } from "../engine/helpers/quantise";
import { fieldOf, readGrid } from "../engine/helpers/read";
import { xdog, SHADERS as XDOG_SHADERS, xdogOnGpu } from "../engine/helpers/xdog";

// Comic: a few flat inks multiplied on the paper, dots in the mid tones and solid ink in the shadows, a bold line round
// the shapes, the colour plate a touch off register. Ported from his `drawComic` as his Nov 29 fix left it (effects.js
// at dd71277): the line fades in over the first steps of Outline. The inks are picked on the CPU from a coarse grid
// and kept while only the dots, the line or the register change; the plates, the line and the print are drawn on the
// GPU, so a drag of Contrast or Light redraws them without the CPU.

type Tone = EffectInput["tone"];

/** The pop inks: a yellow, a red that reaches into orange and skin, a blue. */
const POP: readonly Rgb[] = [
  [0xff, 0xd4, 0x00],
  [0xff, 0x2d, 0x55],
  [0x1f, 0x6b, 0xff],
];
const POP_HUES = POP.map((c) => {
  const l = oklabOfBytes(...c);
  return Math.atan2(l[2], l[1]);
});
/** The Inks a pop print picks from, Inks being hidden there: his default. */
const POP_CLUSTERS = 3;
const MAX_INKS = 5;

/** How much louder a comic's colours are than the photo's: this many times further from their grey. */
const LIFT = 1.6;
/** Darker than this (OKLab lightness), or nearer grey than this (OKLab chroma), a colour prints in black. */
const DARK = 0.25, DULL = 0.032;

/** Colours pushed LIFT times further from their grey, in place. */
function lift(px: Float32Array) {
  for (let i = 0; i < px.length; i += 3) {
    const m = (px[i] + px[i + 1] + px[i + 2]) / 3;
    for (let c = 0; c < 3; c++) px[i + c] = Math.max(0, Math.min(255, m + (px[i + c] - m) * LIFT));
  }
  return px;
}

/** Near-black and grey print in black: the inks are for the colours. */
const grey = (L: number, a: number, b: number) => L < DARK || Math.hypot(a, b) < DULL;

/** A comic's inks: the colours k-means found in the picture (OKLab), each with the ink it prints in (an index into `inks`). */
export type ComicInks = { readonly inks: Rgb[]; readonly centres: readonly (readonly [number, number, number])[]; readonly inkOf: readonly number[] };

/**
 * The inks for a grid of the picture 160 rows tall (RGBA bytes), so a preview and its export pick the same: k-means of
 * its coloured cells; in pop the nearest pop ink stands for each, otherwise its own hue made bold.
 */
export function comicInks(small: Uint8Array, tone: Tone, pop: boolean, inkCount: number): ComicInks {
  const sm = lift(tunedColours(small, tone)), keep = new Float32Array(sm.length), o = new Float64Array(3);
  let coloured = 0;
  for (let i = 0; i < sm.length; i += 3) {
    oklabOfBytesInto(sm[i] | 0, sm[i + 1] | 0, sm[i + 2] | 0, o, 0);
    if (grey(o[0], o[1], o[2])) continue;
    keep[coloured++] = sm[i];
    keep[coloured++] = sm[i + 1];
    keep[coloured++] = sm[i + 2];
  }
  const centres = coloured >= 90 ? quantise(keep.subarray(0, coloured), inkCount).cols.map((c) => oklabOfBytes(...c)) : [];
  const inks: Rgb[] = [];
  const inkOf = centres.map(([L, a, b]) => {
    let c: Rgb;
    if (!pop) {
      const f = Math.max(1, 0.15 / Math.hypot(a, b));
      c = unlab(Math.min(0.82, Math.max(0.5, L)), a * f, b * f);
    } else {
      const h = Math.atan2(b, a);
      let bj = 0, bd = 9;
      POP_HUES.forEach((p, q) => {
        let d = Math.abs(h - p);
        if (d > Math.PI) d = 2 * Math.PI - d;
        if (q === 1) d *= 0.6; // red reaches into orange and skin
        if (d < bd) {
          bd = d;
          bj = q;
        }
      });
      c = POP[bj];
    }
    const at = inks.findIndex((d) => d[0] === c[0] && d[1] === c[1] && d[2] === c[2]);
    return at < 0 ? inks.push(c) - 1 : at;
  });
  return { inks, centres, inkOf };
}

const kept: Kept<ComicInks> = new WeakMap();

/** A grid's inks, kept for the grid's life: a drag of Dot size, Outline or Register redraws without picking them again. */
function inksOf(small: Uint8Array, tone: Tone, pop: boolean, inkCount: number) {
  return keptFor(kept, small, `${tone.contrast}|${tone.light}|${tone.invert}|${pop}|${inkCount}`, () => comicInks(small, tone, pop, inkCount));
}

// The plates, a cell at a time: near-black and grey cells print in black, each coloured cell in the ink of the colour
// nearest it, read as comicInks reads the picture (toned, made louder, in whole bytes). Part 0 holds black, the toned
// light (his tone: Invert turns the inks, not the light) and inks 0 and 1; part 1 inks 2 to 4.
const PLATES = `
uniform sampler2D u_grid;
uniform sampler2D u_field; // the grid's light field
uniform vec3 u_tone; // Contrast, Light, Invert
uniform int u_centres;
uniform vec3 u_lab[${MAX_INKS}];
uniform int u_ink[${MAX_INKS}];
uniform int u_part;
${OKLAB_GLSL}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 v = clamp((floor(texelFetch(u_grid, p, 0).rgb * 255.0 + 0.5) / 255.0 - 0.5) * u_tone.x + 0.5 + u_tone.y, 0.0, 1.0);
  if (u_tone.z > 0.5) v = 1.0 - v;
  v *= 255.0;
  float m = (v.r + v.g + v.b) / 3.0;
  vec3 o = oklabOfBytes(floor(clamp(m + (v - m) * ${LIFT}, 0.0, 255.0)));
  float black = 1.0;
  int ink = -1;
  if (u_centres > 0 && o.x >= ${DARK} && length(o.yz) >= ${DULL}) {
    black = 0.0;
    int near = 0;
    float best = 9.0;
    for (int j = 0; j < ${MAX_INKS}; j++) {
      if (j >= u_centres) break;
      vec3 d = o - u_lab[j];
      float d2 = dot(d, d);
      if (d2 < best) {
        best = d2;
        near = j;
      }
    }
    ink = u_ink[near];
  }
  if (u_part == 0) {
    float light = clamp((texelFetch(u_field, p, 0).r - 0.5) * u_tone.x + 0.5 + u_tone.y, 0.0, 1.0);
    o_col = vec4(black, light, ink == 0 ? 1.0 : 0.0, ink == 1 ? 1.0 : 0.0);
  } else o_col = vec4(ink == 2 ? 1.0 : 0.0, ink == 3 ? 1.0 : 0.0, ink == 4 ? 1.0 : 0.0, 0.0);
}`;

/**
 * The plates on a grid of cols × rows, blurred so their cuts are smooth: `a` black, the light and the first two inks,
 * `b` the other three (null with two inks or fewer). The caller releases them.
 */
function plates(gpu: Gpu, input: EffectInput, cols: number, rows: number, plan: ComicInks): { a: Surface; b: Surface | null } {
  const { source, tone } = input, grid = sample(gpu, source, cols, rows), field = gpu.upload(cols, rows, "r32f", fieldOf(readGrid(gpu, source, cols, rows), cols, rows));
  const lab: number[] = [], ink: number[] = [];
  for (let j = 0; j < MAX_INKS; j++) {
    lab.push(...(plan.centres[j] ?? [0, 0, 0]));
    ink.push(plan.inkOf[j] ?? -1);
  }
  const uniforms = { u_grid: grid, u_field: field, u_tone: [tone.contrast, tone.light, tone.invert ? 1 : 0], u_centres: plan.centres.length, u_lab: lab, u_ink: Int32Array.from(ink) };
  const rb = Math.max(1, Math.round(rows / 140)), parts = plan.inks.length > 2 ? [0, 1] : [0];
  const drawn = parts.map((part) => {
    const t = gpu.target(cols, rows, gpu.float);
    gpu.draw(PLATES, t, { ...uniforms, u_part: part });
    return t;
  });
  gpu.release(grid, field);
  const a = blur3(gpu, drawn[0], [rb, 1, rb, rb]), b = drawn[1] ? blur3(gpu, drawn[1], rb) : null;
  gpu.release(...drawn);
  return { a, b };
}

// The line's strength: the blurred edges pushed up by Outline's gain, never past full.
const GAIN = `
uniform sampler2D u_src;
uniform float u_gain;
void main() { o_col = vec4(min(1.0, texelFetch(u_src, ivec2(gl_FragCoord.xy), 0).r * u_gain), 0.0, 0.0, 1.0); }`;

/** The rows the line's edges are found on, at most. */
const LINE_ROWS = 560;

/**
 * The line: the picture's edges, thickened with Outline and pushed to full strength, a field on xdog's grid. Drawn on
 * the GPU, or on the CPU on a device that draws only into bytes. The caller releases it.
 */
function lineOf(gpu: Gpu, input: EffectInput, outline: number): Surface {
  const r = Math.max(1, Math.round((Math.min(input.full.height, LINE_ROWS) / 700) * (0.5 + 1.5 * outline))), gain = outline < 0.6 ? 0.9 + 3.5 * outline : 1.5 + 2.5 * outline;
  const edges = xdogOnGpu(gpu, input, 0.25, 0.55, LINE_ROWS);
  if (!edges) {
    const X = xdog(gpu, input, 0.25, 0.55, LINE_ROWS), A = blur(X.C, X.cols, X.rows, r);
    for (let k = 0; k < A.length; k++) A[k] = Math.min(1, A[k] * gain);
    return gpu.upload(X.cols, X.rows, "r32f", A);
  }
  const thick = boxBlur(gpu, edges, r, 1), line = gpu.target(edges.width, edges.height, gpu.floatOne);
  gpu.release(edges);
  gpu.draw(GAIN, line, { u_src: thick, u_gain: gain });
  gpu.release(thick);
  return line;
}

const PRINT = `
uniform sampler2D u_a; // the black plate, the light, the first two ink plates
uniform sampler2D u_b; // the other three ink plates
uniform sampler2D u_o; // the line
uniform int u_count;
uniform vec3 u_inks[5];
uniform vec3 u_paper;
uniform vec3 u_line;
uniform float u_lineAmount; // 0: no line
uniform float u_pitch;
uniform float u_rad;
uniform vec2 u_shift; // the colour plate off register, in pixels of the full render
uniform vec2 u_full;
${FIELDS_GLSL}
const float C15 = ${Math.cos(0.2618)}, S15 = ${Math.sin(0.2618)}, T1 = 0.3, T2 = 0.68;
// how much of the pixel a dot of the screen covers: a square lattice of u_pitch at (u, v)
float dotAt(vec2 uv) {
  vec2 d = (fract(uv / u_pitch) - 0.5) * u_pitch;
  return clamp(u_rad - length(d) + 0.5, 0.0, 1.0);
}
// a grid read at a pixel of the full render, its slopes a pixel
void readAt(sampler2D t, vec2 at, out vec4 v, out vec4 gx, out vec4 gy) {
  vec2 s = vec2(textureSize(t, 0)) / u_full;
  fieldsSlope(t, (at + 0.5) * s, v, gx, gy);
  gx *= s.x;
  gy *= s.y;
}
// the strongest plate so far and the runner-up, for a soft border between two inks
void rank(float v, int q, inout int a, inout float av, inout int b, inout float bv) {
  if (v > av) {
    bv = av;
    b = a;
    av = v;
    a = q;
  } else if (v > bv) {
    bv = v;
    b = q;
  }
}
vec3 shade(vec2 at) {
  vec3 c = u_paper;
  vec4 v, gx, gy;
  if (u_count > 0) {
    // the colour plate, off register: solid in the shadows, dots in the mid tones, none in the lights
    vec2 p = clamp(at - u_shift, vec2(0.0), u_full - 1.0);
    readAt(u_a, p, v, gx, gy);
    float g = length(vec2(gx.y, gy.y)), solid = 1.0 - cutAt(v.y, g, T1), lit = cutAt(v.y, g, T2);
    float m = (solid + (1.0 - solid - lit) * dotAt(vec2(p.x * C15 + p.y * S15, -p.x * S15 + p.y * C15))) * clamp((160.0 - v.x * 255.0) / 40.0, 0.0, 1.0);
    if (m > 0.0) {
      vec4 w = u_count > 2 ? fieldsAt(u_b, (p + 0.5) * vec2(textureSize(u_b, 0)) / u_full) : vec4(0.0);
      int a = 0, b = 0;
      float av = v.z, bv = -1.0 / 255.0;
      if (u_count > 1) rank(v.w, 1, a, av, b, bv);
      if (u_count > 2) rank(w.x, 2, a, av, b, bv);
      if (u_count > 3) rank(w.y, 3, a, av, b, bv);
      if (u_count > 4) rank(w.z, 4, a, av, b, bv);
      vec3 ink = u_inks[a];
      if (av - bv < 10.0 / 255.0) ink = mix(u_inks[b], ink, 0.5 + (av - bv) * 255.0 / 20.0);
      c *= 1.0 - m + m * ink; // inks multiply on the paper
    }
  }
  // black, the heaviest ink, takes the deep shadows only, its dots a little past them; then the line
  readAt(u_a, at, v, gx, gy);
  float g = length(vec2(gx.y, gy.y)), solid = 1.0 - cutAt(v.y, g, T1 * 0.75), lit = cutAt(v.y, g, T2 * 0.72);
  float kb = (solid + (1.0 - solid - lit) * dotAt(vec2(at.x + at.y, at.y - at.x) * 0.70710678)) * clamp((v.x * 255.0 - 96.0) / 40.0, 0.0, 1.0);
  if (u_lineAmount > 0.0) {
    readAt(u_o, at, v, gx, gy);
    kb = max(kb, cutAt(v.x, length(vec2(gx.x, gy.x)), 120.0 / 255.0) * u_lineAmount); // cut at a level: a crisp brush line
  }
  return mix(c, u_line, kb);
}
${averagedMain("shade")}`;

const comic: Effect = {
  shaders: [PLATES, GAIN, PRINT, ...XDOG_SHADERS],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values, colours, tone } = input, pop = choice(values, "colour") !== "image";
    const rows = Math.max(16, Math.min(360, Math.round(H / 2.5))), cols = Math.max(16, Math.round((W * rows) / H));
    const small = readGrid(gpu, input.source, Math.max(16, Math.round((160 * W) / H)), 160);
    const plan = inksOf(small, tone, pop, pop ? POP_CLUSTERS : Math.round(num(values, "inks"))), { inks } = plan;
    if (inks.length > MAX_INKS) throw new Error(`comic: ${inks.length} inks, past ${MAX_INKS}`);
    const { a: ta, b: tb } = plates(gpu, input, cols, rows, plan), outline = num(values, "outline"), line = outline > 0 ? lineOf(gpu, input, outline) : null;
    const pitch = H / num(values, "detail"), sh = num(values, "shift") * H * 0.012, ink: number[] = [];
    for (let i = 0; i < MAX_INKS; i++) ink.push(...(inks[i] ?? [0, 0, 0]).map((v) => v / 255));
    const out = gpu.target(input.size.width, input.size.height);
    gpu.draw(PRINT, out, {
      u_a: ta,
      u_b: tb ?? ta,
      u_o: line ?? ta,
      u_count: inks.length,
      u_inks: ink,
      u_paper: colours.paper.map((v) => v / 255),
      u_line: colours.ink.map((v) => v / 255),
      u_lineAmount: line ? smooth(0, 0.12, outline) : 0,
      u_pitch: pitch,
      u_rad: pitch * (0.22 + 0.28 * num(values, "dots")),
      u_shift: [Math.round(sh), Math.round(sh * 0.6)],
      u_full: [W, H],
    });
    gpu.release(ta, tb, line);
    return out;
  },
};

export default comic;
