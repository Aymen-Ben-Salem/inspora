import type { Rgb } from "../engine/colour";
import { choice, type Effect, num } from "../engine/effect";
import type { Gpu, Surface } from "../engine/gpu/gpu";
import { resize, SHADERS as PASSES } from "../engine/gpu/passes";
import { steadyTone } from "../engine/grid";
import { type Kept, keptFor } from "../engine/helpers/kept";
import { ownColours, quantiseApart } from "../engine/helpers/material";
import type { Quantised } from "../engine/helpers/quantise";
import { readGrid } from "../engine/helpers/read";
import { mulberry32 } from "../engine/random";

// Knit: the picture knitted into a chunky sweater, rows of plump V stitches (Rows to the frame's height) in Yarns
// matched to it, the ply of the wool twisting across each loop and a little Fuzz catching the light; Rib sets every
// other pair of columns back. Ported from his `drawKnit` as his Nov 29 fix left it (effects.js at dd71277): the yarns
// from the picture's own colours, levelled, with the subject quantised apart from a plain ground. As in his, one grey
// stitch is drawn on a 2D canvas (two leaning loops with their own soft shadows, the ply, the fuzz) and laid in every
// cell tinted by its yarn, in one of three shades at random, its foot on its row line and its top reaching into the
// row above, so each row sits on the one below; the Gaps colour shows between.

/** The grey a yarn's own colour is drawn at in the stitch: a white yarn stays white. */
const OWN = 235;

const FILL = `
uniform vec3 u_paper;
void main() { o_col = vec4(u_paper, 1.0); }`;

const yarns: Kept<Quantised> = new WeakMap();

/** The yarns of a grid: its own colours levelled, then quantised with the subject apart from a plain ground. */
function yarnsOf(grid: Uint8Array, cols: number, rows: number, tone: { contrast: number; light: number; invert: boolean }, count: number): Quantised {
  return quantiseApart(ownColours(grid, cols, rows, tone), cols, rows, count);
}

/** What the kept stitches hang on (gpu.kept): nothing but their size, fuzz and seed. */
const STITCHES = {};

/** How many random draws the stitch's fuzz takes: four a strand, 40 strands at full Fuzz. */
const fuzzStrands = (fuzz: number) => (fuzz > 0 ? Math.ceil(40 * fuzz) : 0);

/**
 * His grey stitch on a canvas S × SH: two loops leaning out from a shared foot, a V, each with its own soft shadow so
 * the stitches sit on each other, the ply twisting across each, then strands of fuzz from `random`. RGBA bytes.
 */
export function drawStitch(S: number, SH: number, fuzz: number, random: () => number): Uint8ClampedArray {
  const canvas = new OffscreenCanvas(S, SH), g = canvas.getContext("2d", { willReadFrequently: true });
  if (!g) throw new Error("No 2D canvas to draw the stitch on.");
  const leg = (side: number) => {
    g.save();
    g.translate(S / 2 + side * S * 0.2, SH * 0.54);
    g.rotate(side * 0.5);
    g.beginPath();
    g.ellipse(0, 0, S * 0.2, SH * 0.44, 0, 0, 6.283); // tops lean out, feet meet in the middle: a V
    const gr = g.createRadialGradient(-S * 0.08, -SH * 0.2, S * 0.02, 0, 0, SH * 0.5);
    gr.addColorStop(0, "#ffffff");
    gr.addColorStop(0.55, "#ebebeb");
    gr.addColorStop(1, "#808080");
    g.fillStyle = gr;
    g.fill();
    g.clip();
    g.strokeStyle = "rgba(40,40,40,0.32)"; // the ply, twisting across the leg
    g.lineWidth = Math.max(0.6, S * 0.03);
    g.beginPath();
    for (let t = -4; t <= 4; t++) {
      const y0 = t * SH * 0.11;
      g.moveTo(-S * 0.3, y0 + S * 0.12 * side);
      g.quadraticCurveTo(0, y0 - SH * 0.06, S * 0.3, y0 - S * 0.12 * side);
    }
    g.stroke();
    g.restore();
  };
  g.shadowColor = "rgba(0,0,0,0.5)";
  g.shadowBlur = S * 0.06;
  g.shadowOffsetY = S * 0.035;
  leg(-1);
  leg(1);
  g.shadowColor = "transparent";
  const strands = fuzzStrands(fuzz);
  if (strands) {
    g.strokeStyle = "rgba(235,235,235,0.5)";
    g.lineWidth = Math.max(0.4, S * 0.012);
    g.beginPath();
    for (let i = 0; i < strands; i++) {
      const a = random() * 6.283, cx = S / 2 + (random() - 0.5) * S * 0.8, cy = SH * (0.2 + random() * 0.7), l = S * (0.04 + 0.08 * random());
      g.moveTo(cx, cy);
      g.lineTo(cx + Math.cos(a) * l, cy + Math.sin(a) * l);
    }
    g.stroke();
  }
  return g.getImageData(0, 0, S, SH).data;
}

/** The stitch on the GPU, kept while spare, with mip levels for a draft that reads it smaller. */
function stitchSurface(gpu: Gpu, S: number, SH: number, fuzz: number, seed: number): Surface {
  const surface = gpu.kept(STITCHES, `${S}x${SH}|${fuzz}|${seed}`, () => gpu.upload(S, SH, "rgba8", drawStitch(S, SH, fuzz, mulberry32(seed * 53 + 29))));
  gpu.mipmaps(surface);
  return surface;
}

/**
 * The stitches as sprite marks (engine Gpu.marks, 9 floats a mark), in full-render pixels, row by row: each cell's
 * stitch in its yarn (made a little richer than the photo) at one of three shades, nudged a little at random; on Rib,
 * every other pair of columns set back, narrower and in shadow. `random` is his sequence after the fuzz's draws.
 */
export function stitchesOf(Q: Quantised, cols: number, rows: number, W: number, H: number, rib: boolean, random: () => number): Float32Array {
  const ch = H / rows, cw = ch * 1.2, sx = W / cols, S = Math.max(8, Math.ceil(sx * 1.08)), SH = Math.max(8, Math.ceil(ch * 1.4)), out = new Float32Array(cols * rows * 9);
  const yarn = Q.cols.map((c): Rgb => {
    const m = (c[0] + c[1] + c[2]) / 3;
    return [0, 1, 2].map((q) => Math.max(0, Math.min(255, m + (c[q] - m) * 1.3))) as [number, number, number];
  });
  const tint = (c: Rgb, k: number) => [0, 1, 2].map((q) => Math.round(Math.min(255, ((22 + c[q] * 0.92) * k * 255) / OWN))); // a black yarn still shows its shading
  const shades = yarn.map((c) => [0.9, 0.97, 1.04].map((k) => tint(c, k))), back = yarn.map((c) => tint(c, 0.7));
  for (let j = 0, k = 0; j < rows; j++)
    for (let i = 0; i < cols; i++, k++) {
      const sunk = rib && (i >> 1) & 1, rgb = sunk ? back[Q.lab[k]] : shades[Q.lab[k]][(random() * 3) | 0], w = sunk ? S * 0.86 : S;
      const ox = (random() - 0.5) * cw * 0.06, oy = (random() - 0.5) * ch * 0.06;
      out.set([i * sx + sx / 2 + ox, (j + 1) * ch - SH / 2 + oy, w, SH, 0, 1, rgb[0], rgb[1], rgb[2]], k * 9); // the V's foot on its row line
    }
  return out;
}

const marksKept: Kept<Float32Array> = new WeakMap();

const knit: Effect = {
  shaders: [FILL, ...PASSES],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values, colours } = input, tone = steadyTone(input.tone);
    const rows = Math.max(4, Math.round(num(values, "detail"))), ch = H / rows, cols = Math.max(2, Math.round(W / (ch * 1.2))), sx = W / cols, count = Math.round(num(values, "colours"));
    const S = Math.max(8, Math.ceil(sx * 1.08)), SH = Math.max(8, Math.ceil(ch * 1.4)), fuzz = num(values, "fuzz"), rib = choice(values, "kind") === "rib", seed = input.seed;
    const grid = readGrid(gpu, input.source, cols, rows);
    const key = `${tone.contrast}|${tone.light}|${tone.invert}|${count}`;
    const Q = keptFor(yarns, grid, key, () => yarnsOf(grid, cols, rows, tone, count));
    const marks = keptFor(marksKept, grid, `${key}|${W}x${H}|${rib}|${fuzz}|${seed}`, () => {
      const random = mulberry32(seed * 53 + 29);
      for (let d = fuzzStrands(fuzz) * 4; d > 0; d--) random(); // the stitch's fuzz drew first
      return stitchesOf(Q, cols, rows, W, H, rib, random);
    });
    // laid at the full size even for a draft, then halved: a draft is then the full render made smaller, for little more
    // than the cost of the fill
    const full = gpu.target(W, H), paper = colours.paper, stitch = stitchSurface(gpu, S, SH, fuzz, seed);
    gpu.draw(FILL, full, { u_paper: [paper[0] / 255, paper[1] / 255, paper[2] / 255] });
    gpu.marks(full, "sprites", marks, "over", { surface: stitch, cell: [S, SH], per: 1 });
    gpu.release(stitch);
    if (input.size.width === W && input.size.height === H) return full;
    const out = resize(gpu, full, input.size.width, input.size.height);
    gpu.release(full);
    return out;
  },
};

export default knit;
