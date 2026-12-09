import type { Rgb } from "../colour";
import { mulberry32 } from "../random";
import { oklabOfBytes, unlab } from "./oklab";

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
  const n = px.length / 3, P = new Float32Array(n * 3), lab = new Uint8Array(n), F = fixed.length;
  for (let i = 0; i < n; i++) P.set(oklabOfBytes(px[i * 3] | 0, px[i * 3 + 1] | 0, px[i * 3 + 2] | 0), i * 3);
  const all = given ? [...fixed, ...given] : fixed;
  k = given ? all.length : Math.max(F + 1, Math.min(k, n));
  const C = new Float32Array(k * 3), best = new Float32Array(n).fill(Infinity), random = mulberry32(99);
  all.forEach((c, j) => C.set(oklabOfBytes(c[0], c[1], c[2]), j * 3));
  const d2 = (i: number, j: number) => {
    const a = P[i * 3] - C[j * 3], b = P[i * 3 + 1] - C[j * 3 + 1], c = P[i * 3 + 2] - C[j * 3 + 2];
    return a * a + b * b + c * c;
  };
  const assign = () => {
    for (let i = 0; i < n; i++) {
      let bj = 0, bd = Infinity;
      for (let j = 0; j < k; j++) {
        const d = d2(i, j);
        if (d < bd) {
          bd = d;
          bj = j;
        }
      }
      lab[i] = bj;
    }
  };
  if (!given) {
    let j = F;
    if (!j) {
      const f = (random() * n) | 0;
      C.set(P.subarray(f * 3, f * 3 + 3), 0);
      j = 1;
    }
    for (let q = 0; q < j; q++) for (let i = 0; i < n; i++) best[i] = Math.min(best[i], d2(i, q));
    for (; j < k; j++) {
      // k-means++ seeding: far colours first, so a small accent still gets its own entry
      let sum = 0;
      for (let i = 0; i < n; i++) sum += best[i];
      let t = random() * sum, i = 0;
      for (; i < n - 1 && (t -= best[i]) > 0; i++);
      C.set(P.subarray(i * 3, i * 3 + 3), j * 3);
      for (let q = 0; q < n; q++) best[q] = Math.min(best[q], d2(q, j));
    }
    for (let it = 0; it < 8; it++) {
      assign();
      const acc = new Float64Array(k * 4);
      for (let i = 0; i < n; i++) {
        const j = lab[i];
        acc[j * 4] += P[i * 3];
        acc[j * 4 + 1] += P[i * 3 + 1];
        acc[j * 4 + 2] += P[i * 3 + 2];
        acc[j * 4 + 3]++;
      }
      for (let j = F; j < k; j++) if (acc[j * 4 + 3]) for (let q = 0; q < 3; q++) C[j * 3 + q] = acc[j * 4 + q] / acc[j * 4 + 3];
    }
  }
  assign();
  return { lab, cols: Array.from({ length: k }, (_, j): Rgb => (j < all.length ? all[j] : unlab(C[j * 3], C[j * 3 + 1], C[j * 3 + 2]))) };
}

/** How far apart two colours look: their distance in OKLab. */
export function labGap(a: Rgb, b: Rgb): number {
  const p = oklabOfBytes(a[0], a[1], a[2]), q = oklabOfBytes(b[0], b[1], b[2]);
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}
