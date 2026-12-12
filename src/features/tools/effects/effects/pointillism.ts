import { lum, type Rgb } from "../engine/colour";
import { type Effect, type EffectInput, num } from "../engine/effect";
import type { Gpu } from "../engine/gpu/gpu";
import { blur, clamp01, smooth, steadyTone } from "../engine/grid";
import { bluePoints, TILE } from "../engine/helpers/blue-points";
import { FIELDS_GLSL } from "../engine/helpers/fields";
import { type Kept, keptFor } from "../engine/helpers/kept";
import { oklabOfBytes } from "../engine/helpers/oklab";
import { quantise } from "../engine/helpers/quantise";
import { readGrid } from "../engine/helpers/read";
import { Strokes } from "../engine/helpers/strokes";
import { mulberry32 } from "../engine/random";

// Pointillism: touches of pure colour that mix when seen from afar. Ported from his final `drawPoint` (the Nov 29 fix,
// effects.js at dd71277): blue-noise points, one a cell; each takes one of the picture's few colours (k-means in OKLab),
// the nearest, or with a chance set by Mix and how close the second is, the second nearest: the painters' optical mix.
// The colours are the picture's own, levels stretched most of the way and a clamped local contrast, so hues hold and a
// pale subject stays pale; a soft underpainting of the local colour lies under the dots where the picture is light (on
// dark paper) or everywhere at a touch (on light paper), so the gaps read as paint, not holes; light dots are larger.

/**
 * The picture's own colours (sRGB 0..255, three a cell): levels stretched 60% of the way between the 1st and 99th
 * percentile of light, a mild local contrast whose step is clamped (no halo beside a bright rim), then Contrast, Light
 * and Invert, the same on all three channels. With their light, 0..1.
 */
function ownColours(grid: Uint8Array, cols: number, rows: number, tone: { contrast: number; light: number; invert: boolean }): { o: Float32Array; T: Float32Array } {
  const n = cols * rows, L = new Float32Array(n), hist = new Uint32Array(256), o = new Float32Array(n * 3), T = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const l = (0.2126 * grid[i * 4] + 0.7152 * grid[i * 4 + 1] + 0.0722 * grid[i * 4 + 2]) / 255;
    L[i] = l;
    hist[Math.min(255, (l * 255) | 0)]++;
  }
  let lo = 0, hi = 255;
  for (let c = 0; lo < 255 && (c += hist[lo]) < n * 0.01; ) lo++;
  for (let c = 0; hi > 0 && (c += hist[hi]) < n * 0.01; ) hi--;
  const span = Math.max(0.3, (hi - lo) / 255), a = Math.min(lo / 255, 1 - span), r = Math.max(1, Math.round(Math.min(cols, rows) * 0.04)), B = blur(blur(L, cols, rows, r), cols, rows, r);
  for (let i = 0; i < n; i++) {
    const d = Math.max(-0.06, Math.min(0.06, L[i] - B[i])) * 0.5;
    for (let j = 0; j < 3; j++) {
      const v0 = grid[i * 4 + j] / 255, v = clamp01((v0 + ((v0 - a) / span - v0) * 0.6 + d - 0.5) * tone.contrast + 0.5 + tone.light);
      o[i * 3 + j] = (tone.invert ? 1 - v : v) * 255;
    }
    T[i] = (0.2126 * o[i * 3] + 0.7152 * o[i * 3 + 1] + 0.0722 * o[i * 3 + 2]) / 255;
  }
  return { o, T };
}

/** A Gaussian of σ = 0.6 cells over an RGBA grid, rows then columns, edges clamped: his canvas blur of 0.6 cells on the underpainting. */
function soften(g: Float32Array, cols: number, rows: number): Float32Array {
  const w = [-2, -1, 0, 1, 2].map((d) => Math.exp(-(d * d) / (2 * 0.36))), sum = w.reduce((s, v) => s + v, 0), k = w.map((v) => v / sum);
  const pass = (src: Float32Array, dx: number, dy: number) => {
    const out = new Float32Array(src.length);
    for (let y = 0; y < rows; y++)
      for (let x = 0; x < cols; x++)
        for (let t = 0; t < 5; t++) {
          const xx = Math.min(cols - 1, Math.max(0, x + (t - 2) * dx)), yy = Math.min(rows - 1, Math.max(0, y + (t - 2) * dy)), from = (yy * cols + xx) * 4, to = (y * cols + x) * 4;
          for (let c = 0; c < 3; c++) out[to + c] += src[from + c] * k[t];
          out[to + 3] = 1;
        }
    return out;
  };
  return pass(pass(g, 1, 0), 0, 1);
}

/** Pointillism's layout: the underpainting (RGBA floats 0..1 a cell, cols × rows) and the dots, colour by colour: x, y, radius each in the full render's pixels. */
type Layout = { readonly cols: number; readonly rows: number; readonly under: Float32Array; readonly cell: number; readonly groups: { rgb: Rgb; dots: number[] }[] };

const byte = (v: number) => Math.round(Math.max(0, Math.min(255, v)));

type Look = { detail: number; size: number; mix: number; colours: number; contrast: number; light: number; invert: boolean; paper: Rgb; seed: number; W: number; H: number };

function layOut(grid: Uint8Array, cols: number, rows: number, look: Look): Layout {
  const { W, H } = look, n = cols * rows, cell = H / rows, { o, T } = ownColours(grid, cols, rows, look), px = Uint8Array.from(o);
  const palette: Rgb[] = quantise(px, Math.round(look.colours)).cols.map((c) => [byte(c[0]), byte(c[1]), byte(c[2])]), labs = palette.map((c) => oklabOfBytes(c[0], c[1], c[2]));
  const dark = lum(look.paper) < 0.4, P = look.paper, under = new Float32Array(n * 4);
  // the underpainting: the local colour, a shade deeper, laid where the picture is light (on dark paper) or everywhere at
  // a touch (on light paper, where a bare gap is already the right kind of light)
  for (let k = 0; k < n; k++) {
    const t = dark ? smooth(0.18, 0.6, T[k]) : 0.35;
    for (let c = 0; c < 3; c++) under[k * 4 + c] = byte(P[c] + (o[k * 3 + c] * 0.87 - P[c]) * t) / 255;
    under[k * 4 + 3] = 1;
  }
  const B = bluePoints(), G = TILE, random = mulberry32(look.seed * 89 + 17), groups = palette.map((rgb) => ({ rgb, dots: [] as number[] }));
  for (let ty = 0; ty * G * cell < H + cell; ty++)
    for (let tx = 0; tx * G * cell < W + cell; tx++)
      for (let p = 0; p < G * G; p++) { // one blue-noise point a cell on average
        const X = (tx * G + B[p * 2]) * cell, Y = (ty * G + B[p * 2 + 1]) * cell;
        if (X >= W || Y >= H) continue;
        const i = Math.min(cols - 1, (X / cell) | 0), j = Math.min(rows - 1, (Y / cell) | 0), k = j * cols + i, L0 = oklabOfBytes(px[k * 3], px[k * 3 + 1], px[k * 3 + 2]);
        let a = 0, b = 1, da = 9, db = 9;
        for (let q = 0; q < labs.length; q++) {
          const d = Math.hypot(L0[0] - labs[q][0], L0[1] - labs[q][1], L0[2] - labs[q][2]);
          if (d < da) {
            db = da;
            b = a;
            da = d;
            a = q;
          } else if (d < db) {
            db = d;
            b = q;
          }
        }
        const pick = random() < look.mix * (da / (da + db + 1e-6)) ? b : a, tl = T[k];
        const rad = cell * 0.62 * look.size * (0.75 + 0.5 * random()) * (dark ? 0.72 + 0.5 * tl : 1.1 - 0.5 * tl); // light dots larger, so light areas close up
        groups[pick].dots.push(X, Y, rad);
      }
  return { cols, rows, under: soften(under, cols, rows), cell, groups };
}

const kept: Kept<Layout> = new WeakMap();

/** Pointillism's layout for a layer, laid out over the full render's frame and kept. */
export function pointillism(gpu: Gpu, input: Pick<EffectInput, "source" | "full" | "tone" | "colours" | "values" | "seed">): Layout {
  const { width: W, height: H } = input.full, { values } = input, tone = steadyTone(input.tone);
  const rows = Math.max(8, Math.round(num(values, "detail"))), cols = Math.max(4, Math.round(W / (H / rows))), grid = readGrid(gpu, input.source, cols, rows);
  const look: Look = { detail: rows, size: num(values, "size"), mix: num(values, "mix"), colours: num(values, "colours"), contrast: tone.contrast, light: tone.light, invert: tone.invert, paper: input.colours.paper, seed: input.seed, W, H };
  return keptFor(kept, grid, JSON.stringify(look), () => layOut(grid, cols, rows, look));
}

// The underpainting, drawn as his canvas laid it: the grid stretched a cell past every edge of the frame, read smoothly
// (Mitchell's cubic) between its cells.
const UNDER = `${FIELDS_GLSL}
uniform sampler2D u_under;
uniform vec2 u_full;
uniform float u_cell;
void main() {
  vec2 P = gl_FragCoord.xy * (u_full / u_size), grid = vec2(textureSize(u_under, 0));
  o_col = vec4(clamp(fieldsAt(u_under, (P + u_cell) * grid / (u_full + 2.0 * u_cell)).rgb, 0.0, 1.0), 1.0);
}`;

const pointillismEffect: Effect = {
  shaders: [UNDER],
  render(gpu, input) {
    const { size, full } = input, plan = pointillism(gpu, input), pen = new Strokes(size, full);
    for (const { rgb, dots } of plan.groups) for (let d = 0; d < dots.length; d += 3) pen.dot(dots[d], dots[d + 1], dots[d + 2], 1, rgb);
    const under = gpu.uploadKept(plan.cols, plan.rows, "rgba32f", plan.under), out = gpu.target(size.width, size.height);
    gpu.draw(UNDER, out, { u_under: under, u_full: [full.width, full.height], u_cell: plan.cell });
    gpu.release(under);
    gpu.marks(out, "strokes", pen.marks);
    return out;
  },
};

export default pointillismEffect;
