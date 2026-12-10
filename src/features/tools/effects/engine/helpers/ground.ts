import { blur, clamp01, smooth } from "../grid";

// A plain ground: a subject alone on a smooth, light backdrop (a product shot, a render on a soft gradient, a horse in
// fog). When the frame's edge ring is smooth and not dark, the ground is modelled from that ring (a Coons patch of its
// four sides, so a gradient or a vignette stays ground) and the subject is the tone's distance from it. Ported from
// the model in his `groundLift` as his Nov 29 fixes copy it (`linoGround`, effects.js at dd71277). Letterpress and
// Linocut read it here (aloneOnGround); Gooey halftone reads the ring's ground on each colour (ringGround).

/**
 * The k-th smallest of `values` (from 0): what values.slice().sort()[k] reads, found in linear time (Hoare's
 * selection, the middle of three as each pivot) instead of sorting. Reorders `values`.
 */
export function kthSmallest(values: Float32Array | Float64Array, k: number): number {
  let lo = 0, hi = values.length - 1;
  while (hi > lo) {
    const a = values[lo], b = values[(lo + hi) >> 1], c = values[hi];
    const pivot = a < b ? (b < c ? b : a < c ? c : a) : a < c ? a : b < c ? c : b;
    let i = lo, j = hi;
    while (i <= j) {
      while (values[i] < pivot) i++;
      while (values[j] > pivot) j--;
      if (i <= j) {
        const t = values[i];
        values[i++] = values[j];
        values[j--] = t;
      }
    }
    if (k <= j) hi = j;
    else if (k >= i) lo = i;
    else return values[k];
  }
  return values[k];
}

/**
 * The ground a field's edge ring makes, a cell at a time: each side of the frame averaged over the `ring` cells along
 * it, the four sides joined across the frame as a Coons patch, so a gradient or a vignette is ground too. Hand it the
 * field blurred. The patch is kept in doubles, as it is worked out.
 */
export function ringGround(B: ArrayLike<number>, cols: number, rows: number, ring: number): Float64Array {
  const top = new Float32Array(cols), bot = new Float32Array(cols), lef = new Float32Array(rows), rig = new Float32Array(rows);
  for (let x = 0; x < cols; x++) {
    let a = 0, c = 0;
    for (let y = 0; y < ring; y++) {
      a += B[y * cols + x];
      c += B[(rows - 1 - y) * cols + x];
    }
    top[x] = a / ring;
    bot[x] = c / ring;
  }
  for (let y = 0; y < rows; y++) {
    let a = 0, c = 0;
    for (let x = 0; x < ring; x++) {
      a += B[y * cols + x];
      c += B[y * cols + cols - 1 - x];
    }
    lef[y] = a / ring;
    rig[y] = c / ring;
  }
  const c00 = top[0], c10 = top[cols - 1], c01 = bot[0], c11 = bot[cols - 1], G = new Float64Array(cols * rows);
  for (let y = 0; y < rows; y++) {
    const v = y / Math.max(1, rows - 1);
    for (let x = 0; x < cols; x++) {
      const u = x / Math.max(1, cols - 1);
      G[y * cols + x] = (1 - v) * top[x] + v * bot[x] + (1 - u) * lef[y] + u * rig[y] - ((1 - u) * (1 - v) * c00 + u * (1 - v) * c10 + (1 - u) * v * c01 + u * v * c11);
    }
  }
  return G;
}

/**
 * The model of a light field's ground (0..1 a cell): `k`, how plain and light the ground is (0 for a busy or dark
 * edge: a photo, no ground), and the subject as each cell's distance from the ground, 0..1 (its 97th percentile
 * is 1), or null with no ground.
 */
export function groundModel(T: ArrayLike<number>, cols: number, rows: number): { k: number; distance: Float32Array | null } {
  const ring = Math.max(1, Math.round(Math.min(cols, rows) * 0.06)), B = blur(T, cols, rows, Math.max(1, ring >> 1));
  let busy = 0, mean = 0, n = 0;
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      if (x >= ring && x < cols - ring && y >= ring && y < rows - ring) continue;
      const i = y * cols + x;
      busy += Math.abs(T[i] - B[i]);
      mean += B[i];
      n++;
    }
  busy /= n;
  mean /= n;
  const k = clamp01((mean - 0.3) / 0.15) * clamp01((0.07 - busy) / 0.03);
  if (!(k > 0)) return { k: 0, distance: null };
  const G = ringGround(B, cols, rows, ring), D = new Float32Array(cols * rows);
  for (let i = 0; i < D.length; i++) D[i] = Math.abs(T[i] - G[i]);
  const top3 = Math.max(0.12, kthSmallest(D.slice(), Math.floor(D.length * 0.97)));
  for (let i = 0; i < D.length; i++) D[i] = clamp01(D[i] / top3);
  return { k, distance: D };
}

/**
 * The ground model kept for a subject standing alone on its ground: `k` handed down once over 13.5% of the frame
 * lies far from the ground, to nothing at 17%, so a portrait filling the frame isn't lifted off it.
 */
export function aloneOnGround(T: ArrayLike<number>, cols: number, rows: number): { k: number; distance: Float32Array | null } {
  const { k, distance } = groundModel(T, cols, rows);
  if (!distance) return { k, distance };
  let far = 0;
  for (const d of distance) if (d > 0.45) far++;
  return { k: k * smooth(0.17, 0.135, far / distance.length), distance };
}
