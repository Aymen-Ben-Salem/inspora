import { blur, clamp01, stretchedLight } from "../grid";

// The picture's light with an edge-aware local contrast. The plain light field (grid.ts lightField) sharpens against a
// wide blur: next to a strong edge, such as a dark subject on a grey ground, that blur spreads across the edge and lifts
// the ground into a pale halo, and the subject loses its outline. Here the blur is a guided filter (He, Sun and Tang,
// "Guided Image Filtering", 2010, with the light as its own guide): across a strong edge it follows the light, so there
// is no halo, and over weak edges (a white bust on a pale wall) it is a plain mean, so those are still pushed apart.
// Ported from his `toneEA` (effects.js at dd71277, the Nov 29 fixes), which Newsprint, Letterpress, Linocut and
// Typewriter use.

/**
 * A sampled picture's light per cell, 0..1, before Contrast and Light: stretched between its 1st and 99th percentiles,
 * then given `amount` of edge-aware local contrast (the plain light field uses 0.6). `eps` is the guided filter's
 * edge threshold, a variance: edges stronger than about its square root are followed. `rgba` is the grid as bytes.
 * The local contrast is `guided` (below) with the light as its own guide, written out: two blurs where it takes four.
 */
export function lightFieldEA(rgba: ArrayLike<number>, cols: number, rows: number, amount = 0.6, eps = 0.01): Float32Array {
  const L = stretchedLight(rgba, cols, rows), n = cols * rows;
  if (rows <= 2 || amount <= 0) return L;
  const r = Math.max(1, Math.round(Math.min(cols, rows) * 0.05)), squares = new Float32Array(n);
  for (let i = 0; i < n; i++) squares[i] = L[i] * L[i];
  const mean = blur(L, cols, rows, r), meanSquare = blur(squares, cols, rows, r), A = new Float32Array(n), B = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const v = Math.max(0, meanSquare[i] - mean[i] * mean[i]), a = v / (v + eps);
    A[i] = a;
    B[i] = mean[i] * (1 - a);
  }
  const mA = blur(A, cols, rows, r), mB = blur(B, cols, rows, r);
  for (let i = 0; i < n; i++) L[i] = clamp01(L[i] + amount * (L[i] - (mA[i] * L[i] + mB[i])));
  return L;
}

const fields = new WeakMap<Uint8Array, Map<string, Float32Array>>();

/** A grid's edge-aware light field, worked out once per grid, amount and eps (a drag of Contrast reads it again). Read-only. */
export function fieldEAOf(grid: Uint8Array, cols: number, rows: number, amount = 0.6, eps = 0.01): Float32Array {
  let byKey = fields.get(grid);
  if (!byKey) fields.set(grid, (byKey = new Map()));
  const key = `${cols}|${amount}|${eps}`;
  let field = byKey.get(key);
  if (!field) byKey.set(key, (field = lightFieldEA(grid, cols, rows, amount, eps)));
  return field;
}

/**
 * The guided filter itself (He, Sun and Tang): `P` smoothed over boxes of radius r, following the edges of the guide
 * `I`. Where I varies by much more than √eps, the result keeps I's edges; where it is flat, it is P's mean. With I = P
 * it smooths texture and noise but keeps strong edges (Contour and Line art use it so); Screen print smooths each OKLab
 * channel guided by lightness.
 */
export function guided(I: ArrayLike<number>, P: ArrayLike<number>, cols: number, rows: number, r: number, eps: number): Float32Array {
  return guidedEach(I, [P], cols, rows, r, eps)[0];
}

/**
 * `guided` for several fields under one guide, its own means worked out once: the same results, two blurs fewer a
 * field, and two more for a field that is the guide itself.
 */
export function guidedEach(I: ArrayLike<number>, Ps: readonly ArrayLike<number>[], cols: number, rows: number, r: number, eps: number): Float32Array[] {
  const n = cols * rows, II = new Float32Array(n);
  for (let i = 0; i < n; i++) II[i] = I[i] * I[i];
  const mI = blur(I, cols, rows, r), mII = blur(II, cols, rows, r);
  return Ps.map((P) => {
    let mP = mI, mIP = mII;
    if (P !== I) {
      const IP = new Float32Array(n);
      for (let i = 0; i < n; i++) IP[i] = I[i] * P[i];
      mP = blur(P, cols, rows, r);
      mIP = blur(IP, cols, rows, r);
    }
    const A = new Float32Array(n), B = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = (mIP[i] - mI[i] * mP[i]) / (mII[i] - mI[i] * mI[i] + eps);
      A[i] = a;
      B[i] = mP[i] - a * mI[i];
    }
    const mA = blur(A, cols, rows, r), mB = blur(B, cols, rows, r), out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = mA[i] * I[i] + mB[i];
    return out;
  });
}
