import { lightMarks, lum, type Rgb } from "../engine/colour";
import { choice, type Effect, type EffectInput, num } from "../engine/effect";
import type { Gpu } from "../engine/gpu/gpu";
import { averagedMain } from "../engine/helpers/averaged";
import { blur, blur3, coverage, toned } from "../engine/grid";
import { monoFamily } from "../engine/helpers/fonts";
import { readGrid } from "../engine/helpers/read";
import { fieldEAOf } from "../engine/helpers/tone-ea";
import { dotColour } from "./halftone";

// ASCII: the picture typed in characters, each cell taking the character whose ink is nearest the ink its place needs,
// or the line along a strong edge (| / - \ _), or, with Your word, the word's letters in turn, fainter where the picture
// is light. Ported from his `glyphGrid`, `edgeGlyphs` and `ramp` with their Nov 29 fix (effects.js at dd71277). He set
// the characters in Inter; ours are DM Mono, the effects' own face, so the ranking by ink is measured on it. Blocks and
// Braille are drawn here, not set in a font: DM Mono's Latin cut doesn't hold them, and a device's own font would draw a
// different picture on every device. The layout (asciiLayout) is the SVG and TXT exports' too.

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
    const at = [[0, 0], [0, 1], [0, 2], [1, 0], [1, 1], [1, 2], [0, 3], [1, 3]];
    g.beginPath();
    at.forEach(([c, row], b) => {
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

/** The character whose ink is nearest v. */
export function pick(ramp: Ramp, v: number): string {
  let lo = 0, hi = ramp.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (ramp[mid].v < v) lo = mid;
    else hi = mid;
  }
  return v - ramp[lo].v < ramp[hi].v - v ? ramp[lo].ch : ramp[hi].ch;
}

/**
 * The edge characters: the tone at 4 × 4 samples a cell, its Sobel gradient binned into four directions; a cell where
 * enough samples share one strong direction gets the line along it (| / - \), and a level line low in its cell sits on
 * the baseline (_). `T` is the tone at cols·4 × rows·4.
 */
export function edgeChars(T: ArrayLike<number>, cols: number, rows: number, edges: number): (string | null)[] {
  const w = cols * 4, h = rows * 4, out: (string | null)[] = new Array(cols * rows).fill(null);
  const bins = new Float32Array(cols * rows * 5), thr = (1.2 - 0.9 * edges) * 1.1; // more Edges: weaker edges count too
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const a = (dx: number, dy: number) => T[(y + dy) * w + x + dx];
      const gx = a(1, -1) + 2 * a(1, 0) + a(1, 1) - a(-1, -1) - 2 * a(-1, 0) - a(-1, 1), gy = a(-1, 1) + 2 * a(0, 1) + a(1, 1) - a(-1, -1) - 2 * a(0, -1) - a(1, -1);
      if (Math.hypot(gx, gy) < thr) continue;
      const ang = ((Math.atan2(gy, gx) * 180) / Math.PI + 180 + 22.5) % 180, b = (ang / 45) | 0, c = ((y >> 2) * cols + (x >> 2)) * 5;
      bins[c + b]++;
      if (b === 2) bins[c + 4] += (y & 3) - 1.5; // a level edge's height in its cell
    }
  const need = Math.round(13 - 7.5 * edges); // 10 of 16 at the default Edges
  for (let k = 0; k < cols * rows; k++) {
    let b = 0;
    for (let q = 1; q < 4; q++) if (bins[k * 5 + q] > bins[k * 5 + b]) b = q;
    if (bins[k * 5 + b] >= need) out[k] = b === 0 ? "|" : b === 1 ? "/" : b === 2 ? (bins[k * 5 + 4] / bins[k * 5 + 2] > 0.4 ? "_" : "-") : "\\";
  }
  return out;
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

/** What ASCII types over the full render, cell by cell: the drawing's, the SVG's and the TXT's. */
export async function asciiLayout(gpu: Gpu, input: Pick<EffectInput, "source" | "full" | "values" | "colours" | "tone">): Promise<AsciiLayout> {
  const { width: W, height: H } = input.full, { values, colours, tone } = input;
  const rows = Math.max(4, Math.round(num(values, "detail"))), ch = H / rows, cols = Math.max(4, Math.round(W / (ch * GLYPH_W))), cw = W / cols, n = cols * rows;
  const grid = readGrid(gpu, input.source, cols, rows), cov = coverage(fieldEAOf(grid, cols, rows, 1.2), tone.contrast, tone.light, lightMarks(colours, tone.invert));
  // a flat stretch of heavy ink (a plain dark ground) is held near a mid character: a texture, not a slab
  const r = Math.max(1, Math.round(rows * 0.04)), squares = cov.map((v) => v * v), m = blur(cov, cols, rows, r), m2 = blur(squares, cols, rows, r);
  for (let i = 0; i < n; i++) {
    const cap = 0.72 + 3 * Math.sqrt(Math.max(0, m2[i] - m[i] * m[i]));
    if (cov[i] > cap) cov[i] = cap + (cov[i] - cap) * 0.4;
  }
  const set = choice(values, "set"), word = set === "word" ? cleanWord(String(values.word ?? "")) : null, gamma = num(values, "gamma"), edges = num(values, "edges");
  const ramp = word ? null : rampOf(SETS[set] ? set : "classic", await monoFamily());
  let E: (string | null)[] | null = null;
  if (!word && edges > 0) {
    const w = cols * 4, h = rows * 4, fine = readGrid(gpu, input.source, w, h);
    E = edgeChars(blur3(toned(fieldEAOf(fine, w, h), tone.contrast, tone.light), w, h, 1), cols, rows, edges);
  }
  const dark = lum(colours.paper) < 0.4, marks: AsciiMark[] = [];
  for (let j = 0, k = 0; j < rows; j++)
    for (let i = 0; i < cols; i++, k++) {
      const v = Math.max(0, (cov[k] - 0.06) / 0.94) ** gamma; // light tones fall back to bare paper, so the form reads before the texture
      let c: string, alpha = 1;
      if (word) {
        c = word[k % word.length];
        alpha = Math.min(1, v * 1.15);
        if (alpha < 0.05) continue;
      } else {
        c = E?.[k] || pick(ramp!, v);
        if (c === " ") continue;
      }
      const colour = colours.original ? dotColour(grid[k * 4], grid[k * 4 + 1], grid[k * 4 + 2], dark) : colours.ink;
      marks.push({ x: (i + 0.5) * cw, y: (j + 0.5) * ch, ch: c, colour, alpha });
    }
  return { cols, rows, cw, ch, size: ch * 0.96, paper: colours.paper, marks };
}

/** The ASCII as plain text, a line a row, trailing spaces trimmed. */
export function asciiText(layout: AsciiLayout): string {
  const lines = Array.from({ length: layout.rows }, () => new Array<string>(layout.cols).fill(" "));
  for (const m of layout.marks) lines[Math.floor(m.y / layout.ch)][Math.floor(m.x / layout.cw)] = m.ch;
  return lines.map((l) => l.join("").replace(/\s+$/, "")).join("\n") + "\n";
}

/** Every character used once, in cells 16 to a row with a pad round each: its coverage, a byte a texel. */
function charAtlas(chars: readonly string[], layout: AsciiLayout, family: string) {
  const pad = Math.ceil(layout.size * 0.3) + 2, cw = Math.ceil(layout.cw) + pad * 2, ch = Math.ceil(layout.ch) + pad * 2, per = 16;
  const width = cw * per, height = ch * Math.ceil(chars.length / per), canvas = new OffscreenCanvas(width, height), g = canvas.getContext("2d", { willReadFrequently: true });
  if (!g) throw new Error("No 2D canvas to type on.");
  g.font = `500 ${layout.size}px ${family}`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillStyle = "#fff";
  chars.forEach((c, q) => {
    g.save();
    g.translate((q % per) * cw + cw / 2, Math.floor(q / per) * ch + ch / 2);
    drawChar(g, c, layout.cw, layout.ch);
    g.restore();
  });
  const rgba = g.getImageData(0, 0, width, height).data, bytes = new Uint8Array(width * height);
  for (let i = 0; i < bytes.length; i++) bytes[i] = rgba[i * 4 + 3];
  return { bytes, width, height, cw, ch, per };
}

// Each pixel of the full render reads the characters of its cell and the cells round it, each placed at whole pixels
// (no resampling blur) and laid over the paper in its colour; a draft averages the full pixels it covers.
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
      vec4 cell = texelFetch(u_cells, c, 0);
      if (cell.x < 0.5) continue;
      ivec2 q = p - ivec2(floor((vec2(c) + 0.5) * u_cell - vec2(u_sprite) * 0.5 + 0.5));
      if (q.x < 0 || q.y < 0 || q.x >= u_sprite.x || q.y >= u_sprite.y) continue;
      int m = int(cell.x + 0.5) - 1;
      float a = texelFetch(u_atlas, ivec2((m % u_per) * u_sprite.x + q.x, (m / u_per) * u_sprite.y + q.y), 0).r * cell.y;
      col = mix(col, texelFetch(u_colours, c, 0).rgb, a);
    }
  return col;
}
${averagedMain("typed")}`;

const asciiEffect: Effect = {
  shaders: [TYPED],
  async render(gpu, input) {
    const { width: W, height: H } = input.full, layout = await asciiLayout(gpu, input), { cols, rows } = layout;
    const chars = [...new Set(layout.marks.map((m) => m.ch))], index = new Map(chars.map((c, i) => [c, i]));
    const atlas = charAtlas(chars.length ? chars : [" "], layout, await monoFamily());
    const cellData = new Float32Array(cols * rows * 4), colourData = new Uint8Array(cols * rows * 4);
    for (const m of layout.marks) {
      const k = Math.round(m.y / layout.ch - 0.5) * cols + Math.round(m.x / layout.cw - 0.5);
      cellData[k * 4] = index.get(m.ch)! + 1;
      cellData[k * 4 + 1] = m.alpha;
      colourData.set([...m.colour, 255], k * 4);
    }
    const cells = gpu.upload(cols, rows, "rgba32f", cellData), colours = gpu.upload(cols, rows, "rgba8", colourData), marks = gpu.upload(atlas.width, atlas.height, "r8", atlas.bytes);
    const out = gpu.target(input.size.width, input.size.height);
    gpu.draw(TYPED, out, {
      u_full: [W, H],
      u_cell: [layout.cw, layout.ch],
      u_sprite: [atlas.cw, atlas.ch],
      u_per: atlas.per,
      u_cells: cells,
      u_colours: colours,
      u_atlas: marks,
      u_paper: layout.paper.map((v) => v / 255),
    });
    gpu.release(cells, colours, marks);
    return out;
  },
};

export default asciiEffect;
