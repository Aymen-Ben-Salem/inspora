import { lightMarks } from "../engine/colour";
import { choice, type Effect, type EffectInput, num, type Size } from "../engine/effect";
import type { Gpu } from "../engine/gpu/gpu";
import { bilinear, blur, blur3, clamp01, smooth, toned } from "../engine/grid";
import { averagedMain } from "../engine/helpers/averaged";
import { FIELDS_GLSL, softNoise } from "../engine/helpers/fields";
import { flowField, streams } from "../engine/helpers/flow";
import { aloneOnGround } from "../engine/helpers/ground";
import { drawRibbons, type Point, type Ribbon, SHADERS as RIBBON_SHADERS } from "../engine/helpers/lines";
import { readGrid } from "../engine/helpers/read";
import { fieldEAOf } from "../engine/helpers/tone-ea";
import { mulberry32 } from "../engine/random";

// Linocut: a block cut in one ink. Flat cuts the smoothed ink at half: bold shapes with clean edges. Gouge clears the
// lightest tones, then carves gouges along the form (evenly spaced flow lines, so a cheek is cut round and an edge
// runs with its line, never across it into teeth). Each gouge widens as the tone lightens, runs to a point where it
// starts and ends, and wavers a little, by hand; in pale skies the cuts merge and leave stray ridges, as a cleared
// block does. Ported from his `drawLino` as his Nov 29 fix left it (effects.js at dd71277): an edge-aware tone, a cut
// outline round a subject alone on a plain ground, a block without specks, and the ink crumbs left between gouge tips
// cleared from the finished block. One change of ours: the flow lines are found in the picture's own light, not the
// toned light, so a drag of Contrast or Light widens and narrows the gouges but never turns them (in his, they swing);
// and how busy the picture is is judged on the flow lines' own grid, so past 66 lines a drag of Detail only respaces them.

type Tone = EffectInput["tone"];

/** The tone the flow lines are found in: none. */
const UNTONED: Tone = { contrast: 1, light: 0, invert: false };

/** Ink below this share is cleared to paper on the base block. */
const CLEARED = 0.2;

/**
 * How much ink each cell needs, 0..1: the edge-aware tone, turned by the colours (`light`: the marks are lighter than
 * the paper). On a plain ground with one subject standing alone (a product shot, a horse in fog; not a portrait
 * filling the frame), the subject's edge against the ground keeps a band of solid ink, `band` cells across a side, so
 * a light subject on a light ground still has its shape.
 */
export function blockInk(grid: Uint8Array, cols: number, rows: number, tone: Tone, light: boolean, band: number): Float32Array {
  const L = toned(fieldEAOf(grid, cols, rows), tone.contrast, tone.light);
  if (!light) for (let i = 0; i < L.length; i++) L[i] = 1 - L[i];
  const { k, distance } = aloneOnGround(L.map((v) => 1 - v), cols, rows);
  if (distance && k > 0) {
    const r = Math.max(1, Math.round(band)), Mk = blur3(distance.map((v) => smooth(0.2, 0.45, v)), cols, rows, r), Mb = blur3(Mk, cols, rows, r);
    for (let i = 0; i < L.length; i++) L[i] = Math.max(L[i], k * clamp01(4 * Mb[i] * (1 - Mb[i]) * 1.6 - 0.5));
  }
  return L;
}

/** The cells of a mask (1 ink, 0 paper) in pieces of `want` smaller than amin cells, 1 where one lies. Paper touching the frame's edge is never a pinhole. */
export function specks(M: Uint8Array, cols: number, rows: number, amin: number, want: 0 | 1): Uint8Array {
  const n = cols * rows, seen = new Uint8Array(n), out = new Uint8Array(n), stack = new Int32Array(n), piece: number[] = [];
  for (let s0 = 0; s0 < n; s0++) {
    if (seen[s0] || M[s0] !== want) continue;
    let top = 0, edge = false;
    stack[top++] = s0;
    seen[s0] = 1;
    piece.length = 0;
    while (top) {
      const k = stack[--top], x = k % cols, y = (k / cols) | 0;
      piece.push(k);
      if (x === 0 || y === 0 || x === cols - 1 || y === rows - 1) edge = true;
      if (x > 0 && !seen[k - 1] && M[k - 1] === want) {
        seen[k - 1] = 1;
        stack[top++] = k - 1;
      }
      if (x < cols - 1 && !seen[k + 1] && M[k + 1] === want) {
        seen[k + 1] = 1;
        stack[top++] = k + 1;
      }
      if (y > 0 && !seen[k - cols] && M[k - cols] === want) {
        seen[k - cols] = 1;
        stack[top++] = k - cols;
      }
      if (y < rows - 1 && !seen[k + cols] && M[k + cols] === want) {
        seen[k + cols] = 1;
        stack[top++] = k + cols;
      }
    }
    if (piece.length < amin && !(want === 0 && edge)) for (const k of piece) out[k] = 1;
  }
  return out;
}

/**
 * The ink crumbs of a carved block, to clear to paper: pieces over 0.22 ink (`ink`, a byte a pixel, w × h) that
 * lie where `keep` says the picture is light (asked at a piece's middle, in these pixels) and that are small: amin
 * pixels or fewer, or under amax and stubby (a mean width over `thick`). Long thin slivers stay: they are the carving.
 * Each crumb is grown by a pixel, to take its soft rim; 255 a pixel to clear, or null when there are none.
 */
export function crumbs(ink: Uint8Array, w: number, h: number, amin: number, amax: number, thick: number, keep: (x: number, y: number) => boolean): Uint8Array | null {
  const n = w * h, M = new Uint8Array(n), seen = new Uint8Array(n), stack = new Int32Array(n), piece = new Int32Array(amax + 1);
  for (let k = 0; k < n; k++) M[k] = ink[k] > 0.22 * 255 ? 1 : 0;
  let out: Uint8Array | null = null;
  for (let s0 = 0; s0 < n; s0++) {
    if (seen[s0] || !M[s0]) continue;
    let top = 0, count = 0, sx = 0, sy = 0, x0 = w, x1 = 0, y0 = h, y1 = 0;
    stack[top++] = s0;
    seen[s0] = 1;
    while (top) {
      const k = stack[--top], x = k % w, y = (k / w) | 0;
      if (count <= amax) {
        piece[count] = k;
        sx += x;
        sy += y;
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
      count++;
      if (x > 0 && !seen[k - 1] && M[k - 1]) {
        seen[k - 1] = 1;
        stack[top++] = k - 1;
      }
      if (x < w - 1 && !seen[k + 1] && M[k + 1]) {
        seen[k + 1] = 1;
        stack[top++] = k + 1;
      }
      if (y > 0 && !seen[k - w] && M[k - w]) {
        seen[k - w] = 1;
        stack[top++] = k - w;
      }
      if (y < h - 1 && !seen[k + w] && M[k + w]) {
        seen[k + w] = 1;
        stack[top++] = k + w;
      }
    }
    if (count > amax || (count > amin && count / Math.hypot(x1 - x0 + 1, y1 - y0 + 1) < thick) || keep(sx / count + 0.5, sy / count + 0.5)) continue;
    out ??= new Uint8Array(n);
    for (let q = 0; q < count; q++) {
      const k = piece[q], x = k % w, y = (k / w) | 0;
      for (let Y = Math.max(0, y - 1); Y <= Math.min(h - 1, y + 1); Y++) for (let X = Math.max(0, x - 1); X <= Math.min(w - 1, x + 1); X++) out[Y * w + X] = 255;
    }
  }
  return out;
}

/**
 * Gouges along flow lines (runs of points in the full render's pixels, `sp` apart): each as wide as the picture is
 * light there (`ink`, 0..1), running to a point over 1.4 spacings where it starts or ends inside the frame, wavering
 * with `wobble` (0..1) and stopping short of a sharp edge (`edge`, 0..1). None where it would be under 0.35 px.
 */
export function gougeRibbons(
  paths: readonly number[][],
  W: number,
  H: number,
  sp: number,
  ink: (x: number, y: number) => number,
  wobble: (x: number, y: number) => number,
  edge: (x: number, y: number) => number,
): Ribbon[] {
  const ribbons: Ribbon[] = [];
  for (const p of paths) {
    const n = p.length / 2;
    let top: Point[] = [], bot: Point[] = [], len = 0, total = 0, lx = 0, ly = 0, lux = 0, luy = 0, lhw = 0;
    const flush = () => { // every gouge ends in a point, never a square cap
      if (top.length > 1) {
        const tip: Point = [lx + lux * lhw * 1.2, ly + luy * lhw * 1.2];
        top.push(tip);
        bot.push(tip);
        ribbons.push([top, bot]);
      }
      top = [];
      bot = [];
    };
    for (let i = 2; i < p.length; i += 2) total += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
    const outside = (q: number) => p[q] < 0 || p[q + 1] < 0 || p[q] > W || p[q + 1] > H, e0 = outside(0), e1 = outside(p.length - 2);
    for (let i = 0; i < n; i++) {
      const px = p[i * 2], py = p[i * 2 + 1], a = Math.max(0, i - 1) * 2, b = Math.min(n - 1, i + 1) * 2, tx = p[b] - p[a], ty = p[b + 1] - p[a + 1], m = Math.hypot(tx, ty) || 1;
      const cut = (0.84 - ink(px, py)) / 0.55, taper = clamp01(Math.min(e0 ? 1e9 : len, e1 ? 1e9 : total - len) / (1.4 * sp)) ** 0.6;
      const hw = Math.min(1.6, cut) * sp * 0.5 * taper * (0.82 + 0.36 * wobble(px, py)) * (1 - edge(px, py));
      if (i < n - 1) len += Math.hypot(p[i * 2 + 2] - px, p[i * 2 + 3] - py);
      if (hw < 0.35) {
        flush();
        continue;
      }
      if (!top.length) {
        const tip: Point = [px - (tx / m) * hw * 1.2, py - (ty / m) * hw * 1.2];
        top.push(tip);
        bot.push(tip);
      }
      lx = px;
      ly = py;
      lux = tx / m;
      luy = ty / m;
      lhw = hw;
      top.push([px - (ty / m) * hw, py + (tx / m) * hw]);
      bot.push([px + (ty / m) * hw, py - (tx / m) * hw]);
    }
    flush();
  }
  return ribbons;
}

// The base block: its smoothed ink read between the cells and cut a pixel soft, at half for the flat carve; for the
// gouge carve, the lightest tones cleared, and higher at a sharp edge so a gouge's end there is clean.
const BLOCK = `
uniform sampler2D u_block;
uniform vec2 u_full; // the layout's size, in the pixels at counts
uniform float u_spacing; // a gouge spacing in those pixels, or 0 for the flat carve
uniform vec3 u_ink;
uniform vec3 u_paper;
${FIELDS_GLSL}
vec3 shade(vec2 at) {
  vec2 s = vec2(textureSize(u_block, 0)) / u_full;
  vec4 v, gx, gy;
  fieldsSlope(u_block, (at + 0.5) * s, v, gx, gy);
  float g = length(vec2(gx.x, gy.x) * s), a;
  if (u_spacing <= 0.0) a = cutAt(v.x, g, 128.0 / 255.0);
  else if (v.x > 190.0 / 255.0) a = 1.0;
  else if (v.x < ${CLEARED} * 128.0 / 255.0) a = 0.0;
  else a = cutAt(v.x, g, ${CLEARED} + 106.0 / 255.0 * smoothstep(0.3, 0.75, g * u_spacing));
  return mix(u_paper, u_ink, a);
}
${averagedMain("shade")}`;

// The crumbs cleared to paper: their raster read between its pixels at this pixel's middle.
const CLEAR = `
uniform sampler2D u_carved;
uniform sampler2D u_crumbs;
uniform vec3 u_paper;
void main() {
  ivec2 last = textureSize(u_crumbs, 0) - 1;
  vec2 q = gl_FragCoord.xy * vec2(textureSize(u_crumbs, 0)) / u_size - 0.5, fl = floor(q), f = q - fl;
  ivec2 a = ivec2(fl), b = min(a + 1, last);
  a = clamp(a, ivec2(0), last);
  b = max(b, ivec2(0));
  float e = mix(mix(texelFetch(u_crumbs, a, 0).r, texelFetch(u_crumbs, ivec2(b.x, a.y), 0).r, f.x), mix(texelFetch(u_crumbs, ivec2(a.x, b.y), 0).r, texelFetch(u_crumbs, b, 0).r, f.x), f.y);
  o_col = vec4(mix(texelFetch(u_carved, ivec2(gl_FragCoord.xy), 0).rgb, u_paper, e), 1.0);
}`;

// Four pixels' ink a texel, the pixels 4x to 4x + 3 of a row in its channels: a quarter of the bytes to read back.
const PACK = `
uniform sampler2D u_carved;
float inkAt(int x, int y, int w) { return x < w ? texelFetch(u_carved, ivec2(x, y), 0).r : 0.0; }
void main() {
  int x = int(gl_FragCoord.x) * 4, y = int(gl_FragCoord.y), w = textureSize(u_carved, 0).x;
  o_col = vec4(inkAt(x, y, w), inkAt(x + 1, y, w), inkAt(x + 2, y, w), inkAt(x + 3, y, w));
}`;

/**
 * The fewest pixels a gouge spacing on the raster crumbs are found on: fine enough to judge a crumb. The raster's scale
 * steps by quarter octaves, so a drag of Detail draws on one raster for a dozen steps or so, and an export twice or four
 * times the size clears what the editor did.
 */
const CRUMB_RASTER = 8;

/** The crumbs raster's scale for a gouge spacing of `sp` pixels: the smallest step of a quarter octave that keeps CRUMB_RASTER pixels a spacing or more, at most 1. */
const crumbScale = (sp: number) => Math.min(1, 2 ** (Math.ceil(Math.log2(CRUMB_RASTER / sp) * 4 - 1e-9) / 4));

type Carving = {
  readonly cols: number;
  readonly rows: number;
  /** The base block's ink a cell, smoothed, specks gone: ready to cut. */
  readonly block: Float32Array;
  /** The gouge spacing, in the full render's pixels. */
  readonly sp: number;
  /** The gouges, for the gouge carve. */
  readonly gouges: Ribbon[] | null;
  /** The crumbs to clear, 255 a pixel, on a raster laid over the full render. */
  readonly crumbs: { readonly width: number; readonly height: number; readonly mask: Uint8Array } | null;
};

/** The gouges cut from the base block on the crumbs' raster, read back: the crumbs left, where the picture is light. */
function crumbsOf(gpu: Gpu, full: Size, block: Float32Array, cols: number, rows: number, sp: number, gouges: readonly Ribbon[], inkAt: (x: number, y: number) => number): Carving["crumbs"] {
  const ps = crumbScale(sp), width = Math.max(1, Math.round(full.width * ps)), height = Math.max(1, Math.round(full.height * ps));
  const field = gpu.upload(cols, rows, "r32f", block), cut = gpu.target(width, height);
  gpu.draw(BLOCK, cut, { u_block: field, u_full: [width, height], u_spacing: sp * ps, u_ink: [1, 1, 1], u_paper: [0, 0, 0] });
  gpu.release(field);
  const carved = drawRibbons(gpu, cut, gouges, [0, 0, 0], { width, height }, full), quarter = Math.ceil(width / 4), packed = gpu.target(quarter, height);
  gpu.release(cut);
  gpu.draw(PACK, packed, { u_carved: carved });
  gpu.release(carved);
  const bytes = gpu.read(packed) as Uint8Array, ink = new Uint8Array(width * height);
  gpu.release(packed);
  for (let y = 0; y < height; y++) ink.set(bytes.subarray(y * quarter * 4, y * quarter * 4 + width), y * width);
  const s = sp * ps, mask = crumbs(ink, width, height, Math.round(2.6 * s * s), Math.round(14 * s * s), 0.35 * s, (x, y) => inkAt(x / ps, y / ps) > 0.5);
  return mask && { width, height, mask };
}

/** A grid's values kept by key for its life, the four last used. */
function keptFor<T>(store: WeakMap<Uint8Array, Map<string, T>>, grid: Uint8Array, key: string, make: () => T): T {
  let byKey = store.get(grid);
  if (!byKey) store.set(grid, (byKey = new Map()));
  let found = byKey.get(key);
  if (found) byKey.delete(key);
  else found = make();
  byKey.set(key, found);
  if (byKey.size > 4) byKey.delete(byKey.keys().next().value!);
  return found;
}

/**
 * The way the forms run, on the flow lines' grid (gc × gr cells), from the picture's untoned block ink: a busy picture
 * (a forest, a cluttered table) is carved in broad sweeps, a calm one (a portrait, a product) round every form.
 */
function flowOf(grid: Uint8Array, gc: number, gr: number, light: boolean, band: number): Float32Array {
  const ink = blockInk(grid, gc, gr, UNTONED, light, band);
  const c = blur(blur(ink, gc, gr, 1), gc, gr, 1), Bc = blur(c, gc, gr, Math.max(1, Math.round(gr * 0.02)));
  let hp = 0;
  for (let k = 0; k < c.length; k++) hp += Math.abs(c[k] - Bc[k]);
  const busy = clamp01((hp / c.length - 0.014) / 0.016);
  const T = blur3(ink, gc, gr, Math.max(1, Math.round(gr * (0.02 + 0.02 * busy))));
  return flowField(T, gc, gr, Math.max(1, Math.round(gr * (0.025 + 0.04 * busy))), 0.12 + 0.25 * busy);
}

const fields = new WeakMap<Uint8Array, Map<string, Float32Array>>(), lineSets = new WeakMap<Uint8Array, Map<string, number[][]>>();

/**
 * The flow lines the gouges run along, `sp` apart: runs of points in the full render's pixels. They are found on the
 * carving's grid (`rows`) up to 200 rows, where the lone subject's band is a cell wide for any Detail, so the way the
 * forms run is worked out once for every Detail past 66 lines.
 */
function flowLines(gpu: Gpu, input: EffectInput, rows: number, sp: number, light: boolean): number[][] {
  const { width: W, height: H } = input.full, gr = Math.min(rows, 200), gc = Math.max(8, Math.round((gr * W) / H)), grid = readGrid(gpu, input.source, gc, gr);
  const band = Math.max(1, Math.round((0.35 * sp * gr) / H)); // blockInk's band, as it rounds it
  return keptFor(lineSets, grid, `${W}x${H}|${sp}|${light}`, () => {
    const D = keptFor(fields, grid, `${light}|${band}`, () => flowOf(grid, gc, gr, light, band));
    return streams(D, gc, gr, W, H, () => sp, sp, 0.62);
  });
}

const wobbles = new WeakMap<Uint8Array, Map<string, Float32Array>>();

function carve(gpu: Gpu, input: EffectInput, grid: Uint8Array, cols: number, rows: number, lines: number, gouge: boolean): Carving {
  const { width: W, height: H } = input.full, { tone } = input, sp = H / lines, cell = H / rows, light = lightMarks(input.colours, tone.invert), band = (0.35 * sp * rows) / H;
  const ink = blockInk(grid, cols, rows, tone, light, band), c = blur(blur(ink, cols, rows, 1), cols, rows, 1);
  // the base block cut on the grid first: crumbs and pinholes smaller than about a gouge across go, so none is drawn as a square chip
  const M = new Uint8Array(c.length), cb = Float32Array.from(c);
  for (let k = 0; k < M.length; k++) M[k] = c[k] > CLEARED ? 1 : 0;
  const amin = Math.max(4, Math.round(((1.3 * sp) / cell) ** 2)), islands = specks(M, cols, rows, amin, 1), holes = specks(M, cols, rows, amin, 0);
  for (let k = 0; k < cb.length; k++) {
    if (islands[k]) cb[k] = Math.min(cb[k], 0);
    else if (holes[k]) cb[k] = Math.max(cb[k], 0.16);
  }
  const block = blur3(cb, cols, rows, 1);
  if (!gouge) return { cols, rows, block, sp, gouges: null, crumbs: null };
  // gouges stop short of a sharp edge of the block
  const EG = new Float32Array(cols * rows);
  for (let y = 0, k = 0; y < rows; y++)
    for (let i = 0; i < cols; i++, k++) {
      const gx = block[k + (i < cols - 1 ? 1 : 0)] - block[k - (i > 0 ? 1 : 0)], gy = block[k + (y < rows - 1 ? cols : 0)] - block[k - (y > 0 ? cols : 0)];
      EG[k] = smooth(0.3, 0.75, (Math.hypot(gx, gy) * sp) / (2 * cell));
    }
  const EGs = blur3(EG, cols, rows, Math.max(1, Math.round((0.4 * sp) / cell)));
  const wobble = keptFor(wobbles, grid, `${input.seed}`, () => softNoise(cols, rows, Math.round(rows * 0.03), mulberry32(input.seed * 13 + 3)));
  const at = (g: Float32Array) => (x: number, y: number) => bilinear(g, cols, rows, x / cell, y / cell), inkAt = at(c);
  const gouges = gougeRibbons(flowLines(gpu, input, rows, sp, light), W, H, sp, inkAt, at(wobble), at(EGs));
  return { cols, rows, block, sp, gouges, crumbs: crumbsOf(gpu, input.full, block, cols, rows, sp, gouges, inkAt) };
}

const kept = new WeakMap<Uint8Array, Map<string, Carving>>();

/** A grid's carving, kept for the grid's life: the full render after a draft draws the draft's carving again. */
function carvingOf(gpu: Gpu, input: EffectInput): Carving {
  const { width: W, height: H } = input.full, { tone } = input, lines = Math.max(8, num(input.values, "detail")), gouge = choice(input.values, "carve") !== "flat";
  const rows = Math.min(640, Math.max(60, Math.round(lines * 3))), cols = Math.max(8, Math.round(W / (H / rows))), grid = readGrid(gpu, input.source, cols, rows);
  const key = `${W}x${H}|${lines}|${gouge ? input.seed : "flat"}|${tone.contrast}|${tone.light}|${lightMarks(input.colours, tone.invert)}`;
  return keptFor(kept, grid, key, () => carve(gpu, input, grid, cols, rows, lines, gouge));
}

const linocut: Effect = {
  shaders: [BLOCK, CLEAR, PACK, ...RIBBON_SHADERS],
  render(gpu, input) {
    const plan = carvingOf(gpu, input), { colours, size } = input, paper = colours.paper.map((v) => v / 255);
    const field = gpu.upload(plan.cols, plan.rows, "r32f", plan.block), block = gpu.target(size.width, size.height);
    gpu.draw(BLOCK, block, { u_block: field, u_full: [input.full.width, input.full.height], u_spacing: plan.gouges ? plan.sp : 0, u_ink: colours.ink.map((v) => v / 255), u_paper: paper });
    gpu.release(field);
    if (!plan.gouges) return block;
    const carved = drawRibbons(gpu, block, plan.gouges, colours.paper, size, input.full);
    gpu.release(block);
    if (!plan.crumbs) return carved;
    const mask = gpu.upload(plan.crumbs.width, plan.crumbs.height, "r8", plan.crumbs.mask), out = gpu.target(size.width, size.height);
    gpu.draw(CLEAR, out, { u_carved: carved, u_crumbs: mask, u_paper: paper });
    gpu.release(carved, mask);
    return out;
  },
};

export default linocut;
