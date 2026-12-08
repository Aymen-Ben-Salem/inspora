/*
 * THROWAWAY: Image Effects ticket 03, the engine test (/tools/effects/dev/engine-test). Ticket 04 deletes this
 * folder; nothing outside the test page imports it.
 *
 * The five test effects on the CPU, as plain functions over RGBA bytes, so the same code runs on the page's
 * thread, in one worker, or split across several. Written in our own code from the maths of the final versions
 * in Marko's press tool (dd71277; origin check passed for all five), far enough to measure honestly: the same
 * grids, passes and reads per pixel as his, at his defaults. Not the shipping code and not checked for parity.
 *
 * An effect runs in stages: `prepare` does the serial part (grids, pyramids, tables) and each later stage runs
 * over a range of rows, so a band of rows can go to another worker.
 */

export type Pixels = { width: number; height: number; data: Uint8ClampedArray };
export type EffectId = "halftone" | "dither" | "paint" | "glass" | "focus";
export const EFFECT_IDS: readonly EffectId[] = ["halftone", "dither", "paint", "glass", "focus"];
export type Settings = Record<string, number | string>;

/** His defaults, plus the kind each test measures (Dither: error diffusion; Glass: Reeded). */
export const DEFAULTS: Record<EffectId, Settings> = {
  halftone: { detail: 96, angle: 45, ink: "#1e1e1d", paper: "#efebe2", contrast: 1.1, bright: 0, grain: 0.3 },
  dither: { detail: 240, method: "floyd", levels: 2, ink: "#1e1e1d", paper: "#f5f3ee", contrast: 1.1, bright: 0, grain: 0.15 },
  paint: { brush: 0.5, strokes: 0.6, contrast: 1.05, bright: 0, grain: 0.12 },
  glass: { ribs: 40, angle: 0, depth: 0.25, frost: 0.15, split: 0.1, highlight: 0.5, contrast: 1, bright: 0, grain: 0 },
  focus: { at: 0.45, reach: 0.45, amount: 0.8, contrast: 1, bright: 0, grain: 0.08 },
};

/** The setting a drag moves in the drag test, its range, and whether moving it redoes the effect's grid. */
export const DRAG: Record<EffectId, { key: string; from: number; to: number }> = {
  halftone: { key: "detail", from: 70, to: 130 },
  dither: { key: "detail", from: 180, to: 300 },
  paint: { key: "brush", from: 0.3, to: 0.7 },
  glass: { key: "depth", from: 0.1, to: 0.5 },
  focus: { key: "at", from: 0.3, to: 0.6 },
};

const num = (s: Settings, k: string) => Number(s[k]);
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const rgbOf = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];

// ---------------------------------------------------------------- sampling

type Weights = { first: Int32Array; count: Int32Array; offset: Int32Array; w: Float32Array };
/** Area weights for shrinking `from` samples to `to` (each output averages the input span it covers). */
function areaWeights(from: number, to: number): Weights {
  const scale = from / to, first = new Int32Array(to), count = new Int32Array(to), offset = new Int32Array(to), w: number[] = [];
  for (let i = 0; i < to; i++) {
    const a = i * scale, b = Math.min(from, (i + 1) * scale), f = Math.floor(a), l = Math.min(from, Math.ceil(b));
    first[i] = f; count[i] = l - f; offset[i] = w.length;
    for (let j = f; j < l; j++) w.push((Math.min(b, j + 1) - Math.max(a, j)) / (b - a));
  }
  return { first, count, offset, w: Float32Array.from(w) };
}

/** The picture averaged down to w × h (w ≤ width, h ≤ height). */
export function shrink(src: Pixels, w: number, h: number): Uint8ClampedArray {
  const { width: W, height: H, data } = src, hx = areaWeights(W, w), hy = areaWeights(H, h);
  const out = new Uint8ClampedArray(w * h * 4), acc = new Float32Array(w * 3);
  for (let y = 0; y < h; y++) {
    acc.fill(0);
    for (let k = 0; k < hy.count[y]; k++) {
      const base = (hy.first[y] + k) * W * 4, wy = hy.w[hy.offset[y] + k];
      for (let x = 0; x < w; x++) {
        let r = 0, g = 0, b = 0;
        const f = hx.first[x], o = hx.offset[x], c = hx.count[x];
        for (let j = 0; j < c; j++) {
          const i = base + (f + j) * 4, wx = hx.w[o + j];
          r += data[i] * wx; g += data[i + 1] * wx; b += data[i + 2] * wx;
        }
        acc[x * 3] += r * wy; acc[x * 3 + 1] += g * wy; acc[x * 3 + 2] += b * wy;
      }
    }
    for (let x = 0, o = y * w * 4; x < w; x++, o += 4) {
      out[o] = acc[x * 3]; out[o + 1] = acc[x * 3 + 1]; out[o + 2] = acc[x * 3 + 2]; out[o + 3] = 255;
    }
  }
  return out;
}

/** The picture and its halvings down to 64 px: a grid is sampled from the smallest level still twice its size. */
export function pyramid(src: Pixels): Pixels[] {
  const levels = [src];
  for (let l = src; l.width > 64 && l.height > 64; ) {
    const w = Math.max(1, Math.round(l.width / 2)), h = Math.max(1, Math.round(l.height / 2));
    l = { width: w, height: h, data: shrink(l, w, h) };
    levels.push(l);
  }
  return levels;
}

export function sampleGrid(levels: Pixels[], cols: number, rows: number): Uint8ClampedArray {
  let level = levels[0];
  for (const l of levels) if (l.width >= cols * 2 && l.height >= rows * 2) level = l;
  if (level.width === cols && level.height === rows) return level.data.slice();
  return shrink(level, cols, rows);
}

/** Bilinear read of a grid at (x, y) in cell units, cell centres at +0.5, clamped to the edge cells. */
function bilinear(g: Float32Array, cols: number, rows: number, x: number, y: number): number {
  x -= 0.5; y -= 0.5;
  x = x < 0 ? 0 : x > cols - 1 ? cols - 1 : x;
  y = y < 0 ? 0 : y > rows - 1 ? rows - 1 : y;
  const x0 = x | 0, y0 = y | 0, x1 = x0 + 1 < cols ? x0 + 1 : x0, y1 = y0 + 1 < rows ? y0 + 1 : y0, fx = x - x0, fy = y - y0;
  const a = g[y0 * cols + x0], b = g[y0 * cols + x1], c = g[y1 * cols + x0], d = g[y1 * cols + x1];
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

// ---------------------------------------------------------------- blurs (ours)

/** A box blur of radius r over a float grid, rows then columns, by running sums: the same cost at any radius. */
export function boxBlur(g: Float32Array, w: number, h: number, r: number): Float32Array {
  const t = new Float32Array(g.length), o = new Float32Array(g.length), inv = 1 / (2 * r + 1), w1 = w - 1, h1 = h - 1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let acc = 0;
    for (let x = -r; x <= r; x++) acc += g[row + (x < 0 ? 0 : x > w1 ? w1 : x)];
    for (let x = 0; x < w; x++) {
      t[row + x] = acc * inv;
      const add = x + r + 1, sub = x - r;
      acc += g[row + (add > w1 ? w1 : add)] - g[row + (sub < 0 ? 0 : sub)];
    }
  }
  const col = new Float64Array(w);
  for (let y = -r; y <= r; y++) {
    const row = (y < 0 ? 0 : y > h1 ? h1 : y) * w;
    for (let x = 0; x < w; x++) col[x] += t[row + x];
  }
  for (let y = 0; y < h; y++) {
    const out = y * w, add = Math.min(h1, y + r + 1) * w, sub = Math.max(0, y - r) * w;
    for (let x = 0; x < w; x++) {
      o[out + x] = col[x] * inv;
      col[x] += t[add + x] - t[sub + x];
    }
  }
  return o;
}
/** Three boxes: close to a Gaussian. */
export const box3 = (g: Float32Array, w: number, h: number, r: number) => boxBlur(boxBlur(boxBlur(g, w, h, r), w, h, r), w, h, r);

/** A separable Gaussian with a full kernel (3σ each side): the cost grows with the radius. */
export function gaussian(g: Float32Array, w: number, h: number, sigma: number): Float32Array {
  const r = Math.max(1, Math.ceil(sigma * 3)), k = new Float32Array(2 * r + 1);
  let sum = 0;
  for (let i = -r; i <= r; i++) sum += k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma));
  for (let i = 0; i < k.length; i++) k[i] /= sum;
  const t = new Float32Array(g.length), o = new Float32Array(g.length), w1 = w - 1, h1 = h - 1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let a = 0;
      for (let i = -r; i <= r; i++) { const xx = x + i; a += g[row + (xx < 0 ? 0 : xx > w1 ? w1 : xx)] * k[i + r]; }
      t[row + x] = a;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let a = 0;
      for (let i = -r; i <= r; i++) { const yy = y + i; a += t[(yy < 0 ? 0 : yy > h1 ? h1 : yy) * w + x] * k[i + r]; }
      o[y * w + x] = a;
    }
  }
  return o;
}

/** RGB planes of a picture, as floats, and back: the blur bench blurs each plane. */
export function planes(p: Pixels): Float32Array[] {
  const n = p.width * p.height, out = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  for (let i = 0; i < n; i++) { out[0][i] = p.data[i * 4]; out[1][i] = p.data[i * 4 + 1]; out[2][i] = p.data[i * 4 + 2]; }
  return out;
}
export function fromPlanes(c: Float32Array[], out: Uint8ClampedArray) {
  for (let i = 0; i < c[0].length; i++) { out[i * 4] = c[0][i]; out[i * 4 + 1] = c[1][i]; out[i * 4 + 2] = c[2][i]; out[i * 4 + 3] = 255; }
  return out;
}

// ---------------------------------------------------------------- tone and grain

/** Tone 0..1 per cell: stretched between the 1st and 99th percentile, local contrast, then Contrast and Light. */
export function tone(grid: Uint8ClampedArray, cols: number, rows: number, contrast: number, bright: number): Float32Array {
  const n = cols * rows, L = new Float32Array(n), hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) {
    const l = (0.2126 * grid[i * 4] + 0.7152 * grid[i * 4 + 1] + 0.0722 * grid[i * 4 + 2]) / 255;
    L[i] = l;
    hist[Math.min(255, (l * 255) | 0)]++;
  }
  let lo = 0, hi = 255;
  for (let c = 0; lo < 255 && (c += hist[lo]) < n * 0.01; ) lo++;
  for (let c = 0; hi > 0 && (c += hist[hi]) < n * 0.01; ) hi--;
  const span = Math.max(0.2, (hi - lo) / 255), a = Math.min(lo / 255, 1 - span);
  for (let i = 0; i < n; i++) L[i] = clamp01((L[i] - a) / span);
  if (rows > 2) {
    const r = Math.max(1, Math.round(Math.min(cols, rows) * 0.05)), B = boxBlur(boxBlur(L, cols, rows, r), cols, rows, r);
    for (let i = 0; i < n; i++) L[i] = clamp01(L[i] + 0.6 * (L[i] - B[i]));
  }
  for (let i = 0; i < n; i++) L[i] = clamp01((L[i] - 0.5) * contrast + 0.5 + bright);
  return L;
}

/** A seeded integer hash in 0..1, the same as the GPU's (gpu.ts `hash`). */
export function hash(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(seed, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const softLight = (b: number, s: number) => {
  if (s <= 0.5) return b - (1 - 2 * s) * b * (1 - b);
  const d = b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b);
  return b + (2 * s - 1) * (d - b);
};

/** The grain every effect ends with: a fine noise and a slow mottle, soft-light. Writes rows y0..y1 of `out`. */
export function grainRows(out: Uint8ClampedArray, W: number, H: number, amount: number, seed: number, y0: number, y1: number) {
  if (!(amount > 0)) return;
  const g = Math.max(1, H / 1100), a0 = Math.min(1, amount * 1.2), a1 = Math.min(1, amount * 0.9);
  const cw = Math.max(1, Math.ceil((24 * W) / H)), coarse = new Float32Array(cw * 24);
  for (let j = 0; j < 24; j++) for (let i = 0; i < cw; i++) coarse[j * cw + i] = (128 + (hash(i, j, seed ^ 0x5bd1) - 0.5) * 70) / 255;
  for (let y = y0; y < y1; y++) {
    const by = Math.floor(y / g), cy = ((y + 0.5) * 24) / H;
    for (let x = 0, o = y * W * 4; x < W; x++, o += 4) {
      const s0 = (128 + (hash(Math.floor(x / g), by, seed) - 0.5) * 120) / 255, s1 = bilinear(coarse, cw, 24, ((x + 0.5) * cw) / W, cy);
      for (let c = 0; c < 3; c++) {
        let b = out[o + c] / 255;
        b += (softLight(b, s0) - b) * a0;
        b += (softLight(b, s1) - b) * a1;
        out[o + c] = b * 255;
      }
    }
  }
}

// ---------------------------------------------------------------- the effects

/** What `prepare` hands the row stages: plain data, so a band of rows can be drawn in another worker. */
export type Prepared = {
  effect: EffectId;
  width: number;
  height: number;
  seed: number;
  n: Record<string, number>;
  a: Record<string, Float32Array | Uint8ClampedArray | Uint8Array>;
};

/** The stages after `prepare`, each over rows: of pixels ('draw'), or of the grid's cells ('kuwahara'). */
export const STAGES: Record<EffectId, readonly ("kuwahara" | "draw")[]> = {
  halftone: ["draw"], dither: ["draw"], glass: ["draw"], focus: ["draw"], paint: ["kuwahara", "draw"],
};

// Dot radius for a coverage, as a fraction of the screen's cell: the area of a disc clipped to its tile, so 50%
// grey is half ink.
const DOT = (() => {
  const N = 256, area = (r: number) => {
    if (r <= 0.5) return Math.PI * r * r;
    if (r >= Math.SQRT1_2) return 1;
    const h = Math.sqrt(r * r - 0.25);
    return Math.PI * r * r - 4 * (r * r * Math.acos(0.5 / r) - 0.5 * h);
  };
  const t = new Float32Array(N + 1);
  for (let i = 0, r = 0; i <= N; i++) { while (area(r) < i / N && r < Math.SQRT1_2) r += 0.0005; t[i] = r; }
  return t;
})();

const FLOYD = [[1, 0, 7 / 16], [-1, 1, 3 / 16], [0, 1, 5 / 16], [1, 1, 1 / 16]] as const;
const BAYER = (() => {
  const m = new Float32Array(64);
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    let v = 0;
    for (let bit = 0, xx = x, yy = y ^ x; bit < 3; bit++, xx >>= 1, yy >>= 1) v = (v << 2) | ((yy & 1) << 1) | (xx & 1);
    m[y * 8 + x] = (v + 0.5) / 64;
  }
  return m;
})();

/** Smooth value noise on a fixed 128-cell lattice (xorshift): Paint's stroke texture. */
export const NOISE = (() => {
  const g = new Float32Array(128 * 128);
  let r = 0x9e3779b9;
  for (let i = 0; i < g.length; i++) { r ^= r << 13; r ^= r >>> 17; r ^= r << 5; g[i] = (r >>> 0) / 4294967296; }
  return g;
})();
function noise(x: number, y: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), u = x - xi, v = y - yi, x0 = xi & 127, x1 = (xi + 1) & 127, y0 = (yi & 127) << 7, y1 = ((yi + 1) & 127) << 7;
  const a = NOISE[x0 + y0], b = NOISE[x1 + y0], c = NOISE[x0 + y1], d = NOISE[x1 + y1], su = u * u * (3 - 2 * u), sv = v * v * (3 - 2 * v);
  return a + (b - a) * su + (c - a) * sv + (a - b - c + d) * su * sv;
}

/** Glass's tables across one rib (1024 steps): offset, colour split, shade and highlight. */
export function reededTables(s: Settings, H: number, p: number): Float32Array {
  const K = 1024, T = new Float32Array(K * 4), dp = num(s, "depth"), M = 1 - 2.6 * dp, bend = smooth(0, 0.3, dp), gw = Math.max(0.6, H / 1400) / p;
  const split = num(s, "split"), hl = num(s, "highlight");
  for (let i = 0; i < K; i++) {
    const t = ((i + 0.5) / K) * 2 - 1, ta = Math.abs(t), w = M * (t + (Math.sin((Math.PI / 2) * t) - t) * bend);
    const lam = 0.86 + 0.24 * (-0.5 * t + 0.86 * Math.sqrt(Math.max(0, 1 - t * t)));
    T[i * 4] = ((w - t) / 2) * p;
    T[i * 4 + 1] = split * 0.07 * p * t * (0.35 + ta * ta) * (1 + dp);
    T[i * 4 + 2] = (1 + (lam - 1) * (0.4 + 0.6 * dp)) * (1 - 0.45 * (0.5 + 0.5 * dp) * (1 - smooth(0, gw * 2.4, 1 - ta)));
    T[i * 4 + 3] = hl * (0.62 * Math.exp(-(((t + 0.52) / 0.085) ** 2)) + 0.26 * Math.exp(-(((t + 0.42) / 0.3) ** 2)) + 0.12 * Math.exp(-(((t - 0.62) / 0.16) ** 2)));
  }
  return T;
}

/** The screen cells of a halftone: dot radius per cell of the turned screen, as the GPU reads them too. */
function halftoneDots(cov: Float32Array, cols: number, rows: number, W: number, H: number, s: number, angle: number) {
  const ca = Math.cos(angle), sa = Math.sin(angle), sx = W / cols, sy = H / rows;
  const us = [0, W * ca, H * sa, W * ca + H * sa], vs = [0, -W * sa, H * ca, -W * sa + H * ca];
  const i0 = Math.floor(Math.min(...us) / s) - 2, i1 = Math.ceil(Math.max(...us) / s) + 2, j0 = Math.floor(Math.min(...vs) / s) - 2, j1 = Math.ceil(Math.max(...vs) / s) + 2;
  const ni = i1 - i0, nj = j1 - j0, radius = new Float32Array(ni * nj);
  for (let j = 0; j < nj; j++) for (let i = 0; i < ni; i++) {
    const u = (i + i0 + 0.5) * s, v = (j + j0 + 0.5) * s, x = u * ca - v * sa, y = u * sa + v * ca;
    if (x < -s || y < -s || x > W + s || y > H + s) continue;
    const c = bilinear(cov, cols, rows, x / sx, y / sy);
    if (c >= 0.02) radius[j * ni + i] = DOT[Math.round(clamp01(c) * 256)] * s;
  }
  return { radius, ni, nj, i0, j0 };
}

function contrastTable(s: Settings): Uint8ClampedArray {
  const lut = new Uint8ClampedArray(256), k = num(s, "contrast"), b = num(s, "bright") * 255;
  for (let i = 0; i < 256; i++) lut[i] = (i - 128) * k + 128 + b;
  return lut;
}

/** The grid Halftone and Dither sample the picture to. */
export function gridSize(effect: "halftone" | "dither", W: number, H: number, s: Settings): { cols: number; rows: number } {
  const rows = Math.max(8, Math.round(num(s, "detail")));
  return { rows, cols: effect === "halftone" ? Math.max(8, Math.round(W / (H / rows))) : Math.max(8, Math.round((rows * W) / H)) };
}

/** Halftone's and Dither's serial part from their sampled grid (the GPU engine reads the grid back for this). */
export function prepareGrid(effect: "halftone" | "dither", grid: Uint8ClampedArray, W: number, H: number, s: Settings, seed = 7): Prepared {
  const { cols, rows } = gridSize(effect, W, H, s), base = { effect, width: W, height: H, seed };
  if (effect === "halftone") {
    const cell = H / rows, L = tone(grid, cols, rows, num(s, "contrast"), num(s, "bright"));
    for (let i = 0; i < L.length; i++) L[i] = 1 - L[i]; // dark ink on light paper: ink where the picture is dark
    const angle = (num(s, "angle") * Math.PI) / 180, d = halftoneDots(L, cols, rows, W, H, cell, angle);
    const ink = rgbOf(String(s.ink)), paper = rgbOf(String(s.paper));
    return { ...base, n: { cell, angle, ni: d.ni, nj: d.nj, i0: d.i0, j0: d.j0, grain: num(s, "grain") }, a: { radius: d.radius, ink: Float32Array.from(ink), paper: Float32Array.from(paper) } };
  }
  {
    const levelsN = Math.max(2, Math.min(5, num(s, "levels"))), top = levelsN - 1;
    const cov = tone(grid, cols, rows, num(s, "contrast"), num(s, "bright")), idx = new Uint8Array(cols * rows);
    for (let i = 0; i < cov.length; i++) cov[i] = 1 - cov[i];
    if (s.method === "bayer") {
      for (let y = 0, k = 0; y < rows; y++) for (let x = 0; x < cols; x++, k++) idx[k] = Math.min(top, Math.floor(cov[k] * top + BAYER[(y & 7) * 8 + (x & 7)]));
    } else { // error diffusion, Floyd–Steinberg: each cell's error spreads to the cells after it
      for (let y = 0, k = 0; y < rows; y++) for (let x = 0; x < cols; x++, k++) {
        const v = Math.min(top, Math.max(0, Math.round(cov[k] * top))), err = cov[k] - v / top;
        idx[k] = v;
        for (const [dx, dy, w] of FLOYD) { const xx = x + dx; if (xx >= 0 && xx < cols && y + dy < rows) cov[k + dy * cols + dx] += err * w; }
      }
    }
    const ink = rgbOf(String(s.ink)), paper = rgbOf(String(s.paper)), tones = new Float32Array(levelsN * 3);
    for (let i = 0; i < levelsN; i++) for (let c = 0; c < 3; c++) tones[i * 3 + c] = paper[c] + (ink[c] - paper[c]) * (i / top);
    return { ...base, n: { cols, rows, grain: num(s, "grain") }, a: { idx, tones } };
  }
}

/** The serial part of an effect, on the layer's input picture (`levels[0]`) and its pyramid. */
export function prepare(effect: EffectId, levels: Pixels[], s: Settings, seed = 7): Prepared {
  const src = levels[0], W = src.width, H = src.height, base = { effect, width: W, height: H, seed };
  if (effect === "halftone" || effect === "dither") {
    const { cols, rows } = gridSize(effect, W, H, s);
    return prepareGrid(effect, sampleGrid(levels, cols, rows), W, H, s, seed);
  }
  if (effect === "glass") {
    const p = W / num(s, "ribs"), frost = num(s, "frost"), basePx = src.data.slice(); // the angle is 0 in the test: ribs across W
    if (frost > 0) { // the picture behind the pane, partly blurred: shrunk by q and read back smooth
      const q = Math.max(2, p * (0.03 + 0.3 * frost)), w = Math.ceil(W / q), h = Math.ceil(H / q), small = sampleGrid(levels, w, h);
      const al = smooth(0, 0.35, frost), planesSmall = [0, 1, 2].map((c) => { const g = new Float32Array(w * h); for (let i = 0; i < g.length; i++) g[i] = small[i * 4 + c]; return g; });
      for (let y = 0, o = 0; y < H; y++) for (let x = 0; x < W; x++, o += 4) {
        const u = ((x + 0.5) * w) / W, v = ((y + 0.5) * h) / H;
        for (let c = 0; c < 3; c++) basePx[o + c] += (bilinear(planesSmall[c], w, h, u, v) - basePx[o + c]) * al;
      }
    }
    return { ...base, n: { p, o0: W / 2 - p / 2, grain: num(s, "grain") }, a: { base: basePx, table: reededTables(s, H, p), lut: contrastTable(s) } };
  }
  if (effect === "focus") { // five softer copies, each a quarter of the last one's size, smoothed with three boxes
    const out: Prepared = { ...base, n: { at: num(s, "at"), reach: Math.max(0.05, num(s, "reach")), amount: num(s, "amount"), grain: num(s, "grain") }, a: { l0: src.data } };
    for (let k = 1; k < 6; k++) {
      const q = 2 ** k * Math.max(1, H / 1400), w = Math.max(2, Math.round(W / q / 1.2)), h = Math.max(2, Math.round(H / q / 1.2)), d = sampleGrid(levels, w, h);
      const r = Math.max(1, Math.round(1 + k * 0.5)), lv = new Uint8ClampedArray(w * h * 4);
      fromPlanes(planes({ width: w, height: h, data: d }).map((g) => box3(g, w, h, r)), lv);
      out.a[`l${k}`] = lv;
      out.n[`w${k}`] = w; out.n[`h${k}`] = h;
    }
    return out;
  }
  // paint: a Kuwahara filter on a grid. Fields r, g, b, light and light², each smoothed with three boxes.
  const brush = num(s, "brush"), rows = Math.max(160, Math.min(H, Math.round(H / (1 + brush * 1.3)))), cols = Math.max(4, Math.round((W * rows) / H)), n = cols * rows;
  const R = Math.max(2, Math.round((3 + brush * 10) * Math.min(1, rows / 700) ** 0.3 * (rows / 600))), D = sampleGrid(levels, cols, rows), lut = contrastTable(s);
  const F = [0, 1, 2, 3, 4].map(() => new Float32Array(n));
  for (let k = 0; k < n; k++) {
    const r = lut[D[k * 4]], g = lut[D[k * 4 + 1]], b = lut[D[k * 4 + 2]], l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    F[0][k] = r; F[1][k] = g; F[2][k] = b; F[3][k] = l; F[4][k] = l * l;
  }
  const rb = Math.max(1, Math.round(R * 0.45)), B = F.map((f) => box3(f, cols, rows, rb));
  const fields = new Float32Array(n * 5); // interleaved: one cache line per cell for the eight reads below
  for (let k = 0; k < n; k++) for (let c = 0; c < 5; c++) fields[k * 5 + c] = B[c][k];
  return { ...base, n: { cols, rows, R, strokes: num(s, "strokes"), grain: num(s, "grain") }, a: { fields, C: new Float32Array(n * 4) } };
}

/** How many rows a stage runs over (pixel rows, or the grid's cell rows for Paint's Kuwahara pass). */
export const stageRows = (p: Prepared, stage: "kuwahara" | "draw") => (stage === "kuwahara" ? p.n.rows : p.height);

/** The rows each band of a stage needs from the big arrays beside its own: Glass reads a few rows round its band. */
export function stageWindow(p: Prepared, stage: "kuwahara" | "draw", y0: number, y1: number): { key: string; stride: number; from: number; to: number }[] {
  if (p.effect === "glass") return [{ key: "base", stride: p.width * 4, from: Math.max(0, y0 - 2), to: Math.min(p.height, y1 + 2) }];
  if (p.effect === "focus") return [{ key: "l0", stride: p.width * 4, from: y0, to: y1 }];
  if (p.effect === "paint" && stage === "kuwahara") {
    const m = Math.ceil(p.n.R * 0.75) + 2;
    return [{ key: "fields", stride: p.n.cols * 5, from: Math.max(0, y0 - m), to: Math.min(p.n.rows, y1 + m) }];
  }
  if (p.effect === "paint") {
    const sy = p.n.rows / p.height, from = Math.max(0, Math.floor(y0 * sy) - 3), to = Math.min(p.n.rows, Math.ceil(y1 * sy) + 3);
    return [{ key: "C", stride: p.n.cols * 4, from, to }];
  }
  return [];
}

/** Runs one stage over rows y0..y1, writing the picture's rows into `out` (or the grid's, for 'kuwahara'). */
export function runStage(p: Prepared, stage: "kuwahara" | "draw", out: Uint8ClampedArray, y0: number, y1: number) {
  const W = p.width, H = p.height;
  if (p.effect === "halftone") {
    const { cell: s, angle, ni, nj, i0, j0 } = p.n, R = p.a.radius as Float32Array, ink = p.a.ink, paper = p.a.paper, ca = Math.cos(angle), sa = Math.sin(angle);
    for (let y = y0; y < y1; y++) for (let x = 0, o = y * W * 4; x < W; x++, o += 4) {
      const px = x + 0.5, py = y + 0.5, u = (px * ca + py * sa) / s, v = (-px * sa + py * ca) / s;
      const ia = Math.floor(u - 0.5), ja = Math.floor(v - 0.5); // the four screen cells round the pixel: no other dot reaches it
      let best = 0;
      for (let dj = 0; dj < 2; dj++) for (let di = 0; di < 2; di++) {
        const i = ia + di - i0, j = ja + dj - j0;
        if (i < 0 || j < 0 || i >= ni || j >= nj) continue;
        const r = R[j * ni + i];
        if (r === 0) continue;
        const du = (u - (ia + di + 0.5)) * s, dv = (v - (ja + dj + 0.5)) * s, a = r - Math.sqrt(du * du + dv * dv) + 0.5;
        if (a > best) best = a > 1 ? 1 : a;
      }
      out[o] = paper[0] + (ink[0] - paper[0]) * best; out[o + 1] = paper[1] + (ink[1] - paper[1]) * best; out[o + 2] = paper[2] + (ink[2] - paper[2]) * best; out[o + 3] = 255;
    }
  } else if (p.effect === "dither") {
    const { cols, rows } = p.n, idx = p.a.idx as Uint8Array, tones = p.a.tones as Float32Array, sx = cols / W, sy = rows / H;
    for (let y = y0; y < y1; y++) {
      const row = Math.min(rows - 1, Math.floor((y + 0.5) * sy)) * cols;
      for (let x = 0, o = y * W * 4; x < W; x++, o += 4) {
        const t = idx[row + Math.min(cols - 1, Math.floor((x + 0.5) * sx))] * 3;
        out[o] = tones[t]; out[o + 1] = tones[t + 1]; out[o + 2] = tones[t + 2]; out[o + 3] = 255;
      }
    }
  } else if (p.effect === "glass") {
    const D = p.a.base as Uint8ClampedArray, T = p.a.table as Float32Array, lut = p.a.lut as Uint8ClampedArray, { p: per, o0 } = p.n, K = 1024, W1 = W - 1, H1 = H - 1, ip = 1 / per, hp = 0.5 * ip;
    const at = (fx: number, fy: number, c: number) => {
      fx = fx < 0 ? 0 : fx > W1 ? W1 : fx; fy = fy < 0 ? 0 : fy > H1 ? H1 : fy;
      const x0 = fx | 0, y0r = fy | 0, u = fx - x0, v = fy - y0r, i = (y0r * W + x0) * 4 + c, dx = x0 < W1 ? 4 : 0, dy = y0r < H1 ? W * 4 : 0;
      const top = D[i] + (D[i + dx] - D[i]) * u;
      if (v === 0) return top;
      return top + (D[i + dy] + (D[i + dy + dx] - D[i + dy]) * u - top) * v;
    };
    for (let y = y0; y < y1; y++) for (let x = 0, o = y * W * 4; x < W; x++, o += 4) {
      const u = (x - o0) * ip, f = u - Math.floor(u), i = (f * K) | 0, dl = T[i * 4], ds = T[i * 4 + 1], sh = T[i * 4 + 2], sx = x + dl;
      let r = lut[at(sx + ds, y, 0) | 0] * sh, g = lut[at(sx, y, 1) | 0] * sh, b = lut[at(sx - ds, y, 2) | 0] * sh;
      const l = T[i * 4 + 3] * (0.45 + 0.00064 * (r + g + g + b));
      r += (255 - r) * l; g += (255 - g) * l; b += (255 - b) * l;
      if (f < hp || f > 1 - hp) { // within half a pixel of a seam: half of the next rib too, so a seam has no steps
        const j = f < hp ? K - 1 : 0, w = 0.5 - (f < hp ? f : 1 - f) * per, tx = x + T[j * 4], es = T[j * 4 + 1], th = T[j * 4 + 2];
        let r2 = lut[at(tx + es, y, 0) | 0] * th, g2 = lut[at(tx, y, 1) | 0] * th, b2 = lut[at(tx - es, y, 2) | 0] * th;
        const l2 = T[j * 4 + 3] * (0.45 + 0.00064 * (r2 + g2 + g2 + b2));
        r2 += (255 - r2) * l2; g2 += (255 - g2) * l2; b2 += (255 - b2) * l2;
        r += (r2 - r) * w; g += (g2 - g) * w; b += (b2 - b) * w;
      }
      out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = 255;
    }
  } else if (p.effect === "focus") {
    const { at, reach, amount } = p.n, amt = amount * 5, l0 = p.a.l0 as Uint8ClampedArray;
    const lv = [1, 2, 3, 4, 5].map((k) => ({ d: p.a[`l${k}`] as Uint8ClampedArray, w: p.n[`w${k}`], h: p.n[`h${k}`] }));
    const read = (k: number, x: number, y: number, c: number) => { // bilinear, in the level's pixels, clamped
      const L = lv[k - 1], w1 = L.w - 1, h1 = L.h - 1;
      let fx = ((x + 0.5) * L.w) / W - 0.5, fy = ((y + 0.5) * L.h) / H - 0.5;
      fx = fx < 0 ? 0 : fx > w1 ? w1 : fx; fy = fy < 0 ? 0 : fy > h1 ? h1 : fy;
      const x0 = fx | 0, yy = fy | 0, u = fx - x0, v = fy - yy, i = (yy * L.w + x0) * 4 + c, dx = x0 < w1 ? 4 : 0, dy = yy < h1 ? L.w * 4 : 0;
      const top = L.d[i] + (L.d[i + dx] - L.d[i]) * u;
      return top + (L.d[i + dy] + (L.d[i + dy + dx] - L.d[i + dy]) * u - top) * v;
    };
    for (let y = y0; y < y1; y++) {
      const t = clamp01((y / H - at) / reach), L = t * t * (3 - 2 * t) * amt, i0 = Math.min(4, L | 0), f = L - i0; // the 'bottom' shape: one blur level per row
      for (let x = 0, o = y * W * 4; x < W; x++, o += 4) {
        for (let c = 0; c < 3; c++) {
          const a = i0 === 0 ? l0[o + c] : read(i0, x, y, c), b = f > 0 ? read(i0 + 1, x, y, c) : a;
          out[o + c] = a + (b - a) * f;
        }
        out[o + 3] = 255;
      }
    }
  } else if (stage === "kuwahara") { // paint: eight soft windows round each cell, each weighted by how calm it is
    const { cols, rows, R } = p.n, Fd = p.a.fields as Float32Array, C = p.a.C as Float32Array, rr = R * 0.75;
    const dirs = Array.from({ length: 8 }, (_, q) => [Math.cos((q * Math.PI) / 4) * rr, Math.sin((q * Math.PI) / 4) * rr]);
    for (let j = y0; j < y1; j++) for (let i = 0; i < cols; i++) {
      let wsum = 0, ar = 0, ag = 0, ab = 0;
      for (const [dx, dy] of dirs) {
        let x = i + dx, y = j + dy; // bilinear on the five interleaved fields at once
        x = x < 0 ? 0 : x > cols - 1 ? cols - 1 : x; y = y < 0 ? 0 : y > rows - 1 ? rows - 1 : y;
        const x0 = x | 0, yy = y | 0, x1 = x0 + 1 < cols ? x0 + 1 : x0, y1r = yy + 1 < rows ? yy + 1 : yy, fx = x - x0, fy = y - yy;
        const a = (yy * cols + x0) * 5, b = (yy * cols + x1) * 5, c = (y1r * cols + x0) * 5, d = (y1r * cols + x1) * 5;
        const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
        const ml = Fd[a + 3] * w00 + Fd[b + 3] * w10 + Fd[c + 3] * w01 + Fd[d + 3] * w11;
        const vr = Math.max(0, Fd[a + 4] * w00 + Fd[b + 4] * w10 + Fd[c + 4] * w01 + Fd[d + 4] * w11 - ml * ml), q = vr / 40, w = 1 / (1 + q * q * q * q);
        wsum += w;
        ar += (Fd[a] * w00 + Fd[b] * w10 + Fd[c] * w01 + Fd[d] * w11) * w;
        ag += (Fd[a + 1] * w00 + Fd[b + 1] * w10 + Fd[c + 1] * w01 + Fd[d + 1] * w11) * w;
        ab += (Fd[a + 2] * w00 + Fd[b + 2] * w10 + Fd[c + 2] * w01 + Fd[d + 2] * w11) * w;
      }
      const k = (j * cols + i) * 4, r = ar / wsum, g = ag / wsum, b = ab / wsum;
      C[k] = r; C[k + 1] = g; C[k + 2] = b; C[k + 3] = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    }
    return;
  } else { // paint, draw: oil, the painted light on an impasto relief
    const { cols, rows, strokes: st } = p.n, C = p.a.C as Float32Array, sx = cols / W, sy = rows / H, la = -0.6, lb = -0.75;
    const lumAt = (x: number, y: number) => {
      x -= 0.5; y -= 0.5;
      x = x < 0 ? 0 : x > cols - 1 ? cols - 1 : x; y = y < 0 ? 0 : y > rows - 1 ? rows - 1 : y;
      const x0 = x | 0, yy = y | 0, x1 = x0 + 1 < cols ? x0 + 1 : x0, y1r = yy + 1 < rows ? yy + 1 : yy, fx = x - x0, fy = y - yy;
      const a = C[(yy * cols + x0) * 4 + 3], b = C[(yy * cols + x1) * 4 + 3], c = C[(y1r * cols + x0) * 4 + 3], d = C[(y1r * cols + x1) * 4 + 3];
      return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
    };
    for (let y = y0; y < y1; y++) for (let x = 0, o = y * W * 4; x < W; x++, o += 4) {
      const u = (x + 0.5) * sx, v = (y + 0.5) * sy, gx = lumAt(u + 1, v) - lumAt(u - 1, v), gy = lumAt(u, v + 1) - lumAt(u, v - 1);
      const m = Math.hypot(gx, gy), ca = m > 0 ? -gy / m : 0, sa = m > 0 ? gx / m : 1; // along the stroke: the gradient turned a quarter
      const nn = noise((x * ca + y * sa) / (H * 0.03), (-x * sa + y * ca) / (H * 0.004)) - 0.5, hx = gx * 2 + nn * st * 0.25 * ca, hy = gy * 2 + nn * st * 0.25 * sa;
      const lit = hx * la + hy * lb, f = 1 + lit * st * 1.6, add = Math.max(0, lit * st - 0.08) * 120;
      let xx = u - 0.5, yy = v - 0.5; // the colour, bilinear
      xx = xx < 0 ? 0 : xx > cols - 1 ? cols - 1 : xx; yy = yy < 0 ? 0 : yy > rows - 1 ? rows - 1 : yy;
      const x0 = xx | 0, y0r = yy | 0, x1 = x0 + 1 < cols ? x0 + 1 : x0, y1r = y0r + 1 < rows ? y0r + 1 : y0r, fx = xx - x0, fy = yy - y0r;
      const a = (y0r * cols + x0) * 4, b = (y0r * cols + x1) * 4, c = (y1r * cols + x0) * 4, d = (y1r * cols + x1) * 4;
      const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
      for (let ch = 0; ch < 3; ch++) out[o + ch] = (C[a + ch] * w00 + C[b + ch] * w10 + C[c + ch] * w01 + C[d + ch] * w11) * f + add;
      out[o + 3] = 255;
    }
  }
  grainRows(out, W, H, p.n.grain, p.seed, y0, y1);
}

/** Lays the layer over the picture under it at an opacity (normal blend). */
export function blendOver(under: Uint8ClampedArray, layer: Uint8ClampedArray, opacity: number, y0 = 0, y1 = -1, width = 0) {
  const from = width ? y0 * width * 4 : 0, to = width && y1 >= 0 ? y1 * width * 4 : layer.length;
  for (let i = from; i < to; i += 4) {
    layer[i] = under[i] + (layer[i] - under[i]) * opacity;
    layer[i + 1] = under[i + 1] + (layer[i + 1] - under[i + 1]) * opacity;
    layer[i + 2] = under[i + 2] + (layer[i + 2] - under[i + 2]) * opacity;
  }
}

/** One effect, whole, on one thread. */
export function renderEffect(effect: EffectId, levels: Pixels[], s: Settings, out: Uint8ClampedArray, seed = 7) {
  const p = prepare(effect, levels, s, seed);
  for (const stage of STAGES[effect]) runStage(p, stage, out, 0, stageRows(p, stage));
  return p;
}
