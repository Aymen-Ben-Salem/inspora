import { mulberry32 } from "../random";

// Blue-noise thresholds: a 64 × 64 map by void-and-cluster (Ulichney, 1993), a textbook method. Its ranks spread
// evenly with no grid (Bayer's) and no diagonal grain (interleaved gradient noise's), which is what an even stipple
// needs. Ported from his `blueNoise64` (effects.js at dd71277, Dither's Blue noise): the same seed and energy, so the
// map is his value for value. Made once a worker, in about 50 ms.

export const BLUE_SIDE = 64;
const SIGMA = 1.5, REACH = 7, SEED = 20261128, START = 0.1;

let made: Float32Array | null = null;

/** Each cell's threshold in (0, 1), rows top first: (rank + 0.5) / 4096. */
export function blueNoise(): Float32Array {
  if (made) return made;
  const G = BLUE_SIDE, N = G * G, random = mulberry32(SEED);
  // a toroidal Gaussian energy, cut at REACH cells
  const kx: number[] = [], ky: number[] = [], kw: number[] = [];
  for (let dy = -REACH; dy <= REACH; dy++)
    for (let dx = -REACH; dx <= REACH; dx++) {
      kx.push(dx);
      ky.push(dy);
      kw.push(Math.exp(-(dx * dx + dy * dy) / (2 * SIGMA * SIGMA)));
    }
  const E = new Float64Array(N), on = new Uint8Array(N);
  const put = (p: number, v: number) => {
    const px = p % G, py = (p / G) | 0;
    for (let k = 0; k < kw.length; k++) E[((py + ky[k] + G) % G) * G + ((px + kx[k] + G) % G)] += v * kw[k];
    on[p] = v > 0 ? 1 : 0;
  };
  const tightest = () => {
    let best = -1, most = -Infinity;
    for (let p = 0; p < N; p++)
      if (on[p] && E[p] > most) {
        most = E[p];
        best = p;
      }
    return best;
  };
  const emptiest = () => {
    let best = -1, least = Infinity;
    for (let p = 0; p < N; p++)
      if (!on[p] && E[p] < least) {
        least = E[p];
        best = p;
      }
    return best;
  };
  // the prototype: 10% of the cells at random, relaxed by moving the tightest cluster's point to the largest void
  // until they are the same cell
  const first = Math.round(N * START);
  for (let m = 0; m < first; ) {
    const p = (random() * N) | 0;
    if (!on[p]) {
      put(p, 1);
      m++;
    }
  }
  for (let round = 0; round < 4 * N; round++) {
    const c = tightest();
    put(c, -1);
    const v = emptiest();
    if (v === c) {
      put(c, 1);
      break;
    }
    put(v, 1);
  }
  const prototype = on.slice(), energy = E.slice(), rank = new Float32Array(N);
  // ranks down from the prototype, taking out the tightest cluster each time; then up to the end, filling the
  // largest void (the largest void of ones is the tightest cluster of zeros, so the paper's last two phases are one)
  for (let k = first - 1; k >= 0; k--) {
    const c = tightest();
    put(c, -1);
    rank[c] = k;
  }
  on.set(prototype);
  E.set(energy);
  for (let k = first; k < N; k++) {
    const v = emptiest();
    put(v, 1);
    rank[v] = k;
  }
  for (let p = 0; p < N; p++) rank[p] = (rank[p] + 0.5) / N;
  return (made = rank);
}
