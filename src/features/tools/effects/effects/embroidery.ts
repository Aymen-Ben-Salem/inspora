import { type Effect, num } from "../engine/effect";
import { blur3, steadyTone } from "../engine/grid";
import { averagedMain } from "../engine/helpers/averaged";
import { type Kept, keptFor } from "../engine/helpers/kept";
import { ownColours, quantiseApart } from "../engine/helpers/material";
import type { Quantised } from "../engine/helpers/quantise";
import { readGrid } from "../engine/helpers/read";

// Embroidery: the picture stitched in satin stitch, in a few threads matched to its colours. Each thread's stitches run
// at an angle of their own (a golden-angle turn apart), in rows Stitch rows to the frame's height, each stitch a
// rounded strand with a satin sheen and a tiny gap where one stitch ends and the next begins; where two threads meet,
// the edge of each area dips into shadow. A near-black thread still shows its rows and a glint. Ported from his
// `drawEmbroidery` as his Nov 29 fix left it (effects.js at dd71277): the threads from the picture's own colours,
// levelled, calmed into areas, and the subject quantised apart from a plain ground (engine/helpers/material.ts).

/** Most threads: the Threads slider's top, and one more the plain ground's split can add. */
const MOST = 25;

const STITCH = `
uniform sampler2D u_threads; // the grid's thread at each cell, its index in u_cols (r8)
uniform vec3 u_cols[${MOST}]; // the threads' colours, 0..255
uniform vec2 u_full;
uniform float u_sw; // a stitch row's width, full pixels
uniform float u_sl; // a stitch's length
uniform float u_sheen;
int thread(ivec2 g) { return int(texelFetch(u_threads, g, 0).r * 255.0 + 0.5); }
vec3 stitch(vec2 at) {
  ivec2 n = textureSize(u_threads, 0);
  vec2 c = at * vec2(n) / u_full;
  ivec2 g = min(ivec2(c), n - 1);
  int q = thread(g);
  float a = 0.3 + float(q) * 2.39996, ca = cos(a), sa = sin(a);
  float across = (-at.x * sa + at.y * ca) / u_sw, row = floor(across), f = across - row;
  float along = (at.x * ca + at.y * sa) / u_sl + ghash(int(row), q, 3) * 7.0;
  float prof = sin(3.14159265 * f), p10 = pow(prof, 10.0);
  float sh = 0.62 + 0.38 * pow(prof, 0.7) + u_sheen * 0.45 * p10, gap = fract(along) < 0.05 ? 0.72 : 1.0;
  float edge = 1.0; // the edge of a thread's area, where another begins, dips into shadow
  if (g.x > 0 && g.y > 0 && g.x < n.x - 1 && g.y < n.y - 1) {
    vec2 fc = c - vec2(g);
    if ((fc.x < 0.18 && thread(g - ivec2(1, 0)) != q) || (fc.x > 0.82 && thread(g + ivec2(1, 0)) != q) || (fc.y < 0.18 && thread(g - ivec2(0, 1)) != q) || (fc.y > 0.82 && thread(g + ivec2(0, 1)) != q)) edge = 0.62;
  }
  float m = sh * gap * edge;
  return clamp(((16.0 + u_cols[q] * 0.94) * m + u_sheen * 70.0 * p10 * gap * edge) / 255.0, 0.0, 1.0); // a black thread still shows its rows
}
${averagedMain("stitch")}`;

const threads: Kept<Quantised> = new WeakMap();

/** The threads of a grid: its own colours levelled, calmed into areas, then quantised with the subject apart. */
function threadsOf(grid: Uint8Array, cols: number, rows: number, tone: { contrast: number; light: number; invert: boolean }, count: number): Quantised {
  const n = cols * rows, P = ownColours(grid, cols, rows, tone), r = Math.max(1, Math.round(rows / 200)), g = new Float32Array(n);
  for (let c = 0; c < 3; c++) {
    for (let k = 0; k < n; k++) g[k] = P[k * 3 + c];
    const B = blur3(g, cols, rows, r);
    for (let k = 0; k < n; k++) P[k * 3 + c] = B[k];
  }
  return quantiseApart(P, cols, rows, count);
}

const embroidery: Effect = {
  shaders: [STITCH],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values } = input, tone = steadyTone(input.tone);
    const rows = Math.max(1, Math.min(Math.round(H), 420)), cols = Math.max(4, Math.round((W * rows) / H)), count = Math.round(num(values, "colours"));
    const grid = readGrid(gpu, input.source, cols, rows);
    const Q = keptFor(threads, grid, `${tone.contrast}|${tone.light}|${tone.invert}|${count}`, () => threadsOf(grid, cols, rows, tone, count));
    const lab = gpu.uploadKept(cols, rows, "r8", Q.lab), palette = new Float32Array(MOST * 3);
    Q.cols.forEach((c, q) => palette.set(c, q * 3));
    const detail = num(values, "detail"), out = gpu.target(input.size.width, input.size.height);
    gpu.draw(STITCH, out, { u_threads: lab, u_cols: palette, u_full: [W, H], u_sw: (H / detail) * 0.6, u_sl: (H / detail) * 2.2, u_sheen: num(values, "sheen") });
    gpu.release(lab);
    return out;
  },
};

export default embroidery;
