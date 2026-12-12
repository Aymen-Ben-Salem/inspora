// Exact distances on a grid (Felzenszwalb and Huttenlocher's distance transform): one line at a time, so a 2D
// transform is one pass down the columns and one along the rows. Depth scan and Sequin read it.

/** Far: a cell with nothing to measure from. */
export const INF = 1e12;

/** One line of Felzenszwalb and Huttenlocher's lower envelope: d[q] = min over p of (q − p)² + f[p], for q < len. */
export function envelope(f: Float64Array, d: Float64Array, v: Int32Array, z: Float64Array, len: number) {
  let k = 0;
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  for (let q = 1; q < len; q++) {
    let s: number;
    for (;;) {
      const p = v[k];
      s = (f[q] + q * q - (f[p] + p * p)) / (2 * q - 2 * p);
      if (s <= z[k] && k > 0) k--;
      else break;
    }
    if (s <= z[k]) {
      v[0] = q;
      z[0] = -INF;
      z[1] = INF;
      k = 0;
      continue;
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < len; q++) {
    while (z[k + 1] < q) k++;
    const p = v[k];
    d[q] = (q - p) * (q - p) + f[p];
  }
}
