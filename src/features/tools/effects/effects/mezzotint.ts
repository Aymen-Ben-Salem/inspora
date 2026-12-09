import { lightMarks } from "../engine/colour";
import { choice, type Effect, num } from "../engine/effect";
import { blur, coverage } from "../engine/grid";
import { blurX, equalise, FIELDS_GLSL } from "../engine/helpers/fields";
import { fieldOf, readGrid } from "../engine/helpers/read";
import { ghash } from "../engine/random";

// Mezzotint: a rocked copper plate, a dense grain burnished back where the picture is light. A noise the size of the
// grain is ranked, so cutting it at a tone inks exactly that share, then cut at the output's own pixels with a soft
// edge: grain (blobs), worms (a band-passed labyrinth) or strokes (stretched along the rows). Ported from his
// `drawMezzo` as his Nov 29 fix left it (effects.js at dd71277): each cell's grain is a hash of its place counted
// from the middle, so one more row of Detail scales the plate about its middle instead of reshuffling it.

/**
 * The ranked grain of a grid, 0..1, evenly spread: white noise by each cell's place from the middle, shaped by the
 * style. Depends on nothing in the picture.
 */
export function grain(cols: number, rows: number, style: string, seed: number): Float32Array {
  const white = new Float32Array(cols * rows), ci = cols >> 1, cj = rows >> 1;
  for (let j = 0, k = 0; j < rows; j++) for (let i = 0; i < cols; i++, k++) white[k] = ghash(i - ci, j - cj, seed * 31 + 5);
  let N: Float32Array;
  if (style === "worm") {
    const a = blur(white, cols, rows, 1), b = blur(a, cols, rows, 2);
    N = a.map((v, i) => v - b[i]);
  } else if (style === "stroke") N = blurX(blurX(white, cols, rows, 3), cols, rows, 2);
  else N = blur(white, cols, rows, 1);
  return equalise(N);
}

const KEPT = 4;
const grains = new Map<string, Float32Array>(); // a drag of anything but Detail reads the same grain again
function keptGrain(cols: number, rows: number, style: string, seed: number): Float32Array {
  const key = `${cols}x${rows}|${style}|${seed}`;
  let found = grains.get(key);
  if (found) grains.delete(key);
  else found = grain(cols, rows, style, seed);
  grains.set(key, found);
  if (grains.size > KEPT) grains.delete(grains.keys().next().value!);
  return found;
}

const MEZZOTINT = `
uniform sampler2D u_field;
uniform vec2 u_full;
uniform vec3 u_ink;
uniform vec3 u_paper;
${FIELDS_GLSL}
void main() {
  o_col = vec4(mix(u_paper, u_ink, coverAbove(u_field, 0.5, u_full)), 1.0);
}`;

const mezzotint: Effect = {
  shaders: [MEZZOTINT],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values, colours, tone } = input;
    // a grain no finer than the full render's pixels: on a small picture his canvas averaged finer grain into grey
    const rows = Math.max(16, Math.min(H, Math.round(num(values, "detail")))), cell = H / rows, cols = Math.max(16, Math.round(W / cell)), n = cols * rows;
    const cov = coverage(fieldOf(readGrid(gpu, input.source, cols, rows), cols, rows), tone.contrast, tone.light, lightMarks(colours, tone.invert));
    const N = keptGrain(cols, rows, choice(values, "style"), input.seed), F = new Float32Array(n);
    for (let i = 0; i < n; i++) F[i] = 0.5 + (cov[i] - N[i]) * 0.5; // past the middle where the tone needs more ink than the grain holds back
    const field = gpu.upload(cols, rows, "r32f", F);
    const out = gpu.target(input.size.width, input.size.height);
    gpu.draw(MEZZOTINT, out, { u_field: field, u_full: [W, H], u_ink: colours.ink.map((v) => v / 255), u_paper: colours.paper.map((v) => v / 255) });
    gpu.release(field);
    return out;
  },
};

export default mezzotint;
