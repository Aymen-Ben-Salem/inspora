import type { Rgb } from "../engine/colour";
import { choice, type Effect, type EffectInput, num } from "../engine/effect";
import { blur, blur3, smooth, toned, tunedColours } from "../engine/grid";
import { averagedMain } from "../engine/helpers/averaged";
import { FIELDS_GLSL } from "../engine/helpers/fields";
import { oklabOfBytes, unlab } from "../engine/helpers/oklab";
import { quantise } from "../engine/helpers/quantise";
import { fieldOf, readGrid } from "../engine/helpers/read";
import { xdog } from "../engine/helpers/xdog";

// Comic: a few flat inks multiplied on the paper, dots in the mid tones and solid ink in the shadows, a bold line round
// the shapes, the colour plate a touch off register. Ported from his `drawComic` as his Nov 29 fix left it (effects.js
// at dd71277): the line fades in over the first steps of Outline. The inks and plates are worked out on the CPU from
// coarse grids and kept while only the dots, the line or the register change; the dots, cuts and line are drawn per
// pixel on the GPU.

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

/** Colours pushed 1.6 times further from their grey, in place: a comic's inks are louder than the photo. */
function lift(px: Float32Array) {
  for (let i = 0; i < px.length; i += 3) {
    const m = (px[i] + px[i + 1] + px[i + 2]) / 3;
    for (let c = 0; c < 3; c++) px[i + c] = Math.max(0, Math.min(255, m + (px[i + c] - m) * 1.6));
  }
  return px;
}

/** Near-black and grey print in black: the inks are for the colours. */
const grey = (L: number, a: number, b: number) => L < 0.25 || Math.hypot(a, b) < 0.032;

/** A comic's inks and its plates on a grid: how much of each cell takes black, its light, and each ink's plate. */
export type ComicPlates = { readonly inks: Rgb[]; readonly black: Float32Array; readonly light: Float32Array; readonly plates: Float32Array[] };

/**
 * The plates for a grid of the picture (RGBA bytes, cols × rows). The inks are k-means of the coloured cells of
 * `small`, a grid of the picture 160 rows tall, so a preview and its export pick the same; in pop the nearest pop ink
 * stands for each, otherwise its own hue made bold.
 */
export function comicPlates(grid: Uint8Array, cols: number, rows: number, small: Uint8Array, tone: Tone, pop: boolean, inkCount: number): ComicPlates {
  const sm = lift(tunedColours(small, tone)), keep: number[] = [];
  for (let i = 0; i < sm.length; i += 3) if (!grey(...oklabOfBytes(sm[i] | 0, sm[i + 1] | 0, sm[i + 2] | 0))) keep.push(sm[i], sm[i + 1], sm[i + 2]);
  const pal = keep.length >= 90 ? quantise(Float32Array.from(keep), inkCount).cols.map((c) => oklabOfBytes(...c)) : [];
  const inks: Rgb[] = [];
  const inkOf = pal.map(([L, a, b]) => {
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
  const n = cols * rows, px = lift(tunedColours(grid, tone)), black = new Float32Array(n), plates = inks.map(() => new Float32Array(n)), rb = Math.max(1, Math.round(rows / 140));
  for (let i = 0; i < n; i++) {
    const o = oklabOfBytes(px[i * 3] | 0, px[i * 3 + 1] | 0, px[i * 3 + 2] | 0);
    if (grey(...o) || !pal.length) {
      black[i] = 1;
      continue;
    }
    let bj = 0, bd = 9;
    for (let j = 0; j < pal.length; j++) {
      const d = (o[0] - pal[j][0]) ** 2 + (o[1] - pal[j][1]) ** 2 + (o[2] - pal[j][2]) ** 2;
      if (d < bd) {
        bd = d;
        bj = j;
      }
    }
    plates[inkOf[bj]][i] = 1;
  }
  return {
    inks,
    black: blur3(black, cols, rows, rb),
    light: blur3(toned(fieldOf(grid, cols, rows), tone.contrast, tone.light), cols, rows, 1), // his tone: Invert turns the inks, not the light
    plates: plates.map((p) => blur3(p, cols, rows, rb)),
  };
}

const kept = new WeakMap<Uint8Array, Map<string, ComicPlates>>();

function platesOf(grid: Uint8Array, cols: number, rows: number, small: Uint8Array, tone: Tone, pop: boolean, inkCount: number) {
  let byKey = kept.get(grid);
  if (!byKey) kept.set(grid, (byKey = new Map()));
  const key = `${tone.contrast}|${tone.light}|${tone.invert}|${pop}|${inkCount}`;
  let found = byKey.get(key);
  if (!found) {
    if (byKey.size >= 4) byKey.delete(byKey.keys().next().value!);
    byKey.set(key, (found = comicPlates(grid, cols, rows, small, tone, pop, inkCount)));
  }
  return found;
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
  shaders: [PRINT],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values, colours, tone } = input, pop = choice(values, "colour") !== "image";
    const rows = Math.max(16, Math.min(360, Math.round(H / 2.5))), cols = Math.max(16, Math.round((W * rows) / H)), n = cols * rows;
    const small = readGrid(gpu, input.source, Math.max(16, Math.round((160 * W) / H)), 160);
    const { inks, black, light, plates } = platesOf(readGrid(gpu, input.source, cols, rows), cols, rows, small, tone, pop, pop ? POP_CLUSTERS : Math.round(num(values, "inks")));
    if (inks.length > MAX_INKS) throw new Error(`comic: ${inks.length} inks, past ${MAX_INKS}`);
    const a = new Float32Array(n * 4), b = new Float32Array(n * 4);
    for (let p = 0; p < n; p++) {
      a[p * 4] = black[p];
      a[p * 4 + 1] = light[p];
    }
    plates.forEach((f, i) => {
      const t = i < 2 ? a : b, c = i < 2 ? i + 2 : i - 2;
      for (let p = 0; p < n; p++) t[p * 4 + c] = f[p];
    });
    const ta = gpu.upload(cols, rows, "rgba32f", a), tb = gpu.upload(cols, rows, "rgba32f", b);
    // the line: the picture's edges, thickened with Outline and pushed to full strength
    const outline = num(values, "outline");
    let line = null;
    if (outline > 0) {
      const X = xdog(gpu, input, 0.25, 0.55, 560), r = Math.max(1, Math.round((X.rows / 700) * (0.5 + 1.5 * outline))), A = blur(X.C, X.cols, X.rows, r);
      const gain = outline < 0.6 ? 0.9 + 3.5 * outline : 1.5 + 2.5 * outline;
      for (let k = 0; k < A.length; k++) A[k] = Math.min(1, A[k] * gain);
      line = gpu.upload(X.cols, X.rows, "r32f", A);
    }
    const pitch = H / num(values, "detail"), sh = num(values, "shift") * H * 0.012, ink: number[] = [];
    for (let i = 0; i < MAX_INKS; i++) ink.push(...(inks[i] ?? [0, 0, 0]).map((v) => v / 255));
    const out = gpu.target(input.size.width, input.size.height);
    gpu.draw(PRINT, out, {
      u_a: ta,
      u_b: tb,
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
