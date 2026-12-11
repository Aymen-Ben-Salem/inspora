// Work on small grids on the CPU: a picture sampled down to cols × rows cells (by the GPU, see gpu/passes.ts) and the
// fields effects make from it. Ported from his effects.js (`blur`, `bilinear`, `tone`, `coverage`); the tone curve every
// grid effect shares lives here, so each effect reads the picture's light the same way.

export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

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
export const smooth = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** A box blur of radius r, across then down, edges clamped: running sums, so its cost doesn't grow with r. */
export function blur(g: ArrayLike<number>, cols: number, rows: number, r: number): Float32Array {
  const t = new Float32Array(g.length), o = new Float32Array(g.length), inv = 1 / (2 * r + 1), C1 = cols - 1, R1 = rows - 1;
  // the cells whose window lies inside the row need no clamping: x in [lo, hi)
  const lo = Math.min(cols, r), hi = Math.max(lo, cols - r - 1);
  for (let y = 0; y < rows; y++) {
    const row = y * cols;
    let acc = 0, x = 0;
    for (let i = -r; i <= r; i++) acc += g[row + (i < 0 ? 0 : i > C1 ? C1 : i)];
    for (; x < lo; x++) {
      t[row + x] = acc * inv;
      const a = x + r + 1, b = x - r;
      acc += g[row + (a > C1 ? C1 : a)] - g[row + (b < 0 ? 0 : b)];
    }
    for (let k = row + x, e = row + hi; k < e; k++) {
      t[k] = acc * inv;
      acc += g[k + r + 1] - g[k - r];
    }
    for (x = hi; x < cols; x++) {
      t[row + x] = acc * inv;
      const a = x + r + 1, b = x - r;
      acc += g[row + (a > C1 ? C1 : a)] - g[row + (b < 0 ? 0 : b)];
    }
  }
  const acc = new Float64Array(cols);
  for (let y = -r; y <= r; y++) {
    const row = (y < 0 ? 0 : y > R1 ? R1 : y) * cols;
    for (let x = 0; x < cols; x++) acc[x] += t[row + x];
  }
  for (let y = 0; y < rows; y++) {
    const ro = y * cols, a = y + r + 1, b = y - r, ra = (a > R1 ? R1 : a) * cols, rb = (b < 0 ? 0 : b) * cols;
    for (let x = 0; x < cols; x++) {
      o[ro + x] = acc[x] * inv;
      acc[x] += t[ra + x] - t[rb + x];
    }
  }
  return o;
}

/** Three box blurs: close to a Gaussian of σ = √(r(r + 1)). */
export const blur3 = (g: ArrayLike<number>, cols: number, rows: number, r: number) => blur(blur(blur(g, cols, rows, r), cols, rows, r), cols, rows, r);

/** A grid read between its cells; x and y in cells (a cell's centre is at i + 0.5), edges clamped. */
export function bilinear(grid: ArrayLike<number>, cols: number, rows: number, x: number, y: number): number {
  x = Math.max(0, Math.min(cols - 1, x - 0.5));
  y = Math.max(0, Math.min(rows - 1, y - 0.5));
  const x0 = x | 0, y0 = y | 0, x1 = Math.min(cols - 1, x0 + 1), y1 = Math.min(rows - 1, y0 + 1), fx = x - x0, fy = y - y0;
  const a = grid[y0 * cols + x0], b = grid[y0 * cols + x1], c = grid[y1 * cols + x0], d = grid[y1 * cols + x1];
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

/** Where `bilinear` reads a grid `cols` cells across at x = at(i), for each i < n: the cells either side and the second's weight. */
export type Taps = { readonly a: Int32Array; readonly b: Int32Array; readonly f: Float64Array };
export function taps(cols: number, n: number, at: (i: number) => number): Taps {
  const a = new Int32Array(n), b = new Int32Array(n), f = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const x = Math.max(0, Math.min(cols - 1, at(i) - 0.5)), x0 = x | 0;
    a[i] = x0;
    b[i] = Math.min(cols - 1, x0 + 1);
    f[i] = x - x0;
  }
  return { a, b, f };
}

/** `bilinear` at the i-th of the column taps X and the j-th of the row taps Y: the same value, for loops over every cell. */
export function bilinearAt(grid: ArrayLike<number>, cols: number, X: Taps, i: number, Y: Taps, j: number): number {
  const x0 = X.a[i], x1 = X.b[i], fx = X.f[i], r0 = Y.a[j] * cols, r1 = Y.b[j] * cols, fy = Y.f[j];
  const a = grid[r0 + x0], b = grid[r0 + x1], c = grid[r1 + x0], d = grid[r1 + x1];
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

/**
 * A sampled picture's light per cell, 0 (black) to 1 (white), before Contrast and Light: stretched between its 1st and
 * 99th percentiles, so a dull photo and a punchy one both span the range, then given local contrast (a wide unsharp
 * mask, so a white bust on a pale wall keeps its shape). `rgba` is the grid as bytes, four a cell.
 */
export function lightField(rgba: ArrayLike<number>, cols: number, rows: number): Float32Array {
  const L = stretchedLight(rgba, cols, rows), n = cols * rows;
  if (rows > 2) {
    const r = Math.max(1, Math.round(Math.min(cols, rows) * 0.05)), B = blur(blur(L, cols, rows, r), cols, rows, r);
    for (let i = 0; i < n; i++) L[i] = clamp01(L[i] + 0.6 * (L[i] - B[i]));
  }
  return L;
}

/** A sampled picture's light per cell, 0..1, stretched between its 1st and 99th percentiles: lightField before its local contrast. */
export function stretchedLight(rgba: ArrayLike<number>, cols: number, rows: number): Float32Array {
  const n = cols * rows, L = new Float32Array(n);
  for (let i = 0; i < n; i++) L[i] = (0.2126 * rgba[i * 4] + 0.7152 * rgba[i * 4 + 1] + 0.0722 * rgba[i * 4 + 2]) / 255;
  const { from, span } = stretchOf(rgba, n);
  for (let i = 0; i < n; i++) L[i] = clamp01((L[i] - from) / span);
  return L;
}

/**
 * The stretch stretchedLight gives a grid of RGBA bytes (n cells): its light's 1st percentile goes to 0 and its 99th
 * to 1, as (light - from) / span, never more than five times, so a flat picture isn't stretched into noise. The light
 * is binned in full precision, as his `tone` bins it.
 */
export function stretchOf(rgba: ArrayLike<number>, n: number): { from: number; span: number } {
  const hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) hist[Math.min(255, (((0.2126 * rgba[i * 4] + 0.7152 * rgba[i * 4 + 1] + 0.0722 * rgba[i * 4 + 2]) / 255) * 255) | 0)]++;
  let lo = 0, hi = 255;
  for (let c = 0; lo < 255 && (c += hist[lo]) < n * 0.01; ) lo++;
  for (let c = 0; hi > 0 && (c += hist[hi]) < n * 0.01; ) hi--;
  const span = Math.max(0.2, (hi - lo) / 255);
  return { from: Math.min(lo / 255, 1 - span), span };
}

/**
 * Contrast and Light rounded to 1e-4, far finer than their sliders' steps of 0.01: what an effect's analysis on the
 * CPU reads and is kept under, so a change too small to show (a layer drawn again a hair apart) reuses it.
 */
export function steadyTone<T extends { readonly contrast: number; readonly light: number }>(tone: T): T {
  return { ...tone, contrast: Math.round(tone.contrast * 1e4) / 1e4, light: Math.round(tone.light * 1e4) / 1e4 };
}

/** Contrast and Light on a light field: a new field. */
export function toned(field: ArrayLike<number>, contrast: number, light: number): Float32Array {
  const out = new Float32Array(field.length);
  for (let i = 0; i < field.length; i++) out[i] = clamp01((field[i] - 0.5) * contrast + 0.5 + light);
  return out;
}

/**
 * A grid's colours after Contrast, Light and Invert (his `tuned`): sRGB 0..255, three a cell, from the grid's RGBA
 * bytes. Effects that pick inks from the picture's own colours read it: Screen print, Comic, the mosaics.
 */
export function tunedColours(rgba: ArrayLike<number>, tone: { readonly contrast: number; readonly light: number; readonly invert: boolean }): Float32Array {
  const n = rgba.length / 4, out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++)
    for (let j = 0; j < 3; j++) {
      const v = clamp01((rgba[i * 4 + j] / 255 - 0.5) * tone.contrast + 0.5 + tone.light);
      out[i * 3 + j] = (tone.invert ? 1 - v : v) * 255;
    }
  return out;
}

/** How much ink each cell needs, 0..1: the toned light, turned round unless the marks stand for light. */
export function coverage(field: ArrayLike<number>, contrast: number, light: number, lightMarks: boolean): Float32Array {
  const out = toned(field, contrast, light);
  if (!lightMarks) for (let i = 0; i < out.length; i++) out[i] = 1 - out[i];
  return out;
}
