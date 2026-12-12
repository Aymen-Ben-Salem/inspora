import type { Rgb } from "../engine/colour";
import { choice, type Effect, num } from "../engine/effect";
import { steadyTone } from "../engine/grid";
import { averagedMain } from "../engine/helpers/averaged";
import { type Kept, keptFor } from "../engine/helpers/kept";
import { ownColours } from "../engine/helpers/material";
import { oklabOfBytes } from "../engine/helpers/oklab";
import { type Quantised, quantise } from "../engine/helpers/quantise";
import { readGrid } from "../engine/helpers/read";

// Bricks: the picture built of plastic pieces, one to a cell of Rows to the frame's height, in Colours picked from
// it: toy bricks with a stud, ironing beads (rings) or glossy domes, on the Base. Ported from his `drawBricks` as his
// Nov 29 fix left it (effects.js at dd71277): the picture's own colours levelled (never scaled by their light, so a
// white horse stays white), and where a smooth gradient would step in wide bands between two near colours the pieces
// are mixed in a 4 × 4 ordered pattern, as a builder blends two shades. His pieces were canvas sprites; here each
// pixel draws its cell's piece, with the same gradients, laid out in the full render's pixels.

/** The Colours slider's top. */
const MOST = 32;
/** Bricks levels the picture's colours as threads do, with a gentler local contrast. */
const LEVELS = { pull: 0.6, step: 0.06 };
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const MODES = ["studs", "beads", "domes"];
/** The baseplate between beads and domes: his paper, which his build never lets you change. */
const BASE = [0x1a / 255, 0x1a / 255, 0x1a / 255];

const PIECE = `
uniform sampler2D u_pieces; // each cell's colour, its index in u_cols (r8)
uniform vec3 u_cols[${MOST}]; // 0..255
uniform vec3 u_base;
uniform vec2 u_full;
uniform vec2 u_cell; // a cell's width and height, full pixels
uniform float u_s; // his sprite's side: the gradients' unit
uniform int u_mode; // 0 studs, 1 beads, 2 domes
// how much of a full pixel a disc of radius r about m covers, at sprite point p (a sprite pixel is k full pixels)
float disc(vec2 p, vec2 m, float r, float k) { return clamp((r - length(p - m)) * k + 0.5, 0.0, 1.0); }
// a canvas radial gradient's place t at p, from the circle (c0, r0) to (c1, r1): the largest t whose circle holds p
float radial(vec2 p, vec2 c0, float r0, vec2 c1, float r1) {
  vec2 cd = c1 - c0, pd = p - c0;
  float dr = r1 - r0, a = dot(cd, cd) - dr * dr, b = dot(pd, cd) + r0 * dr, c = dot(pd, pd) - r0 * r0;
  float d = sqrt(max(b * b - a * c, 0.0)), t1 = (b + d) / a, t2 = (b - d) / a, t = max(t1, t2);
  if (r0 + t * dr < 0.0) t = min(t1, t2);
  return clamp(t, 0.0, 1.0);
}
vec3 piece(vec2 at) {
  ivec2 n = textureSize(u_pieces, 0);
  vec2 q = (at + 0.5) / u_cell;
  ivec2 g = min(ivec2(q), n - 1);
  vec3 c = u_cols[int(texelFetch(u_pieces, g, 0).r * 255.0 + 0.5)] / 255.0, hi = mix(c, vec3(1.0), 0.45), lo = c * 0.55;
  float S = u_s, m = S * 0.5, k = min(u_cell.x, u_cell.y) / S;
  vec2 p = (q - vec2(g)) * S;
  if (u_mode == 0) {
    float e = max(1.0, S * 0.06);
    vec3 col = (p.y > S - e || p.x > S - e) ? lo : (p.y < e || p.x < e) ? hi : c;
    col *= 1.0 - 0.35 * disc(p, vec2(m + S * 0.04, m + S * 0.06), S * 0.3, k);
    float t = clamp((p.x + p.y - 2.0 * (m - S * 0.3)) / (S * 1.2), 0.0, 1.0);
    col = mix(col, t < 0.5 ? mix(hi, c, t * 2.0) : mix(c, lo, t * 2.0 - 1.0), disc(p, vec2(m), S * 0.29, k));
    return mix(col, c, disc(p, vec2(m), S * 0.22, k));
  }
  if (u_mode == 1) {
    float t = radial(p, vec2(m - S * 0.12), S * 0.05, vec2(m), S * 0.46);
    vec3 col = t < 0.6 ? mix(hi, c, t / 0.6) : mix(c, lo, (t - 0.6) / 0.4);
    return mix(u_base, col, disc(p, vec2(m), S * 0.45, k)); // his path meant a hole at 0.17 but his canvas filled it: solid, as his build draws
  }
  float t = radial(p, vec2(m - S * 0.15, m - S * 0.18), S * 0.02, vec2(m), S * 0.48);
  vec3 col = t < 0.15 ? mix(vec3(1.0), hi, t / 0.15) : t < 0.6 ? mix(hi, c, (t - 0.15) / 0.45) : mix(c, lo, (t - 0.6) / 0.4);
  return mix(u_base, col, disc(p, vec2(m), S * 0.47, k));
}
${averagedMain("piece")}`;

const pieces: Kept<Quantised> = new WeakMap();

/**
 * Each cell's piece: the levelled colours quantised to `count`, then, where a cell sits between two near colours on
 * a flat stretch (no real edge within a cell of it), the nearer and the next nearer mixed by a 4 × 4 ordered pattern.
 */
export function piecesOf(grid: Uint8Array, cols: number, rows: number, tone: { contrast: number; light: number; invert: boolean }, count: number): Quantised {
  const n = cols * rows, o = ownColours(grid, cols, rows, tone, LEVELS), px = new Uint8Array(n * 3);
  for (let k = 0; k < n * 3; k++) px[k] = o[k];
  const Q = quantise(px, count), CL = Q.cols.map((c) => oklabOfBytes(Math.round(Math.max(0, Math.min(255, c[0]))), Math.round(Math.max(0, Math.min(255, c[1]))), Math.round(Math.max(0, Math.min(255, c[2]))))), lab = Q.lab;
  for (let j = 0, k = 0; j < rows; j++)
    for (let i = 0; i < cols; i++, k++) {
      const L0 = oklabOfBytes(px[k * 3], px[k * 3 + 1], px[k * 3 + 2]);
      let a = 0, b = 0, da = 9, db = 9;
      for (let q = 0; q < CL.length; q++) {
        const d = Math.hypot(L0[0] - CL[q][0], L0[1] - CL[q][1], L0[2] - CL[q][2]);
        if (d < da) {
          db = da;
          b = a;
          da = d;
          a = q;
        } else if (d < db) {
          db = d;
          b = q;
        }
      }
      const ab = Math.hypot(CL[a][0] - CL[b][0], CL[a][1] - CL[b][1], CL[a][2] - CL[b][2]);
      let rg = 0; // a flat neighbourhood only: the subject's outline never frays
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const q = Math.min(rows - 1, Math.max(0, j + dy)) * cols + Math.min(cols - 1, Math.max(0, i + dx));
          rg = Math.max(rg, Math.abs(px[q * 3] - px[k * 3]) + Math.abs(px[q * 3 + 1] - px[k * 3 + 1]) + Math.abs(px[q * 3 + 2] - px[k * 3 + 2]));
        }
      lab[k] = ab < 0.08 && rg < 36 && da / (da + db + 1e-6) > (BAYER[(j & 3) * 4 + (i & 3)] + 0.5) / 16 ? b : a;
    }
  return Q;
}

const bricks: Effect = {
  shaders: [PIECE],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values } = input, tone = steadyTone(input.tone);
    const rows = Math.max(4, Math.round(num(values, "detail"))), cell = H / rows, cols = Math.max(2, Math.round(W / cell)), cw = W / cols, count = Math.round(num(values, "colours"));
    const grid = readGrid(gpu, input.source, cols, rows);
    const Q = keptFor(pieces, grid, `${tone.contrast}|${tone.light}|${tone.invert}|${count}`, () => piecesOf(grid, cols, rows, tone, count));
    const lab = gpu.uploadKept(cols, rows, "r8", Q.lab), palette = new Float32Array(MOST * 3);
    Q.cols.forEach((c: Rgb, q) => palette.set(c, q * 3));
    const out = gpu.target(input.size.width, input.size.height);
    gpu.draw(PIECE, out, {
      u_pieces: lab,
      u_cols: palette,
      u_base: BASE,
      u_full: [W, H],
      u_cell: [cw, cell],
      u_s: Math.max(4, Math.ceil(Math.max(cw, cell))),
      u_mode: Math.max(0, MODES.indexOf(choice(values, "mode"))),
    });
    gpu.release(lab);
    return out;
  },
};

export default bricks;
