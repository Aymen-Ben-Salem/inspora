import { blur, clamp01 } from "../grid";

// A plain ground: a subject alone on a smooth, light backdrop (a product shot, a render on a soft gradient, a horse in
// fog). When the frame's edge ring is smooth and not dark, the ground is modelled from that ring (a Coons patch of its
// four sides, so a gradient or a vignette stays ground) and the subject is the tone's distance from it. Ported from
// his `groundLift` and its model as his Nov 29 fixes copy it (`linoGround`, effects.js at dd71277). Letterpress and
// Linocut read it here; so do effects in other categories that lift a subject off its ground.

/**
 * The k-th smallest of `values` (from 0): what values.slice().sort()[k] reads, found in linear time (Hoare's
 * selection, the middle of three as each pivot) instead of sorting. Reorders `values`.
 */
export function kthSmallest(values: Float32Array, k: number): number {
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
 * The model of a light field's ground (0..1 a cell): `k`, how plain and light the ground is (0 for a busy or dark
 * edge: a photo, no ground), and the subject as each cell's distance from the ground, 0..1 (its 97th percentile
 * is 1), or null with no ground.
 */
export function groundModel(T: ArrayLike<number>, cols: number, rows: number): { k: number; distance: Float32Array | null } {
  const ring = Math.max(1, Math.round(Math.min(cols, rows) * 0.06)), B = blur(T, cols, rows, Math.max(1, ring >> 1));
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
  const c00 = top[0], c10 = top[cols - 1], c01 = bot[0], c11 = bot[cols - 1], D = new Float32Array(cols * rows);
  for (let y = 0; y < rows; y++) {
    const v = y / Math.max(1, rows - 1);
    for (let x = 0; x < cols; x++) {
      const u = x / Math.max(1, cols - 1), i = y * cols + x;
      const g = (1 - v) * top[x] + v * bot[x] + (1 - u) * lef[y] + u * rig[y] - ((1 - u) * (1 - v) * c00 + u * (1 - v) * c10 + (1 - u) * v * c01 + u * v * c11);
      D[i] = Math.abs(T[i] - g);
    }
  }
  const top3 = Math.max(0.12, kthSmallest(D.slice(), Math.floor(D.length * 0.97)));
  for (let i = 0; i < D.length; i++) D[i] = clamp01(D[i] / top3);
  return { k, distance: D };
}

/**
 * A light field with a plain ground turned dark and its subject light (the tone becomes the distance from the
 * ground, handed over by how plain the ground is), so marks that stand for light fall on the subject, not on the
 * backdrop. A photo comes back as it was: the same array.
 */
export function groundLift(T: Float32Array, cols: number, rows: number): Float32Array {
  const { k, distance } = groundModel(T, cols, rows);
  if (!distance) return T;
  return T.map((t, i) => t + (distance[i] - t) * k);
}
