import { blur, clamp01, smooth } from "../grid";

// A plain ground: a subject alone on a smooth, light backdrop (a product shot, a render on a soft gradient, a horse in
// fog). When the frame's edge ring is smooth and not dark, the ground is modelled from that ring (a Coons patch of its
// four sides, so a gradient or a vignette stays ground) and the subject is the tone's distance from it. Ported from
// the model in his `groundLift` as his Nov 29 fixes copy it (`linoGround`, effects.js at dd71277). Letterpress and
// Linocut read it here (aloneOnGround); Gooey halftone reads the ring's ground on each colour (ringGround).

/** The four sides of a field's edge ring, each averaged over the `ring` cells across it, and its corners. */
export type RingSides = { top: Float32Array; bot: Float32Array; lef: Float32Array; rig: Float32Array; c00: number; c10: number; c01: number; c11: number };

export function ringSides(B: ArrayLike<number>, cols: number, rows: number, ring: number): RingSides {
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
  return { top, bot, lef, rig, c00: top[0], c10: top[cols - 1], c01: bot[0], c11: bot[cols - 1] };
}

/** The Coons patch of a ring's sides at cell (x, y), u and v its place across the frame, 0..1, in doubles. */
export const coons = (s: RingSides, x: number, y: number, u: number, v: number) =>
  (1 - v) * s.top[x] + v * s.bot[x] + (1 - u) * s.lef[y] + u * s.rig[y] - ((1 - u) * (1 - v) * s.c00 + u * (1 - v) * s.c10 + (1 - u) * v * s.c01 + u * v * s.c11);

/**
 * The ground a field's edge ring makes, a cell at a time: each side of the frame averaged over the `ring` cells along
 * it, the four sides joined across the frame as a Coons patch, so a gradient or a vignette is ground too. Hand it the
 * field blurred. The patch is kept in doubles, as it is worked out.
 */
export function ringGround(B: ArrayLike<number>, cols: number, rows: number, ring: number): Float64Array {
  const s = ringSides(B, cols, rows, ring), G = new Float64Array(cols * rows);
  for (let y = 0; y < rows; y++) {
    const v = y / Math.max(1, rows - 1);
    for (let x = 0; x < cols; x++) G[y * cols + x] = coons(s, x, y, x / Math.max(1, cols - 1), v);
  }
  return G;
}

/**
 * The k-th smallest (from 0) of floats none of which is negative, as grid.ts `kthSmallest` finds it, without
 * reordering them: such floats' bits order as their values do, so two counts, by the bits' high and low halves, find it.
 */
function kthNotNegative(values: Float32Array, k: number): number {
  const bits = new Uint32Array(values.buffer, values.byteOffset, values.length), high = new Uint32Array(65536), low = new Uint32Array(65536);
  for (let i = 0; i < bits.length; i++) high[bits[i] >>> 16]++;
  let h = 0, before = 0;
  while (before + high[h] <= k) before += high[h++];
  for (let i = 0; i < bits.length; i++) if (bits[i] >>> 16 === h) low[bits[i] & 65535]++;
  let l = 0;
  while (before + low[l] <= k) before += low[l++];
  return new Float32Array(Uint32Array.of(((h << 16) | l) >>> 0).buffer)[0];
}

/**
 * A field's box blur of radius r (grid.ts `blur`) on the cells of its edge ring, `ring` cells wide, and 0 inside it.
 * Only the ring and r + 1 cells round it are blurred, a fraction of the field, and the ring gets the whole blur's values.
 */
export function ringBlur(T: ArrayLike<number>, cols: number, rows: number, ring: number, r: number): Float32Array {
  const B = new Float32Array(cols * rows);
  const part = (x0: number, x1: number, y0: number, y1: number) => {
    if (x1 <= x0 || y1 <= y0) return;
    const bx0 = Math.max(0, x0 - r - 1), bx1 = Math.min(cols, x1 + r + 1), by0 = Math.max(0, y0 - r - 1), by1 = Math.min(rows, y1 + r + 1), w = bx1 - bx0;
    const field = new Float32Array(w * (by1 - by0));
    for (let y = by0; y < by1; y++) for (let x = bx0; x < bx1; x++) field[(y - by0) * w + x - bx0] = T[y * cols + x];
    const P = blur(field, w, by1 - by0, r);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) B[y * cols + x] = P[(y - by0) * w + x - bx0];
  };
  const top = Math.min(ring, rows), bottom = Math.max(top, rows - ring);
  part(0, cols, 0, top);
  part(0, cols, bottom, rows);
  part(0, Math.min(ring, cols), top, bottom);
  part(Math.max(Math.min(ring, cols), cols - ring), cols, top, bottom);
  return B;
}

/**
 * The model of a light field's ground (0..1 a cell): `k`, how plain and light the ground is (0 for a busy or dark
 * edge: a photo, no ground), and the subject as each cell's distance from the ground, 0..1 (its 97th percentile
 * is 1), or null with no ground.
 */
export function groundModel(T: ArrayLike<number>, cols: number, rows: number): { k: number; distance: Float32Array | null } {
  const { ring, r } = edgeRing(cols, rows), B = ringBlur(T, cols, rows, ring, r), k = plainness(T, B, cols, rows, ring);
  if (!(k > 0)) return { k: 0, distance: null };
  const s = ringSides(B, cols, rows, ring), D = new Float32Array(cols * rows); // ringGround's patch, read as it is worked out
  for (let y = 0; y < rows; y++) {
    const v = y / Math.max(1, rows - 1);
    for (let x = 0; x < cols; x++) D[y * cols + x] = Math.abs(T[y * cols + x] - coons(s, x, y, x / Math.max(1, cols - 1), v));
  }
  const top3 = Math.max(0.12, kthNotNegative(D, Math.floor(D.length * 0.97)));
  for (let i = 0; i < D.length; i++) D[i] = clamp01(D[i] / top3);
  return { k, distance: D };
}

/** The edge ring a ground is read from: its width in cells, and the radius of the blur it is read through. */
export function edgeRing(cols: number, rows: number): { ring: number; r: number } {
  const ring = Math.max(1, Math.round(Math.min(cols, rows) * 0.06));
  return { ring, r: Math.max(1, ring >> 1) };
}

/**
 * How plain and light a field's edge ring is, 0..1: 0 for a busy or dark edge (a photo, no ground). `B` is the
 * field's ringBlur with edgeRing's ring and radius.
 */
export function plainness(T: ArrayLike<number>, B: Float32Array, cols: number, rows: number, ring: number): number {
  let busy = 0, mean = 0, n = 0;
  for (let y = 0; y < rows; y++) {
    const across = y < ring || y >= rows - ring; // a row of the ring's top or bottom side, or just its ends
    for (let x = 0; x < cols; x++) {
      if (!across && x === ring) x = Math.max(ring, cols - ring);
      const i = y * cols + x;
      busy += Math.abs(T[i] - B[i]);
      mean += B[i];
      n++;
    }
  }
  busy /= n;
  mean /= n;
  return clamp01((mean - 0.3) / 0.15) * clamp01((0.07 - busy) / 0.03);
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
