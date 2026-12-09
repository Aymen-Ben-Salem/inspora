import type { EffectInput } from "../effect";
import type { Gpu } from "../gpu/gpu";
import { blur3, toned } from "../grid";
import { fieldOf, readGrid } from "./read";

// Edges as an ink drawing finds them: his `xdog` (effects.js at dd71277), an extended difference of Gaussians on the
// picture's light. Comic draws its outline with it, Sketch its contour lines.

/** Where the light has an edge, 0..1 a cell (C), and the toned light it was found in (L), on a grid of cols × rows. */
export type Edges = { readonly C: Float32Array; readonly L: Float32Array; readonly cols: number; readonly rows: number };

/**
 * The edges of a grid of the picture (RGBA bytes): the light toned by Contrast and Light (not Invert, as his), blurred
 * at two widths and their difference pushed through a steep curve. `detail` 0..1 narrows the blurs, so finer edges
 * come through; `thresh` 0..1 is a sensitivity: higher lets fainter edges through.
 */
export function edgesOf(grid: Uint8Array, cols: number, rows: number, tone: EffectInput["tone"], detail: number, thresh: number): Edges {
  const L = toned(fieldOf(grid, cols, rows), tone.contrast, tone.light), sg = 0.6 + (1 - detail) * 2.6 * (rows / 700), n = cols * rows;
  const G1 = blur3(L, cols, rows, Math.max(1, Math.round(sg))), G2 = blur3(L, cols, rows, Math.max(2, Math.round(sg * 1.7))), C = new Float32Array(n), eps = -0.004 - (1 - thresh) * 0.03;
  for (let k = 0; k < n; k++) {
    const dd = G1[k] - 0.985 * G2[k] - 0.0075;
    C[k] = dd >= eps ? 0 : Math.min(1, -Math.tanh(120 * (dd - eps)));
  }
  return { C, L, cols, rows };
}

const kept = new WeakMap<Uint8Array, Map<string, Edges>>();

/**
 * The picture's edges on a grid at most `cap` rows tall and no finer than the full render, worked out once per grid,
 * tone and level: a drag of a setting that doesn't change them redraws without them. Read-only.
 */
export function xdog(gpu: Gpu, input: Pick<EffectInput, "source" | "full" | "tone">, detail: number, thresh: number, cap = 900): Edges {
  const { width: W, height: H } = input.full, rows = Math.min(H, cap), cols = Math.max(4, Math.round((W * rows) / H)), grid = readGrid(gpu, input.source, cols, rows);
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
