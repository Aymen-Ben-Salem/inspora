import { lightMarks, lum, markColour, type Rgb } from "../engine/colour";
import { choice, type Effect, type EffectInput, num } from "../engine/effect";
import type { Gpu, Surface } from "../engine/gpu/gpu";
import { averagedMain } from "../engine/helpers/averaged";
import { boxBlur, blur3 as blur3Surface, sample } from "../engine/gpu/passes";
import { bilinear, blur, blur3, clamp01, coverage, steadyTone, stretchOf, toned } from "../engine/grid";
import type { VectorArt, VectorPart } from "../export/svg";
import { monoBytes, monoFamily } from "../engine/helpers/fonts";
import { vectorArt } from "../engine/helpers/vector";
import { readGrid } from "../engine/helpers/read";
import { fieldEAOf } from "../engine/helpers/tone-ea";

// ASCII: the picture typed in characters, each cell taking the character whose ink is nearest the ink its place needs,
// or the line along a strong edge (| / - \ _), or, with Your word, the word's letters in turn, fainter where the picture
// is light. Ported from his `glyphGrid`, `edgeGlyphs` and `ramp` with their Nov 29 fix (effects.js at dd71277). He set
// the characters in Inter; ours are DM Mono, the effects' own face, so the ranking by ink is measured on it. Blocks and
// Braille are drawn here, not set in a font: DM Mono's Latin cut doesn't hold them, and a device's own font would draw a
// different picture on every device. His edges filter the fine grid's light at full size; ours work the filter out a
// cell at a time on the GPU (fineLight), which tips under 2% of the line cells and keeps a drag of Detail moving. The
// layout (asciiLayout) is the SVG and TXT exports' too.
//
// For speed, a draw reads nothing back from the GPU but the cells' own grid: the edge characters' codes stay on the
// GPU and take their cells there (LINED), and they, the character atlas and the picture's light stretch are kept
// between draws.

/** A cell's width over its height, close to a monospaced glyph's box. */
export const GLYPH_W = 0.62;

const SETS: Record<string, string> = {
  classic: " .:;+*o%#@",
  dense: " .'`^\",:;Il!i><~+_-?][}{1)(|/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$",
  blocks: " ░▒▓█",
  braille: " ⠁⠂⠄⡀⠃⠅⠉⠑⠆⠊⠒⠤⠇⠋⠓⠣⠕⠜⠪⠴⠏⠗⠟⠧⠯⠷⠿⡷⡿⣷⣿",
};

/** The word typed when Your word holds nothing that can be typed. */
export const FALLBACK_WORD = "HELLO";

/** A word as Your word types it: letters, digits and plain punctuation, at most 24, or the fallback. */
export function cleanWord(word: string): string[] {
  const kept = [...word].filter((ch) => /[\p{L}\p{N}.,'!?&+\-]/u.test(ch) && !/[ᅟᅠㅤﾠ]/.test(ch)).slice(0, 24);
  return kept.length ? kept : [...FALLBACK_WORD];
}

/** A Braille cell's dots, by bit: 1-3 and 7 down the left, 4-6 and 8 down the right (column, row). */
const BRAILLE = [[0, 0], [0, 1], [0, 2], [1, 0], [1, 1], [1, 2], [0, 3], [1, 3]] as const;

const SHADES: Record<string, (x: number, y: number) => boolean> = {
  "░": (x, y) => x % 2 === 0 && y % 2 === 0,
  "▒": (x, y) => (x + y) % 2 === 0,
  "▓": (x, y) => !(x % 2 === 1 && y % 2 === 1),
  "█": () => true,
};

/**
 * Draws a character centred at (0, 0) in a cell `cw` × `ch`, white. Shades fill the cell with squares, 4 across and
 * 6 down, a quarter, a half, three quarters or all of them; Braille puts its code point's dots on a 2 × 4 grid; the
 * rest is type.
 */
function drawChar(g: OffscreenCanvasRenderingContext2D, ch: string, cw: number, chH: number) {
  const shade = SHADES[ch];
  if (shade) {
    // the squares on the cell's edge reach half a pixel past it, so neighbouring cells meet without a seam
    const sx = cw / 4, sy = chH / 6, past = (k: number, last: number) => (k === 0 || k === last ? 0.5 : 0);
    for (let y = 0; y < 6; y++)
      for (let x = 0; x < 4; x++)
        if (shade(x, y)) g.fillRect(-cw / 2 + x * sx - (x === 0 ? 0.5 : 0), -chH / 2 + y * sy - (y === 0 ? 0.5 : 0), sx + past(x, 3), sy + past(y, 5));
    return;
  }
  const code = ch.codePointAt(0)!;
  if (code >= 0x2800 && code <= 0x28ff) {
    // dots 1-3 and 7 down the left, 4-6 and 8 down the right
    const bits = code - 0x2800, p = Math.min(cw * 0.4, chH * 0.21), r = p * 0.32;
    g.beginPath();
    BRAILLE.forEach(([c, row], b) => {
      if (!(bits & (1 << b))) return;
      const x = (c - 0.5) * p, y = (row - 1.5) * p;
      g.moveTo(x + r, y);
      g.arc(x, y, r, 0, Math.PI * 2);
    });
    g.fill();
    return;
  }
  g.fillText(ch, 0, 0);
}

type Ramp = { ch: string; v: number }[];
const ramps = new Map<string, Ramp>();

/** A set's characters sorted by the ink each puts down, measured once at 48 px, 0 (the lightest) to 1. */
function rampOf(set: string, family: string): Ramp {
  const key = `${set}|${family}`, kept = ramps.get(key);
  if (kept) return kept;
  const S = 48, w = Math.round(S * GLYPH_W), canvas = new OffscreenCanvas(w, S), g = canvas.getContext("2d", { willReadFrequently: true });
  if (!g) throw new Error("No 2D canvas to measure the characters on.");
  g.font = `500 ${S * 0.96}px ${family}`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillStyle = "#fff";
  const measured = [...new Set(SETS[set] ?? SETS.classic)]
    .map((ch) => {
      g.clearRect(0, 0, w, S);
      g.save();
      g.translate(w / 2, S / 2);
      drawChar(g, ch, w, S);
      g.restore();
      const d = g.getImageData(0, 0, w, S).data;
      let a = 0;
      for (let i = 3; i < d.length; i += 4) a += d[i];
      return { ch, v: a / (w * S) / 255 };
    })
    .sort((p, q) => p.v - q.v);
  const lo = measured[0].v, hi = measured[measured.length - 1].v || 1;
  for (const m of measured) m.v = (m.v - lo) / (hi - lo || 1);
  ramps.set(key, measured);
  return measured;
}

/** Where in a ramp the character whose ink is nearest v is. */
function pickAt(ramp: Ramp, v: number): number {
  let lo = 0, hi = ramp.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (ramp[mid].v < v) lo = mid;
    else hi = mid;
  }
  return v - ramp[lo].v < ramp[hi].v - v ? lo : hi;
}

/** The character whose ink is nearest v. */
export const pick = (ramp: Ramp, v: number): string => ramp[pickAt(ramp, v)].ch;

/**
 * The edge characters: the tone at 4 × 4 samples a cell, its Sobel gradient binned into four directions; a cell where
 * enough samples share one strong direction gets the line along it (| / - \), and a level line low in its cell sits on
 * the baseline (_). `T` is the tone at cols·4 × rows·4.
 */
export function edgeChars(T: ArrayLike<number>, cols: number, rows: number, edges: number): (string | null)[] {
  const w = cols * 4, h = rows * 4, out: (string | null)[] = new Array(cols * rows).fill(null);
  const bins = new Float32Array(cols * rows * 5), thr = (1.2 - 0.9 * edges) * 1.1, thr2 = thr * thr; // more Edges: weaker edges count too
  // the gradient's direction folded to 0..180° and binned 45° wide round 0, 45, 90 and 135 (| / - \), without an
  // angle: tan 22.5° and tan 67.5° part the bins
  const T1 = Math.tan(Math.PI / 8), T2 = Math.tan((3 * Math.PI) / 8);
  for (let y = 1; y < h - 1; y++) {
    const up = (y - 1) * w, mid = y * w, down = (y + 1) * w, cellRow = (y >> 2) * cols, high = (y & 3) - 1.5;
    for (let x = 1; x < w - 1; x++) {
      const nw = T[up + x - 1], n = T[up + x], ne = T[up + x + 1], west = T[mid + x - 1], east = T[mid + x + 1], sw = T[down + x - 1], s = T[down + x], se = T[down + x + 1];
      let gx = ne + 2 * east + se - nw - 2 * west - sw, gy = sw + 2 * s + se - nw - 2 * n - ne;
      if (gx * gx + gy * gy < thr2) continue;
      if (gy < 0) {
        gx = -gx;
        gy = -gy;
      }
      const ax = gx < 0 ? -gx : gx, b = gy > T2 * ax ? 2 : gy > T1 * ax ? (gx > 0 ? 1 : 3) : 0, c = (cellRow + (x >> 2)) * 5;
      bins[c + b]++;
      if (b === 2) bins[c + 4] += high; // a level edge's height in its cell
    }
  }
  const need = Math.round(13 - 7.5 * edges); // 10 of 16 at the default Edges
  for (let k = 0; k < cols * rows; k++) {
    let b = 0;
    for (let q = 1; q < 4; q++) if (bins[k * 5 + q] > bins[k * 5 + b]) b = q;
    if (bins[k * 5 + b] >= need) out[k] = b === 0 ? "|" : b === 1 ? "/" : b === 2 ? (bins[k * 5 + 4] / bins[k * 5 + 2] > 0.4 ? "_" : "-") : "\\";
  }
  return out;
}

/** The edge characters, and the code each is written under (0, none). */
const EDGE_CHARS = ["|", "/", "-", "\\", "_"] as const, EDGE_CODES = [null, ...EDGE_CHARS] as const;

/** The guided filter's box radius on the cells: lightFieldEA's, a twentieth of the grid's shorter side. */
const cellReach = (cols: number, rows: number) => Math.max(1, Math.round(Math.min(cols, rows) * 0.05));
const EA_AMOUNT = 0.6, EA_EPS = 0.01;

/** A grid's light stretch (grid.ts stretchOf). */
type Stretch = { from: number; span: number };

/**
 * The fine grid's light (cols·4 × rows·4 RGBA bytes) given lightFieldEA's local contrast, its guided filter worked out
 * on the cells and read between them for each sample (He and Sun, "Fast Guided Filter", 2015): the filter's
 * coefficients are smooth, so the grid 4 × 4 coarser holds them, for a sixteenth of the samples and a quarter of the
 * blur's reach. Before Contrast and Light. The light is stretched as grid.ts `stretchedLight` stretches it, by the
 * grid's own stretch unless one is given.
 */
export function fineLight(fine: Uint8Array, cols: number, rows: number, stretch: Stretch = stretchOf(fine, cols * rows * 16)): Float32Array {
  const w = cols * 4, h = rows * 4, L = new Float32Array(w * h), n = cols * rows, mean = new Float32Array(n), meanSquare = new Float32Array(n);
  for (let i = 0; i < w * h; i++) L[i] = clamp01((Math.fround((0.2126 * fine[i * 4] + 0.7152 * fine[i * 4 + 1] + 0.0722 * fine[i * 4 + 2]) / 255) - stretch.from) / stretch.span);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = L[y * w + x], k = (y >> 2) * cols + (x >> 2);
      mean[k] += v / 16;
      meanSquare[k] += (v * v) / 16;
    }
  const r = cellReach(cols, rows), m = blur(mean, cols, rows, r), m2 = blur(meanSquare, cols, rows, r), A = new Float32Array(n), B = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const v = Math.max(0, m2[k] - m[k] * m[k]), a = v / (v + EA_EPS);
    A[k] = a;
    B[k] = m[k] * (1 - a);
  }
  const mA = blur(A, cols, rows, r), mB = blur(B, cols, rows, r);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x, l = L[i], cx = (x + 0.5) / 4, cy = (y + 0.5) / 4;
      L[i] = clamp01(l + EA_AMOUNT * (l - (bilinear(mA, cols, rows, cx, cy) * l + bilinear(mB, cols, rows, cx, cy))));
    }
  return L;
}

/** edgeChars for the fine grid (cols·4 × rows·4 RGBA bytes) on the CPU, toned by Contrast and Light. */
export function edgeCharsOnCpu(fine: Uint8Array, cols: number, rows: number, tone: Pick<EffectInput["tone"], "contrast" | "light">, edges: number, stretch?: Stretch): (string | null)[] {
  return edgeChars(blur3(toned(fineLight(fine, cols, rows, stretch), tone.contrast, tone.light), cols * 4, rows * 4, 1), cols, rows, edges);
}

// The fine edges on the GPU, as edgeCharsOnCpu finds them: the light stretched from the picture, its and its square's
// means a cell, blurred, the guided filter's two coefficients a cell, blurred, the tone a sample with them read between
// cells, three boxes of radius 1, then a cell's 16 Sobel samples binned and its character's code (EDGE_CODES) written,
// a byte a cell. First, the fine grid's light, stretched as grid.ts `stretchedLight` stretches it, between the ends
// measured once a picture (pictureStretch).
const STRETCH = `
uniform sampler2D u_pic;
uniform vec2 u_stretch;       // from, span
void main() {
  vec3 c = floor(texelFetch(u_pic, ivec2(gl_FragCoord.xy), 0).rgb * 255.0 + 0.5);
  o_col = vec4(clamp(((0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255.0 - u_stretch.x) / u_stretch.y, 0.0, 1.0), 0.0, 0.0, 1.0);
}`;

const MOMENTS = `
uniform sampler2D u_light; // the fine grid's
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy) * 4;
  vec2 m = vec2(0.0);
  for (int y = 0; y < 4; y++)
    for (int x = 0; x < 4; x++) {
      float l = texelFetch(u_light, c + ivec2(x, y), 0).r;
      m += vec2(l, l * l) / 16.0;
    }
  o_col = vec4(m, 0.0, 1.0);
}`;

const COEFFS = `
uniform sampler2D u_means; // the light's mean and its square's
uniform float u_eps;
void main() {
  vec2 m = texelFetch(u_means, ivec2(gl_FragCoord.xy), 0).rg;
  float v = max(0.0, m.y - m.x * m.x), a = v / (v + u_eps);
  o_col = vec4(a, m.x * (1.0 - a), 0.0, 1.0);
}`;

const TONE = `
uniform sampler2D u_light;
uniform sampler2D u_coeffs; // the coefficients' means, a cell
uniform float u_amount;
uniform vec2 u_tone;        // Contrast, Light
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), s = textureSize(u_coeffs, 0);
  float l = texelFetch(u_light, p, 0).r;
  // read between the cells as grid.ts bilinear reads
  vec2 at = clamp((vec2(p) + 0.5) / 4.0 - 0.5, vec2(0.0), vec2(s - 1));
  ivec2 a = ivec2(at), b = min(a + 1, s - 1);
  vec2 f = at - vec2(a);
  vec2 c00 = texelFetch(u_coeffs, a, 0).rg, c10 = texelFetch(u_coeffs, ivec2(b.x, a.y), 0).rg, c01 = texelFetch(u_coeffs, ivec2(a.x, b.y), 0).rg, c11 = texelFetch(u_coeffs, b, 0).rg;
  vec2 c = c00 + (c10 - c00) * f.x + (c01 - c00) * f.y + (c00 - c10 - c01 + c11) * f.x * f.y;
  float v = clamp(l + u_amount * (l - (c.x * l + c.y)), 0.0, 1.0);
  v = clamp((v - 0.5) * u_tone.x + 0.5 + u_tone.y, 0.0, 1.0);
  o_col = vec4(v, 0.0, 0.0, 1.0);
}`;

const BINS = `
uniform sampler2D u_tone;  // the toned light, blurred, 4 × 4 samples a cell
uniform float u_thr2;      // the squared gradient an edge needs
uniform float u_need;      // the samples a direction needs
float at(ivec2 q) { return texelFetch(u_tone, q, 0).r; }
void main() {
  ivec2 cell = ivec2(gl_FragCoord.xy), s = textureSize(u_tone, 0);
  float T1 = 0.41421356237309503, T2 = 2.414213562373095;
  vec4 bins = vec4(0.0);
  float high = 0.0;
  for (int dy = 0; dy < 4; dy++)
    for (int dx = 0; dx < 4; dx++) {
      ivec2 p = cell * 4 + ivec2(dx, dy);
      if (p.x < 1 || p.y < 1 || p.x >= s.x - 1 || p.y >= s.y - 1) continue;
      float nw = at(p + ivec2(-1, -1)), n = at(p + ivec2(0, -1)), ne = at(p + ivec2(1, -1)), w = at(p + ivec2(-1, 0)),
            e = at(p + ivec2(1, 0)), sw = at(p + ivec2(-1, 1)), so = at(p + ivec2(0, 1)), se = at(p + ivec2(1, 1));
      float gx = ne + 2.0 * e + se - nw - 2.0 * w - sw, gy = sw + 2.0 * so + se - nw - 2.0 * n - ne;
      if (gx * gx + gy * gy < u_thr2) continue;
      if (gy < 0.0) { gx = -gx; gy = -gy; }
      float ax = abs(gx);
      if (gy > T2 * ax) { bins.z += 1.0; high += float(dy) - 1.5; }
      else if (gy > T1 * ax) { if (gx > 0.0) bins.y += 1.0; else bins.w += 1.0; }
      else bins.x += 1.0;
    }
  int b = 0;
  float most = bins.x;
  if (bins.y > most) { b = 1; most = bins.y; }
  if (bins.z > most) { b = 2; most = bins.z; }
  if (bins.w > most) { b = 3; most = bins.w; }
  float code = most < u_need ? 0.0 : b == 0 ? 1.0 : b == 1 ? 2.0 : b == 2 ? (high / bins.z > 0.4 ? 5.0 : 3.0) : 4.0;
  o_col = vec4(code / 255.0, 0.0, 0.0, 1.0);
}`;

/**
 * The edge characters' codes (EDGE_CODES) a cell, in red, worked out on the GPU as edgeCharsOnCpu finds the
 * characters, bar float rounding. `picture` is the fine grid on the GPU (cols·4 × rows·4), `stretch` its light's.
 * Null on a device without 32-bit float targets, where the filter's variance would round away.
 */
function edgeCodesOnGpu(gpu: Gpu, picture: Surface, stretch: Stretch, cols: number, rows: number, tone: Pick<EffectInput["tone"], "contrast" | "light">, edges: number): Surface | null {
  if (gpu.float !== "rgba32f") return null;
  const w = cols * 4, h = rows * 4, r = cellReach(cols, rows), f = gpu.float, L = gpu.target(w, h, gpu.floatOne);
  gpu.draw(STRETCH, L, { u_pic: picture, u_stretch: [stretch.from, stretch.span] });
  const moments = gpu.target(cols, rows, f);
  gpu.draw(MOMENTS, moments, { u_light: L });
  const means = boxBlur(gpu, moments, r, 1), coeffs = gpu.target(cols, rows, f);
  gpu.draw(COEFFS, coeffs, { u_means: means, u_eps: EA_EPS });
  const coeffMeans = boxBlur(gpu, coeffs, r, 1), light = gpu.target(w, h, gpu.floatOne);
  gpu.draw(TONE, light, { u_light: L, u_coeffs: coeffMeans, u_amount: EA_AMOUNT, u_tone: [tone.contrast, tone.light] });
  const blurred = blur3Surface(gpu, light, 1), codes = gpu.target(cols, rows);
  const thr = (1.2 - 0.9 * edges) * 1.1;
  gpu.draw(BINS, codes, { u_tone: blurred, u_thr2: thr * thr, u_need: Math.round(13 - 7.5 * edges) });
  gpu.release(L, moments, means, coeffs, coeffMeans, light, blurred);
  return codes;
}

/** A surface of codes read back, a byte a cell. */
const codeBytes = (gpu: Gpu, codes: Surface) => (gpu.read(codes) as Uint8Array).filter((_, i) => i % 4 === 0);

/**
 * edgeCharsOnCpu on the GPU, from the same fine grid: the same characters bar float rounding. Null on a device
 * without 32-bit float targets.
 */
export function edgeCharsOnGpu(gpu: Gpu, fine: Uint8Array, cols: number, rows: number, tone: Pick<EffectInput["tone"], "contrast" | "light">, edges: number): (string | null)[] | null {
  const picture = gpu.upload(cols * 4, rows * 4, "rgba8", fine), codes = edgeCodesOnGpu(gpu, picture, stretchOf(fine, cols * rows * 16), cols, rows, tone, edges);
  gpu.release(picture);
  if (!codes) return null;
  const bytes = codeBytes(gpu, codes);
  gpu.release(codes);
  return Array.from(bytes, (code) => EDGE_CODES[code] ?? null);
}

/** The longer side of the grid a picture's light stretch is measured on. */
const STRETCH_SIDE = 640;
const stretches = new WeakMap<Uint8Array, Stretch>();

/**
 * A picture's light stretch for its fine edges, measured once a picture on a grid of its own, not on each layout's
 * fine grid: that one was read back from the GPU only for this, 4 to 5 ms on every step of a drag of Detail.
 */
function pictureStretch(gpu: Gpu, input: Pick<EffectInput, "source" | "full">): Stretch {
  const k = Math.min(1, STRETCH_SIDE / Math.max(input.full.width, input.full.height)), cols = Math.max(4, Math.round(input.full.width * k)), rows = Math.max(4, Math.round(input.full.height * k));
  const grid = readGrid(gpu, input.source, cols, rows);
  let stretch = stretches.get(grid);
  if (!stretch) stretches.set(grid, (stretch = stretchOf(grid, cols * rows)));
  return stretch;
}

/** A layout's edge codes (EDGE_CODES), a cell each: on the GPU in red, or, found on the CPU, as bytes. */
type EdgeCodes = { surface: Surface } | { bytes: Uint8Array };

/** The layouts' edge codes the CPU found, kept where the GPU can't find them. */
const CODES_KEPT = 3;
const cpuCodes = new Map<string, Uint8Array>();

/**
 * ASCII's edge codes for a cols × rows layout, kept by picture, layout, tone and Edges: a draft and the full render
 * after it read the same ones, and so does a drag of Gamma or a colour. They stay on the GPU, where the drawing reads
 * them, so no draw waits for them to come back, and are lent again while spare (gpu.kept).
 */
function edgeCodes(gpu: Gpu, input: Pick<EffectInput, "source" | "full" | "tone">, cols: number, rows: number, edges: number): EdgeCodes {
  const tone = steadyTone(input.tone), w = cols * 4, h = rows * 4; // a redraw a hair apart keeps its codes
  const key = `ascii|codes|${input.source.key}|${input.full.width}x${input.full.height}|${cols}x${rows}|${tone.contrast}|${tone.light}|${edges}`;
  if (gpu.float === "rgba32f")
    return {
      surface: gpu.kept(input.source.surface, key, () => {
        const picture = sample(gpu, input.source, w, h), codes = edgeCodesOnGpu(gpu, picture, pictureStretch(gpu, input), cols, rows, tone, edges)!;
        gpu.release(picture);
        gpu.flush(); // the GPU works on them while the cells are typed
        return codes;
      }),
    };
  let bytes = cpuCodes.get(key);
  if (bytes) cpuCodes.delete(key); // most recently used last
  else {
    const lines: readonly (string | null)[] = EDGE_CODES;
    bytes = Uint8Array.from(edgeCharsOnCpu(readGrid(gpu, input.source, w, h), cols, rows, tone, edges, pictureStretch(gpu, input)), (c) => lines.indexOf(c));
  }
  cpuCodes.set(key, bytes);
  if (cpuCodes.size > CODES_KEPT) cpuCodes.delete(cpuCodes.keys().next().value!);
  return { bytes };
}

/** A typed character: its centre in the full render, the character, its colour and opacity. */
export type AsciiMark = { x: number; y: number; ch: string; colour: Rgb; alpha: number };

export type AsciiLayout = {
  cols: number;
  rows: number;
  /** A cell's width and height, and the type's size, full-render pixels. */
  cw: number;
  ch: number;
  size: number;
  paper: Rgb;
  marks: AsciiMark[];
};

/** What ASCII types by the ink each cell needs, before the edge characters take their cells. */
type Cells = Omit<AsciiLayout, "marks"> & {
  /** The characters that can be typed, in the atlas's order; the edge characters are the last five, from `lines` on. */
  chars: string[];
  /** Where the edge characters start in `chars`, and their codes a cell; -1 and null when no edges are typed. */
  lines: number;
  codes: EdgeCodes | null;
  /** Four floats a cell: its character's place in `chars` + 1 (0, none), its opacity. */
  typed: Float32Array;
  /** A cell's colour, RGBA bytes. */
  colours: Uint8Array;
};

async function asciiCells(gpu: Gpu, input: Pick<EffectInput, "source" | "full" | "values" | "colours" | "tone">): Promise<Cells> {
  const { width: W, height: H } = input.full, { values, colours, tone } = input;
  const rows = Math.max(4, Math.round(num(values, "detail"))), ch = H / rows, cols = Math.max(4, Math.round(W / (ch * GLYPH_W))), cw = W / cols, n = cols * rows;
  const set = choice(values, "set"), word = set === "word" ? cleanWord(String(values.word ?? "")) : null, gamma = num(values, "gamma"), edges = num(values, "edges");
  const grid = readGrid(gpu, input.source, cols, rows), codes = !word && edges > 0 ? edgeCodes(gpu, input, cols, rows, edges) : null; // asked for first: the GPU finds them meanwhile
  const cov = coverage(fieldEAOf(grid, cols, rows, 1.2), tone.contrast, tone.light, lightMarks(colours, tone.invert));
  // a flat stretch of heavy ink (a plain dark ground) is held near a mid character: a texture, not a slab
  const r = Math.max(1, Math.round(rows * 0.04)), squares = cov.map((v) => v * v), m = blur(cov, cols, rows, r), m2 = blur(squares, cols, rows, r);
  for (let i = 0; i < n; i++) {
    const cap = 0.72 + 3 * Math.sqrt(Math.max(0, m2[i] - m[i] * m[i]));
    if (cov[i] > cap) cov[i] = cap + (cov[i] - cap) * 0.4;
  }
  const ramp = word ? null : rampOf(SETS[set] ? set : "classic", await monoFamily()), blank = ramp ? ramp.findIndex((c) => c.ch === " ") : -1;
  const letters = word ? [...new Set(word)] : ramp!.map((c) => c.ch), places = word ? word.map((c) => letters.indexOf(c) + 1) : null;
  const dark = lum(colours.paper) < 0.4, typed = new Float32Array(n * 4), colourBytes = new Uint8Array(n * 4);
  for (let k = 0; k < n; k++) {
    const v = Math.max(0, (cov[k] - 0.06) / 0.94) ** gamma; // light tones fall back to bare paper, so the form reads before the texture
    if (places) {
      const alpha = Math.min(1, v * 1.15);
      if (alpha >= 0.05) {
        typed[k * 4] = places[k % places.length];
        typed[k * 4 + 1] = alpha;
      }
    } else {
      const at = pickAt(ramp!, v);
      if (at !== blank) {
        typed[k * 4] = at + 1;
        typed[k * 4 + 1] = 1;
      }
    }
    const colour = colours.original ? markColour(grid[k * 4], grid[k * 4 + 1], grid[k * 4 + 2], dark) : colours.ink;
    colourBytes[k * 4] = colour[0];
    colourBytes[k * 4 + 1] = colour[1];
    colourBytes[k * 4 + 2] = colour[2];
    colourBytes[k * 4 + 3] = 255;
  }
  return { cols, rows, cw, ch, size: ch * 0.96, paper: colours.paper, chars: codes ? [...letters, ...EDGE_CHARS] : letters, lines: codes ? letters.length : -1, codes, typed, colours: colourBytes };
}

/**
 * What ASCII types over the full render, cell by cell, an edge character where a cell has one: the SVG's and the
 * TXT's, and what the drawing shows.
 */
export async function asciiLayout(gpu: Gpu, input: Pick<EffectInput, "source" | "full" | "values" | "colours" | "tone">): Promise<AsciiLayout> {
  const cells = await asciiCells(gpu, input), { cols, rows, cw, ch, typed, colours, codes } = cells, marks: AsciiMark[] = [];
  const lines = !codes ? null : "surface" in codes ? codeBytes(gpu, codes.surface) : codes.bytes;
  if (codes && "surface" in codes) gpu.release(codes.surface);
  for (let j = 0, k = 0; j < rows; j++)
    for (let i = 0; i < cols; i++, k++) {
      const line = lines ? lines[k] : 0, place = line ? cells.lines + line : typed[k * 4];
      if (place) marks.push({ x: (i + 0.5) * cw, y: (j + 0.5) * ch, ch: cells.chars[place - 1], colour: [colours[k * 4], colours[k * 4 + 1], colours[k * 4 + 2]], alpha: line ? 1 : typed[k * 4 + 1] });
    }
  return { cols, rows, cw, ch, size: cells.size, paper: cells.paper, marks };
}

/** The ASCII as plain text, a line a row, trailing spaces trimmed. */
export function asciiText(layout: AsciiLayout): string {
  const lines = Array.from({ length: layout.rows }, () => new Array<string>(layout.cols).fill(" "));
  for (const m of layout.marks) lines[Math.floor(m.y / layout.ch)][Math.floor(m.x / layout.cw)] = m.ch;
  return lines.map((l) => l.join("").replace(/\s+$/, "")).join("\n") + "\n";
}

/**
 * The typed characters as a vector: type set in DM Mono, carried inside the file; shades and Braille as the shapes
 * drawChar draws them (the font has neither).
 */
async function asciiArt(gpu: Gpu, input: EffectInput): Promise<VectorArt> {
  const layout = await asciiLayout(gpu, input), { cw, ch } = layout, sx = cw / 4, sy = ch / 6;
  const typed: AsciiMark[] = [], squares: number[][] = [], squareRgb: number[] = [], dots: number[] = [], dotRgb: number[] = [];
  const past = (k: number, last: number) => (k === 0 || k === last ? 0.5 : 0);
  for (const m of layout.marks) {
    const shade = SHADES[m.ch], code = m.ch.codePointAt(0)!;
    if (shade) {
      for (let y = 0; y < 6; y++)
        for (let x = 0; x < 4; x++) {
          if (!shade(x, y)) continue;
          const x0 = m.x - cw / 2 + x * sx - (x === 0 ? 0.5 : 0), y0 = m.y - ch / 2 + y * sy - (y === 0 ? 0.5 : 0), x1 = x0 + sx + past(x, 3), y1 = y0 + sy + past(y, 5);
          squares.push([x0, y0, x1, y0, x1, y1, x0, y1]);
          squareRgb.push(...m.colour);
        }
    } else if (code >= 0x2800 && code <= 0x28ff) {
      const bits = code - 0x2800, p = Math.min(cw * 0.4, ch * 0.21), r = p * 0.32;
      BRAILLE.forEach(([c, row], b) => {
        if (!(bits & (1 << b))) return;
        dots.push(m.x + (c - 0.5) * p, m.y + (row - 1.5) * p, r);
        dotRgb.push(...m.colour);
      });
    } else typed.push(m);
  }
  const parts: VectorPart[] = [];
  if (squares.length) parts.push({ kind: "polygons", fill: input.colours.ink, polygons: squares, colours: squareRgb });
  if (dots.length) parts.push({ kind: "circles", fill: input.colours.ink, circles: dots, colours: dotRgb });
  if (typed.length) {
    // the canvas sets each character on its em box's middle: the alphabetic baseline sits half the box's ascent less its descent below
    const g = new OffscreenCanvas(1, 1).getContext("2d")!;
    g.font = `500 ${layout.size}px ${await monoFamily()}`;
    const m = g.measureText("H"), rise = ((m.emHeightAscent ?? m.fontBoundingBoxAscent) - (m.emHeightDescent ?? m.fontBoundingBoxDescent)) / 2;
    // the drawing's type is set white on a clear atlas, which browsers set a little bolder than dark type on paper: a
    // hairline outline gives the vector the same weight at the size it was exported at
    parts.push({ kind: "type", size: layout.size, font: { name: "Effects Mono", weight: 500, woff2: await monoBytes(500) }, rise, outline: 0.4, marks: typed });
  }
  return vectorArt(input.full, layout.paper, parts);
}

/** What the kept atlases hang on (gpu.kept): nothing but their characters, sizes and family. */
const ATLASES = {};

/** A character atlas on the GPU: an atlas cell's size and the cells to a row. */
type Atlas = { surface: Surface; cw: number; ch: number; per: number };

/**
 * Every character of a layout once, in cells 16 to a row with a pad round each: its coverage, a byte a texel, on the
 * GPU. Kept by its characters, sizes and family, so only a drag that changes them (Detail, Characters) types them
 * again, while it is spare (gpu.kept).
 */
function charAtlas(gpu: Gpu, cells: Cells, family: string): Atlas {
  const pad = Math.ceil(cells.size * 0.3) + 2, cw = Math.ceil(cells.cw) + pad * 2, ch = Math.ceil(cells.ch) + pad * 2, per = 16;
  const surface = gpu.kept(ATLASES, `${cells.chars.join("")}|${cells.cw}|${cells.ch}|${family}`, () => typedAtlas(gpu, cells, family, cw, ch, per));
  return { surface, cw, ch, per };
}

function typedAtlas(gpu: Gpu, cells: Cells, family: string, cw: number, ch: number, per: number): Surface {
  const width = cw * per, height = ch * Math.ceil(cells.chars.length / per), canvas = new OffscreenCanvas(width, height), g = canvas.getContext("2d", { willReadFrequently: true });
  if (!g) throw new Error("No 2D canvas to type on.");
  g.font = `500 ${cells.size}px ${family}`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillStyle = "#fff";
  cells.chars.forEach((c, q) => {
    g.save();
    g.translate((q % per) * cw + cw / 2, Math.floor(q / per) * ch + ch / 2);
    drawChar(g, c, cells.cw, cells.ch);
    g.restore();
  });
  const rgba = g.getImageData(0, 0, width, height).data, bytes = new Uint8Array(width * height);
  for (let i = 0; i < bytes.length; i++) bytes[i] = rgba[i * 4 + 3];
  return gpu.upload(width, height, "r8", bytes);
}

// A cell's character with the edges in: the edge character where the cell has one, else the character by its ink.
const LINED = `
uniform sampler2D u_typed;  // by its ink: the character's atlas cell + 1 (0, none), its opacity
uniform sampler2D u_codes;  // the edge character's code (0, none)
uniform float u_lines;      // the atlas cell of the first edge character
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  float code = floor(texelFetch(u_codes, c, 0).r * 255.0 + 0.5);
  o_col = code > 0.5 ? vec4(u_lines + code, 1.0, 0.0, 1.0) : texelFetch(u_typed, c, 0);
}`;

// Each pixel of the full render reads the characters of its cell and the cells round it, each placed at whole pixels
// (no resampling blur) and laid over the paper in its colour; a draft averages the full pixels it covers. A cell whose
// character's box doesn't reach the pixel is passed over before anything of it is read.
const TYPED = `
uniform vec2 u_full;
uniform vec2 u_cell;          // a cell's width and height, full pixels
uniform ivec2 u_sprite;       // an atlas cell's
uniform int u_per;            // atlas cells to a row
uniform sampler2D u_cells;    // cols × rows: the character's atlas cell + 1 (0, none), its opacity
uniform sampler2D u_colours;  // cols × rows: its colour
uniform sampler2D u_atlas;    // the characters' coverage
uniform vec3 u_paper;
vec3 typed(vec2 at) {
  ivec2 p = ivec2(floor(at + 0.5)), grid = textureSize(u_cells, 0), c0 = ivec2(floor((vec2(p) + 0.5) / u_cell));
  vec3 col = u_paper;
  for (int dj = -1; dj <= 1; dj++)
    for (int di = -1; di <= 1; di++) {
      ivec2 c = c0 + ivec2(di, dj);
      if (c.x < 0 || c.y < 0 || c.x >= grid.x || c.y >= grid.y) continue;
      ivec2 q = p - ivec2(floor((vec2(c) + 0.5) * u_cell - vec2(u_sprite) * 0.5 + 0.5));
      if (q.x < 0 || q.y < 0 || q.x >= u_sprite.x || q.y >= u_sprite.y) continue;
      vec4 cell = texelFetch(u_cells, c, 0);
      if (cell.x < 0.5) continue;
      int m = int(cell.x + 0.5) - 1;
      float a = texelFetch(u_atlas, ivec2((m % u_per) * u_sprite.x + q.x, (m / u_per) * u_sprite.y + q.y), 0).r * cell.y;
      if (a > 0.0) col = mix(col, texelFetch(u_colours, c, 0).rgb, a);
    }
  return col;
}
${averagedMain("typed")}`;

const asciiEffect: Effect = {
  shaders: [TYPED, STRETCH, MOMENTS, COEFFS, TONE, BINS, LINED],
  async render(gpu, input) {
    const { width: W, height: H } = input.full, cells = await asciiCells(gpu, input), { cols, rows, codes } = cells;
    const atlas = charAtlas(gpu, cells, await monoFamily());
    // the edge characters take their cells: on the GPU, where their codes are, or here when the CPU found them
    if (codes && "bytes" in codes)
      for (let k = 0; k < cols * rows; k++)
        if (codes.bytes[k]) {
          cells.typed[k * 4] = cells.lines + codes.bytes[k];
          cells.typed[k * 4 + 1] = 1;
        }
    let typed = gpu.upload(cols, rows, "rgba32f", cells.typed);
    if (codes && "surface" in codes) {
      const lined = gpu.target(cols, rows, "rgba32f");
      gpu.draw(LINED, lined, { u_typed: typed, u_codes: codes.surface, u_lines: cells.lines });
      gpu.release(typed);
      gpu.release(codes.surface);
      typed = lined;
    }
    const colours = gpu.upload(cols, rows, "rgba8", cells.colours), out = gpu.target(input.size.width, input.size.height);
    gpu.draw(TYPED, out, {
      u_full: [W, H],
      u_cell: [cells.cw, cells.ch],
      u_sprite: [atlas.cw, atlas.ch],
      u_per: atlas.per,
      u_cells: typed,
      u_colours: colours,
      u_atlas: atlas.surface,
      u_paper: cells.paper.map((v) => v / 255),
    });
    gpu.release(typed, colours);
    gpu.release(atlas.surface);
    return out;
  },
  vector: asciiArt,
  text: async (gpu, input) => asciiText(await asciiLayout(gpu, input)),
};

export default asciiEffect;
