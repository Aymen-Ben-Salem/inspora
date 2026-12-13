import { vectorArt } from "../engine/helpers/vector";
import { lightMarks, lum, markColour, type Rgb } from "../engine/colour";
import { type Effect, type EffectInput, num } from "../engine/effect";
import type { Gpu } from "../engine/gpu/gpu";
import { bilinear, blur, clamp01, smooth, steadyTone, toned } from "../engine/grid";
import { bluePoints, TILE } from "../engine/helpers/blue-points";
import { type Kept, keptLaidOut } from "../engine/helpers/kept";
import { PAPER } from "../engine/helpers/paper";
import { readGrid } from "../engine/helpers/read";
import { Strokes } from "../engine/helpers/strokes";
import { fieldEAOf } from "../engine/helpers/tone-ea";
import { mulberry32 } from "../engine/random";

// Stipple: evenly spaced dots, denser in the shadows. Ported from his final `stipple` (the Nov 29 fix, effects.js at
// dd71277): blue-noise points, each kept when its rank is under the dots its cell wants, then relaxed by weighted
// Voronoi (Secord's stippling) so they settle evenly spaced at every tone and follow the edges. The tone is read
// edge-aware, with half the picture's own dark floor given back (a mid-blue sky stays a field of dots, not a mass);
// past about 28% ink the dots stop multiplying and grow instead, so neighbours never chain into worms, and only the
// deepest blacks close up. With a Highlights ink, the shadows take the first ink and the highlights the second, and the
// mid tones stay paper.
//
// The relaxation is the slow part (ten rounds over a grid two or three times finer than the cells): on the GPU where it
// can draw into 32-bit floats, else on the CPU; once a layout, between checkpoints, so a full render shows its progress
// and can be cancelled, and a draft reuses it.

/** One ink's dots: x, y and radius each, in the full render's pixels; `rgb` per dot (three bytes each) in Original colours, else null for the ink. */
export type DotLayer = { readonly ink: Rgb; readonly dots: Float32Array; readonly rgb: Uint8Array | null };

const RELAX_ROUNDS = 10;

/** The finer grid the relaxation works on, `sub` of its cells to a cell each way (more on a small grid), and the density on it (never 0). */
function subGrid(D: Float32Array, cols: number, rows: number) {
  const sub = cols * rows > 2e5 ? 2 : 3, gw = cols * sub, gh = rows * sub, Dg = new Float32Array(gw * gh);
  for (let j = 0, k = 0; j < gh; j++) for (let i = 0; i < gw; i++, k++) Dg[k] = bilinear(D, cols, rows, (i + 0.5) / sub, (j + 0.5) / sub) + 0.002;
  return { sub, gw, gh, Dg };
}

/**
 * Weighted Voronoi relaxation, in place: each point moves to the centre of the grid cells nearest it, weighted by the
 * density squared (a weighted centroidal Voronoi settles to a density as the weight's square root in 2D, so squaring
 * keeps the dots as dense as the tone asked). Each point claims the cells round it out to 1.5 × its own spacing, so the
 * cost follows the area, not the number of points. X in cells; D the density a cell, cols × rows. relaxOnGpu's twin.
 */
async function relax(X: Float32Array, D: Float32Array, cols: number, rows: number, step: (round: number) => Promise<void>): Promise<void> {
  const n = X.length / 2, { sub, gw, gh, Dg } = subGrid(D, cols, rows);
  const best = new Float32Array(gw * gh), own = new Int32Array(gw * gh), SX = new Float64Array(n), SY = new Float64Array(n), SW = new Float64Array(n);
  for (let round = 0; round < RELAX_ROUNDS; round++) {
    await step(round);
    best.fill(1e9);
    own.fill(-1);
    for (let p = 0; p < n; p++) {
      const px = X[p * 2] * sub, py = X[p * 2 + 1] * sub, dv = Dg[Math.min(gh - 1, py | 0) * gw + Math.min(gw - 1, px | 0)], R = Math.min(12, 1.5 / Math.sqrt(Math.max(0.015, dv))) * sub;
      const x0 = Math.max(0, (px - R) | 0), x1 = Math.min(gw - 1, Math.ceil(px + R)), y0 = Math.max(0, (py - R) | 0), y1 = Math.min(gh - 1, Math.ceil(py + R));
      for (let j = y0; j <= y1; j++) {
        const dy = j + 0.5 - py, dy2 = dy * dy, row = j * gw;
        for (let i = x0; i <= x1; i++) {
          const dx = i + 0.5 - px, d2 = dx * dx + dy2;
          if (d2 < best[row + i]) {
            best[row + i] = d2;
            own[row + i] = p;
          }
        }
      }
    }
    SX.fill(0);
    SY.fill(0);
    SW.fill(0);
    for (let j = 0, k = 0; j < gh; j++)
      for (let i = 0; i < gw; i++, k++) {
        const p = own[k];
        if (p < 0) continue;
        const w = Dg[k] * Dg[k];
        SX[p] += (i + 0.5) * w;
        SY[p] += (j + 0.5) * w;
        SW[p] += w;
      }
    for (let p = 0; p < n; p++)
      if (SW[p] > 0) {
        X[p * 2] = SX[p] / SW[p] / sub;
        X[p * 2 + 1] = SY[p] / SW[p] / sub;
      }
  }
}

// The relaxation on the GPU, a point's number + 1 a cell standing for the nearest point (0, none). relax gives a cell
// the nearest point whose box reaches it, the flood the nearest it hears of: the same where dots are close, a few dots
// settled a little elsewhere where they are sparse.
// Jump flooding: each cell takes the nearest of the points its own and eight neighbours' cells hold, `u_step` cells
// away; the earlier point where two are as near, as relax keeps the first.
const FLOOD = `
uniform sampler2D u_own;
uniform sampler2D u_points; // x, y in this grid's cells, u_row a row
uniform int u_step;
uniform int u_row;
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy), size = ivec2(u_size);
  vec2 at = vec2(c) + 0.5;
  float best = 1e30, who = 0.0;
  for (int dy = -1; dy <= 1; dy++)
    for (int dx = -1; dx <= 1; dx++) {
      ivec2 q = c + ivec2(dx, dy) * u_step;
      if (q.x < 0 || q.y < 0 || q.x >= size.x || q.y >= size.y) continue;
      float o = texelFetch(u_own, q, 0).r;
      if (o < 0.5) continue;
      int p = int(o + 0.5) - 1;
      vec2 d = texelFetch(u_points, ivec2(p % u_row, p / u_row), 0).xy - at;
      float d2 = dot(d, d);
      if (d2 < best || (d2 == best && o < who)) {
        best = d2;
        who = o;
      }
    }
  o_col = vec4(who, 0.0, 0.0, 1.0);
}`;

// Each point (a texel of u_points) moved to the centre of the cells it holds within the box relax claims round it,
// weighted by the density squared; a point holding none stays.
const CENTRES = `
uniform sampler2D u_own;
uniform sampler2D u_points;
uniform sampler2D u_density;
uniform int u_row;
uniform int u_count;
uniform float u_sub;
void main() {
  ivec2 f = ivec2(gl_FragCoord.xy), size = textureSize(u_own, 0);
  vec4 me = texelFetch(u_points, f, 0);
  int p = f.y * u_row + f.x;
  if (p >= u_count) {
    o_col = me;
    return;
  }
  float dv = texelFetch(u_density, ivec2(min(size.x - 1, int(me.x)), min(size.y - 1, int(me.y))), 0).r, R = min(12.0, 1.5 / sqrt(max(0.015, dv))) * u_sub, mine = float(p + 1);
  int x0 = max(0, int(me.x - R)), x1 = min(size.x - 1, int(ceil(me.x + R))), y0 = max(0, int(me.y - R)), y1 = min(size.y - 1, int(ceil(me.y + R)));
  vec3 s = vec3(0.0);
  for (int j = 0; j < 80; j++) { // the box is at most 74 cells across
    int y = y0 + j;
    if (y > y1) break;
    for (int i = 0; i < 80; i++) {
      int x = x0 + i;
      if (x > x1) break;
      if (texelFetch(u_own, ivec2(x, y), 0).r != mine) continue;
      float w = texelFetch(u_density, ivec2(x, y), 0).r;
      w *= w;
      s += vec3((float(x) + 0.5) * w, (float(y) + 0.5) * w, w);
    }
  }
  o_col = s.z > 0.0 ? vec4(s.xy / s.z, 0.0, 1.0) : me;
}`;

/**
 * relax on the GPU, in place: the same rounds of weighted Voronoi relaxation, each cell's nearest point found by jump
 * flooding. The first round floods from each point's own cell; a point moves little in a round, so each later round
 * starts from the last one's cells and floods only near. The points come back once, after the last round. False, and
 * X untouched, on a device that can't draw into 32-bit floats, where a point's number would not be exact.
 */
async function relaxOnGpu(gpu: Gpu, X: Float32Array, D: Float32Array, cols: number, rows: number, step: (round: number) => Promise<void>): Promise<boolean> {
  if (gpu.float !== "rgba32f" || gpu.floatOne !== "r32f") return false;
  const n = X.length / 2;
  if (!n) return true;
  const { sub, gw, gh, Dg } = subGrid(D, cols, rows), row = Math.min(n, 1024), points0 = new Float32Array(row * Math.ceil(n / row) * 4), own0 = new Float32Array(gw * gh);
  for (let p = 0; p < n; p++) {
    const px = X[p * 2] * sub, py = X[p * 2 + 1] * sub;
    points0.set([px, py, 0, 1], p * 4);
    const cx = Math.min(gw - 1, px | 0), cy = Math.min(gh - 1, py | 0);
    search: for (let r = 0; r < Math.max(gw, gh); r++) // its own cell, or the nearest free one round it (the grid has several cells a point): every point starts with a cell
      for (let j = cy - r; j <= cy + r; j++)
        for (let i = cx - r; i <= cx + r; i++) {
          if ((Math.abs(i - cx) !== r && Math.abs(j - cy) !== r) || i < 0 || j < 0 || i >= gw || j >= gh || own0[j * gw + i]) continue;
          own0[j * gw + i] = p + 1;
          break search;
        }
  }
  const density = gpu.upload(gw, gh, "r32f", Dg);
  let own = gpu.upload(gw, gh, "r32f", own0), points = gpu.upload(row, points0.length / 4 / row, "rgba32f", points0);
  const flood = (steps: readonly number[]) => {
    for (const s of steps) {
      const next = gpu.target(gw, gh, "r32f");
      gpu.draw(FLOOD, next, { u_own: own, u_points: points, u_step: s, u_row: row });
      gpu.release(own);
      own = next;
    }
  };
  try {
    for (let round = 0; round < RELAX_ROUNDS; round++) {
      await step(round);
      flood(round === 0 ? [32, 16, 8, 4, 2, 1] : [4, 2, 1]);
      const next = gpu.target(points.width, points.height, "rgba32f");
      gpu.draw(CENTRES, next, { u_own: own, u_points: points, u_density: density, u_row: row, u_count: n, u_sub: sub });
      gpu.release(points);
      points = next;
    }
    const moved = gpu.read(points) as Float32Array;
    for (let p = 0; p < n; p++) {
      X[p * 2] = moved[p * 4] / sub;
      X[p * 2 + 1] = moved[p * 4 + 1] / sub;
    }
    return true;
  } finally {
    gpu.release(density, own, points);
  }
}

/** Half the picture's darkest tone (its 1st percentile of light), faded out for a true black: given back to the tone, so a picture with no black keeps its floor. */
function floorOf(grid: Uint8Array): number {
  const n = grid.length / 4, hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) hist[Math.min(255, (0.2126 * grid[i * 4] + 0.7152 * grid[i * 4 + 1] + 0.0722 * grid[i * 4 + 2]) | 0)]++;
  let lo = 0;
  for (let c = 0; lo < 255 && (c += hist[lo]) < n * 0.01; ) lo++;
  return 0.5 * (lo / 255) * smooth(0.03, 0.12, lo / 255);
}

type Look = { detail: number; size: number; contrast: number; light: number; invert: boolean; marksLight: boolean; two: boolean; image: boolean; darkPaper: boolean; seed: number; W: number; H: number };

async function layOut(gpu: Gpu, grid: Uint8Array, cols: number, rows: number, look: Look, checkpoint: (progress: number) => Promise<void>): Promise<Laid[]> {
  const n = cols * rows, cell = look.H / rows, two = look.two, random = mulberry32(look.seed * 7919 + 1);
  const t = toned(fieldEAOf(grid, cols, rows), look.contrast, look.light), lo = floorOf(grid);
  for (let i = 0; i < n; i++) t[i] += lo * (1 - t[i]); // a picture with no true black (a blue sky at the top) keeps half its floor
  if (two ? look.invert : !look.marksLight) for (let i = 0; i < n; i++) t[i] = 1 - t[i]; // one ink: t is now the ink each cell wants
  // Ink c a cell → dot density (dots a cell²) and radius (cells). Light tones: base-size dots, more of them. Past C1 the
  // dots multiply slowly and grow instead, up to 0.39 of their hex spacing; only the deepest blacks close into solid. Where
  // they grow they are placed by a smoothed density (an even, near-hex lattice) and the detail rides on their size.
  const r0 = 0.5 * look.size, a0 = Math.PI * r0 * r0, C1 = 0.28, rho1 = C1 / a0, H3 = Math.sqrt(3) / 2;
  const rhoOf = (c: number) => (c <= C1 ? c / a0 : rho1 * (1 + (c - C1) * 1.2));
  const field = (C: Float32Array, close: number): [Float32Array, Float32Array] => {
    const D = new Float32Array(n), R = new Float32Array(n);
    for (let k = 0; k < n; k++) D[k] = rhoOf(C[k]);
    const S = blur(blur(D, cols, rows, 1), cols, rows, 1), out = new Float32Array(n);
    for (let k = 0; k < n; k++) out[k] = D[k] + (S[k] - D[k]) * smooth(C1 - 0.1, C1 + 0.15, C[k]); // smoothed only where the dots grow
    for (let k = 0; k < n; k++) {
      const c = C[k];
      if (c <= C1) {
        R[k] = r0;
        continue;
      }
      const sp = Math.sqrt(1 / (H3 * Math.max(1e-3, out[k])));
      R[k] = Math.max(r0 * 0.8, Math.min(0.39 * sp, Math.sqrt((c * H3) / Math.PI) * sp)) + close * smooth(0.93, 1, c) * 0.24 * sp; // only the deepest blacks close up
    }
    return [out, R];
  };
  const CA = new Float32Array(n), CB = two ? new Float32Array(n) : null;
  for (let k = 0; k < n; k++) {
    if (CB) {
      CA[k] = clamp01((0.44 - t[k]) * 3.2);
      CB[k] = clamp01((t[k] - 0.56) * 3.2);
    } else CA[k] = clamp01((t[k] - 0.06) / 0.92) ** 1.2;
  }
  const [DA, WA] = field(CA, 1), B = CB ? field(CB, 0) : null; // the highlight ink stays dots
  const XA: number[] = [], XB: number[] = [], P = bluePoints(), G = TILE, N = G * G, ox = random() * G, oy = random() * G; // the seed slides the tile
  for (let ty = 0; ty < rows; ty += G)
    for (let tx = 0; tx < cols; tx += G)
      for (let q = 0; q < N; q++) {
        const cx = tx + ((P[q * 2] + ox) % G), cy = ty + ((P[q * 2 + 1] + oy) % G);
        if (cx >= cols || cy >= rows) continue;
        const u = (q + 0.5) / N;
        if (u < bilinear(DA, cols, rows, cx, cy)) XA.push(cx, cy);
        else if (B && u < bilinear(B[0], cols, rows, cx, cy)) XB.push(cx, cy); // the mid tones stay paper
      }
  const xa = Float32Array.from(XA), xb = Float32Array.from(XB), inks = B ? 2 : 1;
  const relaxed = async (X: Float32Array, D: Float32Array, step: (round: number) => Promise<void>) => {
    if (!(await relaxOnGpu(gpu, X, D, cols, rows, step))) await relax(X, D, cols, rows, step);
  };
  await relaxed(xa, DA, (round) => checkpoint(round / RELAX_ROUNDS / inks));
  if (B) await relaxed(xb, B[0], (round) => checkpoint((RELAX_ROUNDS + round) / RELAX_ROUNDS / inks));
  const dotsOf = (X: Float32Array, R: Float32Array) => {
    const dots = new Float32Array((X.length / 2) * 3);
    for (let p = 0, d = 0; p < X.length; p += 2, d += 3) dots.set([X[p] * cell, X[p + 1] * cell, cell * bilinear(R, cols, rows, X[p], X[p + 1])], d);
    return dots;
  };
  let rgb: Uint8Array | null = null;
  if (look.image && !two) { // each dot in the picture's colour under it
    rgb = new Uint8Array((xa.length / 2) * 3);
    for (let p = 0, d = 0; p < xa.length; p += 2, d += 3) {
      const k = (Math.min(rows - 1, xa[p + 1] | 0) * cols + Math.min(cols - 1, xa[p] | 0)) * 4;
      rgb.set(markColour(grid[k], grid[k + 1], grid[k + 2], look.darkPaper), d);
    }
  }
  const layers: Laid[] = [{ dots: dotsOf(xa, WA), rgb }];
  if (B) layers.push({ dots: dotsOf(xb, B[1]), rgb: null });
  return layers;
}

/** A layer as laid out: its ink is given when drawn (the first layer Ink, a second Ink 2), so a change of ink doesn't lay the dots out again. */
type Laid = Omit<DotLayer, "ink">;

const kept: Kept<Laid[]> = new WeakMap();
const HEX = /^#[0-9a-f]{6}$/i;

/** The dots for a layer, by ink, over the full render's frame (also what its SVG draws). Laid out once and kept. */
export async function stippleDots(gpu: Gpu, input: Pick<EffectInput, "source" | "full" | "tone" | "colours" | "values" | "seed" | "checkpoint">): Promise<DotLayer[]> {
  const { width: W, height: H } = input.full, { values, colours } = input, tone = steadyTone(input.tone);
  const rows = Math.max(8, Math.round(num(values, "detail"))), cols = Math.max(8, Math.round(W / (H / rows))), grid = readGrid(gpu, input.source, cols, rows);
  const look: Look = {
    detail: rows, size: num(values, "size"), contrast: tone.contrast, light: tone.light, invert: tone.invert, marksLight: lightMarks(colours, tone.invert),
    two: !colours.original && HEX.test(String(values.ink2 ?? "")), image: colours.original, darkPaper: lum(colours.paper) < 0.4, seed: input.seed, W, H,
  };
  const layers = await keptLaidOut(kept, grid, JSON.stringify(look), () => layOut(gpu, grid, cols, rows, look, input.checkpoint ?? (async () => {})));
  return layers.map((layer, i) => ({ ...layer, ink: i === 0 ? colours.ink : colours.ink2 }));
}

const stipple: Effect = {
  shaders: [PAPER, FLOOD, CENTRES],
  async render(gpu, input) {
    const layers = await stippleDots(gpu, input), { size, full, colours } = input, pen = new Strokes(size, full);
    for (const { ink, dots, rgb } of layers)
      for (let d = 0; d < dots.length; d += 3) pen.dot(dots[d], dots[d + 1], dots[d + 2], 1, rgb ? [rgb[d], rgb[d + 1], rgb[d + 2]] : ink);
    const out = gpu.target(size.width, size.height);
    gpu.draw(PAPER, out, { u_paper: colours.paper.map((v) => v / 255) });
    gpu.marks(out, "strokes", pen.marks);
    return out;
  },
  async vector(gpu, input) {
    const layers = await stippleDots(gpu, input);
    return vectorArt(input.full, input.colours.paper, layers.map(({ ink, dots, rgb }) => ({ kind: "circles", fill: ink, circles: dots, colours: rgb ?? undefined })));
  },
};

export default stipple;
