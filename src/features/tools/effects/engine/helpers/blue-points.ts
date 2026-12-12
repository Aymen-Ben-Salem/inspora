import { mulberry32 } from "../random";

// Blue-noise points: a tile of 128 × 128 points, one a cell on average, ranked so that every first n of them are evenly
// spread (Mitchell's best-candidate method, on a torus, so the tile repeats without a seam). Keeping the points ranked
// below a density gives evenly spaced marks at any density: the spacing of a hand stipple, never the clumps and voids
// of random dots. Ported from his `blueTile` (effects.js at dd71277), the same seed and candidates, so Stipple,
// Pointillism and Iron filings place their marks where his do. Made once a worker, in about 30 ms.

/** The tile's side, in cells; the points' coordinates run over 0..TILE. */
export const TILE = 128;
const SEED = 20261112, CANDIDATES = 10;

let made: Float32Array | null = null;

/** The points in rank order, x then y, in cells of the tile (0..TILE). Read-only. */
export function bluePoints(): Float32Array {
  if (made) return made;
  const G = TILE, N = G * G, P = new Float32Array(N * 2), head = new Int32Array(N).fill(-1), next = new Int32Array(N), random = mulberry32(SEED);
  // the squared torus distance, in cells, to the nearest point so far; it stops as soon as one is no farther than `best`
  const nearest = (x: number, y: number, best: number) => {
    const ci = x | 0, cj = y | 0;
    let d = Infinity;
    for (let R = 0; R <= G / 2; R++) {
      if ((R - 1) * (R - 1) >= d) break;
      for (let j = cj - R; j <= cj + R; j++) {
        const step = j === cj - R || j === cj + R ? 1 : 2 * R || 1; // the ring of cells R out: whole top and bottom rows, the sides' two ends
        for (let i = ci - R; i <= ci + R; i += step)
          for (let p = head[((j + G) % G) * G + ((i + G) % G)]; p >= 0; p = next[p]) {
            let dx = Math.abs(P[p * 2] - x), dy = Math.abs(P[p * 2 + 1] - y);
            if (dx > G / 2) dx = G - dx;
            if (dy > G / 2) dy = G - dy;
            d = Math.min(d, dx * dx + dy * dy);
            if (d <= best) return d;
          }
      }
    }
    return d;
  };
  for (let n = 0; n < N; n++) {
    let bx = 0, by = 0, bd = -1;
    for (let c = 0; c < CANDIDATES; c++) {
      const x = random() * G, y = random() * G, d = n ? nearest(x, y, bd) : 1;
      if (d > bd) {
        bd = d;
        bx = x;
        by = y;
      }
    }
    P[n * 2] = bx;
    P[n * 2 + 1] = by;
    const cell = (by | 0) * G + (bx | 0);
    next[n] = head[cell];
    head[cell] = n;
  }
  return (made = P);
}
