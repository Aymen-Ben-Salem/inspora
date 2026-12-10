import type { EffectInput } from "../effect";
import type { Gpu, Surface } from "../gpu/gpu";
import { blur3 as blurSurface } from "../gpu/passes";
import { blur3, toned } from "../grid";
import { fieldOf, readGrid } from "./read";

// Edges as an ink drawing finds them: his `xdog` (effects.js at dd71277), an extended difference of Gaussians on the
// picture's light. Comic draws its outline with it, Sketch its contour lines. The GPU draws the same edges where it can
// draw into floats (xdogOnGpu), so a drag of Contrast or Light redraws them without the CPU.

/** Where the light has an edge, 0..1 a cell (C), and the toned light it was found in (L), on a grid of cols × rows. */
export type Edges = { readonly C: Float32Array; readonly L: Float32Array; readonly cols: number; readonly rows: number };

/** The two blurs' radii and the curve's threshold for a grid `rows` tall: `detail` narrows the blurs, `thresh` lowers the threshold. */
function levels(rows: number, detail: number, thresh: number) {
  const sg = 0.6 + (1 - detail) * 2.6 * (rows / 700);
  return { r1: Math.max(1, Math.round(sg)), r2: Math.max(2, Math.round(sg * 1.7)), eps: -0.004 - (1 - thresh) * 0.03 };
}

/**
 * The edges of a grid of the picture (RGBA bytes): the light toned by Contrast and Light (not Invert, as his), blurred
 * at two widths and their difference pushed through a steep curve. `detail` 0..1 narrows the blurs, so finer edges
 * come through; `thresh` 0..1 is a sensitivity: higher lets fainter edges through.
 */
export function edgesOf(grid: Uint8Array, cols: number, rows: number, tone: EffectInput["tone"], detail: number, thresh: number): Edges {
  const L = toned(fieldOf(grid, cols, rows), tone.contrast, tone.light), { r1, r2, eps } = levels(rows, detail, thresh), n = cols * rows;
  const G1 = blur3(L, cols, rows, r1), G2 = blur3(L, cols, rows, r2), C = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const dd = G1[k] - 0.985 * G2[k] - 0.0075;
    C[k] = dd >= eps ? 0 : Math.min(1, -Math.tanh(120 * (dd - eps)));
  }
  return { C, L, cols, rows };
}

/** The grid xdog finds edges on: at most `cap` rows tall and no finer than the full render. */
function gridFor(input: Pick<EffectInput, "full">, cap: number) {
  const { width: W, height: H } = input.full, rows = Math.min(H, cap);
  return { cols: Math.max(4, Math.round((W * rows) / H)), rows };
}

const kept = new WeakMap<Uint8Array, Map<string, Edges>>();

/**
 * The picture's edges on a grid at most `cap` rows tall and no finer than the full render, worked out once per grid,
 * tone and level: a drag of a setting that doesn't change them redraws without them. Read-only.
 */
export function xdog(gpu: Gpu, input: Pick<EffectInput, "source" | "full" | "tone">, detail: number, thresh: number, cap = 900): Edges {
  const { cols, rows } = gridFor(input, cap), grid = readGrid(gpu, input.source, cols, rows);
  let byKey = kept.get(grid);
  if (!byKey) kept.set(grid, (byKey = new Map()));
  const key = `${input.tone.contrast}|${input.tone.light}|${detail}|${thresh}`;
  let found = byKey.get(key);
  if (!found) {
    if (byKey.size >= 4) byKey.delete(byKey.keys().next().value!);
    byKey.set(key, (found = edgesOf(grid, cols, rows, input.tone, detail, thresh)));
  }
  return found;
}

// The light field toned, twice over: a copy for each blur.
const TONED = `
uniform sampler2D u_field;
uniform vec2 u_tone; // Contrast, Light
void main() {
  float v = clamp((texelFetch(u_field, ivec2(gl_FragCoord.xy), 0).r - 0.5) * u_tone.x + 0.5 + u_tone.y, 0.0, 1.0);
  o_col = vec4(v, v, 0.0, 1.0);
}`;

// The two blurs' difference through the steep curve, as edgesOf; tanh is kept to arguments it can't overflow on.
const EDGES = `
uniform sampler2D u_blurred; // the toned light blurred narrow (r) and wide (g)
uniform float u_eps;
void main() {
  vec2 g = texelFetch(u_blurred, ivec2(gl_FragCoord.xy), 0).rg;
  float dd = g.x - 0.985 * g.y - 0.0075;
  o_col = vec4(dd >= u_eps ? 0.0 : min(1.0, -tanh(max(120.0 * (dd - u_eps), -10.0))), 0.0, 0.0, 1.0);
}`;

export const SHADERS = [TONED, EDGES];

/**
 * xdog's edges drawn on the GPU: C in the red channel of a float surface on xdog's grid, which the caller releases.
 * Null on a device that draws only into bytes, where the blurred light would step and the steep curve with it: use
 * xdog there.
 */
export function xdogOnGpu(gpu: Gpu, input: Pick<EffectInput, "source" | "full" | "tone">, detail: number, thresh: number, cap = 900): Surface | null {
  if (gpu.float === "rgba8") return null;
  const { cols, rows } = gridFor(input, cap), { r1, r2, eps } = levels(rows, detail, thresh);
  const field = gpu.upload(cols, rows, "r32f", fieldOf(readGrid(gpu, input.source, cols, rows), cols, rows)), light = gpu.target(cols, rows, gpu.float);
  gpu.draw(TONED, light, { u_field: field, u_tone: [input.tone.contrast, input.tone.light] });
  gpu.release(field);
  const blurred = blurSurface(gpu, light, [r1, r2, 0, 0]);
  gpu.release(light);
  const edges = gpu.target(cols, rows, gpu.floatOne);
  gpu.draw(EDGES, edges, { u_blurred: blurred, u_eps: eps });
  gpu.release(blurred);
  return edges;
}
