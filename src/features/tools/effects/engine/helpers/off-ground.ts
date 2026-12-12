import { oklabOfBytes } from "./oklab";

// How far each cell stands off a plain ground, in colour: a quadratic surface (a gradient plus a vignette) per OKLab
// channel, fitted to the frame's edge ring by least squares four times, each time only to the ring cells within 0.04
// of the last fit. A ring that isn't mostly one smooth ground (a forest, a field, a busy room) gives none. Ported from
// the fit his Nov 29 fixes of Crosshatch and Contour each paste (`chSubject`, `ctSubject`, effects.js at dd71277):
// Crosshatch lays a light layer over the ground it finds, Contour outlines what stands off it.

const FEATURES = 6;

/**
 * Each cell's OKLab distance from the ground the edge ring makes, cols × rows, from a grid of RGBA bytes; null when
 * under 70% of the ring fits one ground, or the ring's middle cell is more than 0.025 off it.
 */
export function offGround(grid: ArrayLike<number>, cols: number, rows: number): Float32Array | null {
  const n = cols * rows, lab = new Float32Array(n * 3);
  for (let k = 0; k < n; k++) lab.set(oklabOfBytes(grid[k * 4], grid[k * 4 + 1], grid[k * 4 + 2]), k * 3);
  const ring = Math.max(1, Math.round(Math.min(cols, rows) * 0.06)), R: number[] = [];
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) if (x < ring || y < ring || x >= cols - ring || y >= rows - ring) R.push(y * cols + x);
  const features = (k: number, f: Float64Array) => {
    const u = (k % cols) / cols - 0.5, v = Math.floor(k / cols) / rows - 0.5;
    f[0] = 1;
    f[1] = u;
    f[2] = v;
    f[3] = u * u;
    f[4] = u * v;
    f[5] = v * v;
    return f;
  };
  const f = new Float64Array(FEATURES), model = [new Float64Array(FEATURES), new Float64Array(FEATURES), new Float64Array(FEATURES)];
  const distance = (k: number) => {
    features(k, f);
    let d = 0;
    for (let c = 0; c < 3; c++) {
      let g = 0;
      for (let a = 0; a < FEATURES; a++) g += model[c][a] * f[a];
      const e = lab[k * 3 + c] - g;
      d += e * e;
    }
    return Math.sqrt(d);
  };
  let inlying = new Uint8Array(R.length).fill(1), share = 1, middle = 1;
  for (let round = 0; round < 4; round++) {
    // the normal equations, with three right-hand sides (L, a, b), solved by Gauss-Jordan with partial pivoting
    const M = Array.from({ length: FEATURES }, () => new Float64Array(FEATURES + 3));
    R.forEach((k, q) => {
      if (!inlying[q]) return;
      features(k, f);
      for (let a = 0; a < FEATURES; a++) {
        for (let b = 0; b < FEATURES; b++) M[a][b] += f[a] * f[b];
        for (let c = 0; c < 3; c++) M[a][FEATURES + c] += f[a] * lab[k * 3 + c];
      }
    });
    for (let a = 0; a < FEATURES; a++) M[a][a] += 1e-6;
    for (let a = 0; a < FEATURES; a++) {
      let pivot = a;
      for (let r = a + 1; r < FEATURES; r++) if (Math.abs(M[r][a]) > Math.abs(M[pivot][a])) pivot = r;
      [M[a], M[pivot]] = [M[pivot], M[a]];
      const d = M[a][a];
      if (Math.abs(d) < 1e-12) return null;
      for (let c = a; c < FEATURES + 3; c++) M[a][c] /= d;
      for (let r = 0; r < FEATURES; r++) {
        if (r === a) continue;
        const by = M[r][a];
        if (by) for (let c = a; c < FEATURES + 3; c++) M[r][c] -= by * M[a][c];
      }
    }
    for (let c = 0; c < 3; c++) for (let a = 0; a < FEATURES; a++) model[c][a] = M[a][FEATURES + c];
    const residuals = Float64Array.from(R, distance);
    middle = Float64Array.from(residuals).sort()[residuals.length >> 1];
    inlying = Uint8Array.from(residuals, (d) => (d < 0.04 ? 1 : 0));
    share = inlying.reduce((s, v) => s + v, 0) / R.length;
  }
  if (share < 0.7 || middle > 0.025) return null;
  const D = new Float32Array(n);
  for (let k = 0; k < n; k++) D[k] = distance(k);
  return D;
}
