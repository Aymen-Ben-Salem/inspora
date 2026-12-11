import { lightMarks, type Rgb, rgbOf } from "../engine/colour";
import { choice, type Effect, num } from "../engine/effect";
import { blur, clamp01, coverage, toned } from "../engine/grid";
import { type Cells, dither, DIFFUSE, drawCells, isOrdered, SHADERS, threshold } from "../engine/helpers/cells";
import { fieldOf, readGrid } from "../engine/helpers/read";
import { ghash } from "../engine/random";

// Dither: a few colours, with ordered or diffused dots carrying the tones, in your inks or a machine's palette.
// Ported from his `ditherNew`, `retroColourNew` and `drawCellsNew` (effects.js at dd71277), with their Blue noise,
// Sized dots and e-paper palette. Blue noise opens on plain cells: his opened on Sized dots at gap 0.08, the look of
// the post it came from (ticket 08). E-paper colour's inks are a published driver's, not his, which were measured
// from that post.

/**
 * A machine's colours. A ramp is matched by tone, as the hardware did; the others by colour. `decide`: the colours a
 * driver dithers against, one for each of `colours`, which are how the inks look; `rgb`: by plain RGB distance, as a
 * panel driver's quantiser does. `surface`: an e-paper panel's mottle over the picture.
 */
type Retro = { readonly ramp?: true; readonly colours: readonly string[]; readonly decide?: readonly string[]; readonly rgb?: true; readonly surface?: true };

/** The machines' own colours. A ramp is matched by tone, as the hardware did; the others by colour. */
export const RETRO: Readonly<Record<string, Retro>> = {
  gameboy: { ramp: true, colours: ["#0f380f", "#306230", "#8bac0f", "#9bbc0f"] },
  // mode 4, palette 1, high intensity: the CGA everyone remembers
  cga: { colours: ["#000000", "#55ffff", "#ff55ff", "#ffffff"] },
  mac: { ramp: true, colours: ["#000000", "#ffffff"] },
  pico8: { colours: ["#000000", "#1d2b53", "#7e2553", "#008751", "#ab5236", "#5f574f", "#c2c3c7", "#fff1e8", "#ff004d", "#ffa300", "#ffec27", "#00e436", "#29adff", "#83769c", "#ff77a8", "#ffccaa"] },
  c64: { colours: ["#000000", "#ffffff", "#880000", "#aaffee", "#cc44cc", "#00cc55", "#0000aa", "#eeee77", "#dd8855", "#664400", "#ff7777", "#333333", "#777777", "#aaff66", "#0088ff", "#bbbbbb"] },
  sweetie: { colours: ["#1a1c2c", "#5d275d", "#b13e53", "#ef7d57", "#ffcd75", "#a7f070", "#38b764", "#257179", "#29366f", "#3b5dc9", "#41a6f6", "#73eff7", "#f4f4f4", "#94b0c2", "#566c86", "#333c57"] },
  // A six-ink colour e-paper panel (black, white, yellow, red, blue, green), as one open-source driver publishes it:
  // the pure colours it dithers against, and the inks as the panel shows them (its "saturated" palette). From
  // inky/inky_e673.py, DESATURATED_PALETTE and SATURATED_PALETTE, github.com/pimoroni/inky:
  //   MIT License. Copyright (c) 2018 Pimoroni Ltd. Permission is hereby granted, free of charge, to any person
  //   obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software
  //   without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute,
  //   sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so,
  //   subject to the following conditions: The above copyright notice and this permission notice shall be included in
  //   all copies or substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY
  //   KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A
  //   PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY
  //   CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR
  //   IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
  eink: {
    colours: ["#000000", "#a1a4a5", "#d0be47", "#9c484b", "#3d3b5e", "#3a5b46"],
    decide: ["#000000", "#ffffff", "#ffff00", "#ff0000", "#0000ff", "#00ff00"],
    rgb: true,
    surface: true,
  },
};

const light = (c: Rgb) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

/**
 * The nearest palette colour per cell, after an ordered offset or with the error diffused per channel. The tone
 * curve (stretch, local contrast, Contrast, Light) moves each cell's light and keeps its hue; distance weighs light
 * most, since a dither has to build tone out of few colours.
 */
function retroColour(grid: Uint8Array, field: Float32Array, cols: number, rows: number, palette: readonly Rgb[], rgb: boolean, method: string, tone: { contrast: number; light: number; invert: boolean }): Uint8Array {
  const n = cols * rows, T = toned(field, tone.contrast, tone.light), pal = palette.map((c) => c.map((v) => v / 255)), q = new Uint8Array(n), e = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const r = grid[i * 4] / 255, g = grid[i * 4 + 1] / 255, b = grid[i * 4 + 2] / 255, d = T[i] - (0.2126 * r + 0.7152 * g + 0.0722 * b);
    for (let j = 0; j < 3; j++) {
      const t = clamp01(grid[i * 4 + j] / 255 + d);
      e[i * 3 + j] = tone.invert ? 1 - t : t;
    }
  }
  const near = (r: number, g: number, b: number) => {
    let bj = 0, bd = Infinity;
    if (rgb) {
      for (let j = 0; j < pal.length; j++) {
        const [pr, pg, pb] = pal[j], dd = (r - pr) ** 2 + (g - pg) ** 2 + (b - pb) ** 2;
        if (dd < bd) {
          bd = dd;
          bj = j;
        }
      }
      return bj;
    }
    for (let j = 0; j < pal.length; j++) {
      const [pr, pg, pb] = pal[j], dr = r - pr, dg = g - pg, db = b - pb, dl = 0.2126 * dr + 0.7152 * dg + 0.0722 * db;
      const dd = 0.3 * dr * dr + 0.59 * dg * dg + 0.11 * db * db + 1.5 * dl * dl;
      if (dd < bd) {
        bd = dd;
        bj = j;
      }
    }
    return bj;
  };
  if (isOrdered(method)) {
    const th = threshold(method), spread = 1 / Math.sqrt(pal.length); // about one step between neighbouring colours
    for (let y = 0, k = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++, k++) {
        const o = (th(x, y) - 0.5) * spread;
        q[k] = near(e[k * 3] + o, e[k * 3 + 1] + o, e[k * 3 + 2] + o);
      }
    }
    return q;
  }
  const K = DIFFUSE[method] ?? DIFFUSE.floyd;
  for (let y = 0, k = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++, k++) {
      const j = near(e[k * 3], e[k * 3 + 1], e[k * 3 + 2]), p = pal[j];
      q[k] = j;
      for (let c = 0; c < 3; c++) {
        const er = e[k * 3 + c] - p[c];
        for (const [dx, dy, w] of K) {
          const xx = x + dx;
          if (xx >= 0 && xx < cols && y + dy < rows) {
            const t = (k + dy * cols + dx) * 3 + c;
            e[t] = Math.max(-0.5, Math.min(1.5, e[t] + er * w)); // clamped: a colour no palette entry reaches must not pile its error into streaks
          }
        }
      }
    }
  }
  return q;
}

/**
 * An e-paper panel's surface, one grey a cell for an overlay: a soft mottle a few cells wide, and each cell a touch
 * lighter or darker, as its particles never settle quite evenly. 128 changes nothing.
 */
export function paperMottle(cols: number, rows: number): Uint8Array {
  const n = cols * rows, mottle = new Float32Array(n), out = new Uint8Array(n);
  for (let j = 0, k = 0; j < rows; j++) for (let i = 0; i < cols; i++, k++) mottle[k] = ghash(i >> 2, j >> 2, 41) - 0.5;
  const M = blur(mottle, cols, rows, 3);
  for (let j = 0, k = 0; j < rows; j++)
    for (let i = 0; i < cols; i++, k++) out[k] = Math.max(0, Math.min(255, Math.round(128 + 255 * (M[k] * 0.06 + (ghash(i, j, 7) - 0.5) * 0.03))));
  return out;
}

const ditherEffect: Effect = {
  shaders: SHADERS,
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values, colours, tone } = input;
    const rows = Math.max(8, Math.round(num(values, "detail"))), cols = Math.max(8, Math.round((rows * W) / H));
    const method = choice(values, "method"), retro = RETRO[choice(values, "retro")];
    const grid = readGrid(gpu, input.source, cols, rows), field = fieldOf(grid, cols, rows);
    let cells: Cells, background: Rgb;
    if (retro) {
      // no paper or ink: the darkest colour shows between the cells when there is a gap, as on a screen
      const palette = retro.colours.map((hex) => rgbOf(hex)), byLight = [...palette].sort((a, b) => light(b) - light(a));
      background = byLight[byLight.length - 1];
      if (!retro.ramp) {
        const decide = retro.decide?.map((hex) => rgbOf(hex)) ?? palette;
        cells = { cols, rows, idx: retroColour(grid, field, cols, rows, decide, !!retro.rgb, method, tone), tones: palette, skip: -1, surface: retro.surface ? paperMottle(cols, rows) : undefined };
      }
      else {
        // a ramp is tones, lightest first: the plain dither with the machine's shades
        const T = toned(field, tone.contrast, tone.light);
        if (!tone.invert) for (let i = 0; i < T.length; i++) T[i] = 1 - T[i];
        cells = { cols, rows, idx: dither(T, method, cols, rows, palette.length), tones: byLight, skip: -1 };
      }
    } else {
      const levels = Math.round(num(values, "levels")), L = method === "bayer" ? levels : Math.min(levels, 5);
      const cov = coverage(field, tone.contrast, tone.light, lightMarks(colours, tone.invert));
      const { paper, ink } = colours;
      cells = { cols, rows, idx: dither(cov, method, cols, rows, L), tones: Array.from({ length: L }, (_, i) => paper.map((v, c) => v + (ink[c] - v) * (i / (L - 1))) as unknown as Rgb), skip: 0 };
      background = paper;
    }
    const picked = choice(values, "shape"), shape = picked === "round" || picked === "sized" ? picked : "square";
    return drawCells(gpu, cells, { gap: num(values, "gap"), shape, background }, input.size, input.full);
  },
};

export default ditherEffect;
