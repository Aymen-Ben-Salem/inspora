import type { Gpu, Surface } from "../gpu/gpu";
import { type Source, sample } from "../gpu/passes";
import { lightField } from "../grid";

// The source on the CPU, for effects whose work is serial (error diffusion) or that read a small grid cell by cell.
// Sampled by the GPU once and kept: a draft and the full render after it read the same grid, which error diffusion
// needs (ADR 0001: two grids 0.22 levels apart gave 32% different pixels), and a drag of Contrast or a colour reads it
// again without sampling.

const KEPT = 6;
const grids = new WeakMap<Gpu, Map<string, Uint8Array>>();
const fields = new WeakMap<Uint8Array, Float32Array>();

/**
 * The source averaged down to cols × rows: RGBA bytes, rows top first. Shared and read-only: copy it before writing
 * into it.
 */
export function readGrid(gpu: Gpu, source: Source, cols: number, rows: number): Uint8Array {
  let kept = grids.get(gpu);
  if (!kept) grids.set(gpu, (kept = new Map()));
  const key = `${source.key}|${cols}x${rows}`;
  const found = kept.get(key);
  if (found) {
    kept.delete(key); // most recently used last
    kept.set(key, found);
    return found;
  }
  const surface = sample(gpu, source, cols, rows);
  const grid = gpu.read(surface) as Uint8Array;
  gpu.release(surface);
  kept.set(key, grid);
  if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
  return grid;
}

/**
 * The grid readGrid reads, on the GPU (the same bytes), for an effect whose shader draws from the grid its CPU work
 * read. Sampling it again costs a draft 3 to 7 ms at the stage's size, so it is lent again while it is still spare
 * (gpu.kept). Never draw into it.
 */
export function gridSurface(gpu: Gpu, source: Source, cols: number, rows: number): Surface {
  return gpu.kept(source.surface, `grid|${source.key}|${cols}x${rows}`, () => sample(gpu, source, cols, rows));
}

/** A grid's light field (grid.ts lightField), worked out once per grid. Read-only. */
export function fieldOf(grid: Uint8Array, cols: number, rows: number): Float32Array {
  let field = fields.get(grid);
  if (!field) fields.set(grid, (field = lightField(grid, cols, rows)));
  return field;
}
