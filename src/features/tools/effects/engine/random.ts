// Seeded randomness for the engine: the same design always draws the same picture, in the editor, in an export and in
// the tests. ghash and valueNoise each have a GLSL twin in gpu/glsl.ts that gives the same values on the GPU.

/**
 * A value in [0, 1) for a cell of a lattice and a stream k: the same for the same three integers, unrelated for
 * neighbours. Exact in 32-bit integers, so the GPU's `ghash` matches it bit for bit before the last division.
 */
export function ghash(i: number, j: number, k: number): number {
  let h = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(k, 2147483647)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * A seeded stream of values in [0, 1): mulberry32 (Tommy Ettinger, public domain), the generator his effects draw
 * their layouts from (bubbles, shards, prism cuts, k-means seeds), so a layout from a seed matches his.
 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The side of the value-noise lattice: noise repeats every 128 cells. */
export const NOISE_SIDE = 128;

let lattice: Float32Array | null = null;
/** The 128 × 128 values behind `valueNoise`, from a fixed xorshift stream: every pane of glass and brush grain is the same each time. */
export function noiseLattice(): Float32Array {
  if (lattice) return lattice;
  const g = new Float32Array(NOISE_SIDE * NOISE_SIDE);
  let r = 0x9e3779b9;
  for (let i = 0; i < g.length; i++) {
    r ^= r << 13;
    r ^= r >>> 17;
    r ^= r << 5;
    g[i] = (r >>> 0) / 4294967296;
  }
  return (lattice = g);
}

/** Smooth value noise in [0, 1): the lattice read with a smoothstep between cells, wrapping every 128 cells. */
export function valueNoise(x: number, y: number): number {
  const g = noiseLattice();
  const xi = Math.floor(x), yi = Math.floor(y), u = x - xi, v = y - yi;
  const x0 = xi & 127, x1 = (xi + 1) & 127, y0 = (yi & 127) << 7, y1 = ((yi + 1) & 127) << 7;
  const a = g[x0 + y0], b = g[x1 + y0], c = g[x0 + y1], d = g[x1 + y1];
  const su = u * u * (3 - 2 * u), sv = v * v * (3 - 2 * v);
  return a + (b - a) * su + (c - a) * sv + (a - b - c + d) * su * sv;
}
