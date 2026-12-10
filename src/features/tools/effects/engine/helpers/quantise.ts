import type { Rgb } from "../colour";
import { mulberry32 } from "../random";
import { oklabOfBytes, oklabOfBytesInto, unlab } from "./oklab";

// A few colours that stand for a picture's many, picked in OKLab where distances look even: his `quantise`
// (effects.js at dd71277). Screen print and Comic print with them; the mosaic, pixel and stitch looks of other
// categories use it too.

/** The colours chosen and each cell's colour: an index into `cols`. */
export type Quantised = { readonly lab: Uint8Array; readonly cols: Rgb[] };

/**
 * A palette of k colours for the cells (`px`: sRGB 0..255, three a cell), by k-means++ in OKLab from a fixed seed, so
 * the same picture always gets the same colours. `fixed` colours (the paper) hold still as the first entries, so cells
 * near the paper stay bare. A `given` palette skips the search: each cell takes the nearest of the fixed and given
 * colours.
 */
export function quantise(px: ArrayLike<number>, k: number, fixed: readonly Rgb[] = [], given: readonly Rgb[] | null = null): Quantised {
  // A cell's distances are its colour's, so they are worked out once a colour (whole bytes, as OKLab in P): a picture's
  // cells repeat their colours 2 to 6 times. The sums and the seeding still run over the cells in order, so the
  // result is as if every cell were measured.
  const n = px.length / 3, bits = Math.max(4, Math.ceil(Math.log2(2 * n + 1))), mask = (1 << bits) - 1, slots = new Int32Array(mask + 1).fill(-1), slotColour = new Int32Array(mask + 1);
  const colourOf = new Int32Array(n), P = new Float32Array(n * 3);
  let m = 0; // colours
  for (let i = 0; i < n; i++) {
    const r = px[i * 3] | 0, g = px[i * 3 + 1] | 0, b = px[i * 3 + 2] | 0, key = (r << 16) | (g << 8) | b;
    let h = Math.imul(key, 0x9e3779b1) >>> (32 - bits);
    while (slots[h] !== -1 && slots[h] !== key) h = (h + 1) & mask;
    if (slots[h] === -1) {
      slots[h] = key;
      slotColour[h] = m;
      oklabOfBytesInto(r, g, b, P, m * 3);
      m++;
    }
    colourOf[i] = slotColour[h];
  }
  // the loops below read these as constants (a closure's mutable variable is read from memory at every step)
  const F = fixed.length, all = given ? [...fixed, ...given] : fixed, K = given ? all.length : Math.max(F + 1, Math.min(k, n)), M = m;
  const C = new Float32Array(K * 3), best = new Float32Array(M).fill(Infinity), near = new Uint8Array(M), random = mulberry32(99);
  all.forEach((c, j) => C.set(oklabOfBytes(c[0], c[1], c[2]), j * 3));
  // Bounds that let a round skip a colour that can't have changed entry (Hamerly's k-means): `upper` is at least its
  // distance to its own entry, `lower` at most its distance to any other. A colour is measured again unless its own
  // entry is nearer by a clear margin, so it takes the entry measuring every distance would give, ties included.
  const upper = new Float64Array(M), lower = new Float64Array(M), half = new Float64Array(K), MARGIN = 1e-9;
  let bounded = false;
  /** Each colour to its nearest entry; whether any changed. */
  const assign = () => {
    let changed = false;
    if (bounded)
      for (let j = 0; j < K; j++) {
        let nearest = Infinity;
        for (let q = 0; q < K; q++) if (q !== j) nearest = Math.min(nearest, Math.hypot(C[j * 3] - C[q * 3], C[j * 3 + 1] - C[q * 3 + 1], C[j * 3 + 2] - C[q * 3 + 2]));
        half[j] = nearest / 2;
      }
    for (let u = 0, p = 0; u < M; u++, p += 3) {
      const x = P[p], y = P[p + 1], z = P[p + 2];
      if (bounded && upper[u] + MARGIN < Math.max(lower[u], half[near[u]])) continue;
      let bj = 0, bd = Infinity, second = Infinity;
      for (let j = 0, c = 0; j < K; j++, c += 3) {
        const da = x - C[c], db = y - C[c + 1], dc = z - C[c + 2], d = da * da + db * db + dc * dc;
        if (d < bd) {
          second = bd;
          bd = d;
          bj = j;
        } else if (d < second) second = d;
      }
      upper[u] = Math.sqrt(bd);
      lower[u] = Math.sqrt(second);
      if (near[u] !== bj) changed = true;
      near[u] = bj;
    }
    bounded = true;
    return changed;
  };
  /** Moves the bounds by how far each entry moved from `was`: its own entry's move out, the largest other move in. */
  const moved = (was: Float32Array) => {
    const step = new Float64Array(K);
    let top = 0, topAt = -1, next = 0;
    for (let j = 0; j < K; j++) {
      step[j] = Math.hypot(C[j * 3] - was[j * 3], C[j * 3 + 1] - was[j * 3 + 1], C[j * 3 + 2] - was[j * 3 + 2]);
      if (step[j] > top) {
        next = top;
        top = step[j];
        topAt = j;
      } else if (step[j] > next) next = step[j];
    }
    for (let u = 0; u < M; u++) {
      const a = near[u];
      upper[u] += step[a];
      lower[u] -= a === topAt ? next : top;
    }
  };
  /** Lowers each colour's distance to its nearest entry so far by entry j's. */
  const nearer = (j: number) => {
    const cx = C[j * 3], cy = C[j * 3 + 1], cz = C[j * 3 + 2];
    for (let u = 0, p = 0; u < M; u++, p += 3) {
      const da = P[p] - cx, db = P[p + 1] - cy, dc = P[p + 2] - cz, d = da * da + db * db + dc * dc;
      if (d < best[u]) best[u] = d;
    }
  };
  if (!given) {
    let j = F;
    if (!j) {
      const f = colourOf[(random() * n) | 0];
      C.set(P.subarray(f * 3, f * 3 + 3), 0);
      j = 1;
    }
    for (let q = 0; q < j; q++) nearer(q);
    for (; j < K; j++) {
      // k-means++ seeding: far colours first, so a small accent still gets its own entry
      let sum = 0;
      for (let i = 0; i < n; i++) sum += best[colourOf[i]];
      let t = random() * sum, i = 0;
      for (; i < n - 1 && (t -= best[colourOf[i]]) > 0; i++);
      const f = colourOf[i];
      C.set(P.subarray(f * 3, f * 3 + 3), j * 3);
      nearer(j);
    }
    // eight rounds, or fewer once no colour changes entry: the entries are settled then, and more rounds change nothing
    near.fill(255);
    for (let it = 0; it < 8; it++) {
      if (!assign()) break;
      const acc = new Float64Array(K * 4);
      for (let i = 0; i < n; i++) {
        const u = colourOf[i], q = near[u] * 4;
        acc[q] += P[u * 3];
        acc[q + 1] += P[u * 3 + 1];
        acc[q + 2] += P[u * 3 + 2];
        acc[q + 3]++;
      }
      const was = C.slice();
      for (let j = F; j < K; j++) if (acc[j * 4 + 3]) for (let q = 0; q < 3; q++) C[j * 3 + q] = acc[j * 4 + q] / acc[j * 4 + 3];
      moved(was);
    }
  }
  assign();
  const lab = new Uint8Array(n);
  for (let i = 0; i < n; i++) lab[i] = near[colourOf[i]];
  return { lab, cols: Array.from({ length: K }, (_, j): Rgb => (j < all.length ? all[j] : unlab(C[j * 3], C[j * 3 + 1], C[j * 3 + 2]))) };
}

/** How far apart two colours look: their distance in OKLab. */
export function labGap(a: Rgb, b: Rgb): number {
  const p = oklabOfBytes(a[0], a[1], a[2]), q = oklabOfBytes(b[0], b[1], b[2]);
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}
