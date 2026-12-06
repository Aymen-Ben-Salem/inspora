import { quantize } from "gifenc";

// A GIF holds 256 colours at most. One palette is made for the whole clip from frames across it (so colours never
// flicker between frames), and every frame is dithered to it with an ordered (Bayer) pattern: gradients stay
// smooth, the pattern stays put from frame to frame instead of crawling, and it packs smaller than error diffusion.
// Pure: tested without a browser.

export type Rgb = readonly [number, number, number];

/** Up to this many sample pixels feed the palette, taken evenly from the sample frames. */
const PALETTE_SAMPLES = 240_000;

/**
 * The clip's palette, at most `colours` colours, from sample frames across it (RGBA pixels). Every frame's pixels
 * count alike: a frame's every n-th pixel, so the samples add up to about 240,000.
 */
export function clipPalette(frames: readonly (Uint8Array | Uint8ClampedArray)[], colours: number): Rgb[] {
  const total = frames.reduce((n, f) => n + f.length / 4, 0);
  const every = Math.max(1, Math.floor(total / PALETTE_SAMPLES));
  const picked = new Uint8Array(Math.ceil(total / every) * 4 + frames.length * 4);
  let at = 0;
  for (const frame of frames) {
    for (let p = 0; p < frame.length; p += every * 4) {
      picked[at] = frame[p];
      picked[at + 1] = frame[p + 1];
      picked[at + 2] = frame[p + 2];
      picked[at + 3] = 255;
      at += 4;
    }
  }
  const palette = quantize(picked.subarray(0, at).slice(), Math.max(2, Math.min(256, colours)), { format: "rgb565" });
  return palette.map(([r, g, b]) => [r, g, b] as const);
}

// Weights of luma, for sorting: a colour d away in RGB is at least |ΔY| / 0.6686 away (0.6686 = |weights|).
const WR = 0.299;
const WG = 0.587;
const WB = 0.114;
const WEIGHT_NORM = Math.hypot(WR, WG, WB);
const CACHE_BITS = 17;

/**
 * Finds the palette colour nearest a colour (squared distance in RGB), exactly and fast: the palette sorted by
 * luma, searched outward from the colour's own luma until no closer colour can be left, with a small cache of
 * colours already asked about.
 */
export class PaletteIndex {
  readonly size: number;
  private readonly r: Int32Array;
  private readonly g: Int32Array;
  private readonly b: Int32Array;
  private readonly luma: Float64Array;
  private readonly original: Uint8Array;
  private readonly cacheKeys = new Int32Array(1 << CACHE_BITS).fill(-1);
  private readonly cacheValues = new Uint8Array(1 << CACHE_BITS);

  constructor(palette: readonly Rgb[]) {
    const order = palette.map((c, i) => ({ c, i, y: WR * c[0] + WG * c[1] + WB * c[2] })).sort((x, y) => x.y - y.y);
    this.size = order.length;
    this.r = Int32Array.from(order, (o) => o.c[0]);
    this.g = Int32Array.from(order, (o) => o.c[1]);
    this.b = Int32Array.from(order, (o) => o.c[2]);
    this.luma = Float64Array.from(order, (o) => o.y);
    this.original = Uint8Array.from(order, (o) => o.i);
  }

  /** The index (in the palette as given) of the colour nearest r, g, b (0..255 each). */
  nearest(r: number, g: number, b: number): number {
    const key = (r << 16) | (g << 8) | b;
    const slot = (Math.imul(key, 0x9e3779b1) >>> (32 - CACHE_BITS)) & ((1 << CACHE_BITS) - 1);
    if (this.cacheKeys[slot] === key) return this.cacheValues[slot];
    const found = this.search(r, g, b);
    this.cacheKeys[slot] = key;
    this.cacheValues[slot] = found;
    return found;
  }

  private search(r: number, g: number, b: number): number {
    const y = WR * r + WG * g + WB * b;
    const { luma } = this;
    // the first colour at least as light, by bisection
    let lo = 0;
    let hi = this.size;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (luma[mid] < y) lo = mid + 1;
      else hi = mid;
    }
    let best = Infinity;
    let bestAt = 0;
    let up = lo;
    let down = lo - 1;
    while (up < this.size || down >= 0) {
      const gapUp = up < this.size ? (luma[up] - y) / WEIGHT_NORM : Infinity;
      const gapDown = down >= 0 ? (y - luma[down]) / WEIGHT_NORM : Infinity;
      const goUp = gapUp <= gapDown;
      const gap = goUp ? gapUp : gapDown;
      if (gap * gap >= best) break; // nothing further out can be closer
      const at = goUp ? up++ : down--;
      const dr = this.r[at] - r;
      const dg = this.g[at] - g;
      const db = this.b[at] - b;
      const d = dr * dr + dg * dg + db * db;
      if (d < best) {
        best = d;
        bestAt = at;
      }
    }
    return this.original[bestAt];
  }
}

/**
 * How far the dither reaches, in 8-bit levels: about the gap between neighbouring palette colours, so a gradient
 * between two of them mixes the two. The median of each colour's distance to its nearest, spread over three
 * channels (the dither moves all three together).
 */
export function ditherSpread(palette: readonly Rgb[]): number {
  if (palette.length < 2) return 0;
  const gaps = palette.map((a, i) => {
    let best = Infinity;
    palette.forEach((b, j) => {
      if (i !== j) best = Math.min(best, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));
    });
    return best;
  });
  gaps.sort((x, y) => x - y);
  const median = gaps[gaps.length >> 1];
  return Math.max(2, Math.min(48, median / Math.sqrt(3)));
}

/** Bayer's 8×8 ordered-dither matrix, 0..63, from the 2×2 [0 2; 3 1] by the usual recursion. */
const BAYER = (() => {
  let m = [[0, 2], [3, 1]];
  for (let size = 2; size < 8; size *= 2) {
    const next: number[][] = [];
    for (let y = 0; y < size * 2; y++) {
      next.push([]);
      for (let x = 0; x < size * 2; x++) next[y].push(4 * m[y % size][x % size] + [[0, 2], [3, 1]][Math.floor(y / size)][Math.floor(x / size)]);
    }
    m = next;
  }
  return Float32Array.from(m.flat(), (v) => (v + 0.5) / 64 - 0.5); // -0.5..0.5
})();

/**
 * One frame's pixels (RGBA) as palette indices, dithered: each pixel moved by the matrix's threshold for its spot
 * times `spread`, then the nearest palette colour.
 */
export function ditherFrame(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number, index: PaletteIndex, spread: number, out = new Uint8Array(width * height)): Uint8Array {
  for (let y = 0; y < height; y++) {
    const row = (y & 7) * 8;
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      const q = p * 4;
      const t = BAYER[row + (x & 7)] * spread;
      const r = rgba[q] + t;
      const g = rgba[q + 1] + t;
      const b = rgba[q + 2] + t;
      out[p] = index.nearest(r < 0 ? 0 : r > 255 ? 255 : Math.round(r), g < 0 ? 0 : g > 255 ? 255 : Math.round(g), b < 0 ? 0 : b > 255 ? 255 : Math.round(b));
    }
  }
  return out;
}
