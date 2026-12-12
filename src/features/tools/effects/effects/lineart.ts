import { lum, type Rgb } from "../engine/colour";
import { choice, type Effect, type EffectInput, num } from "../engine/effect";
import type { Gpu, Surface } from "../engine/gpu/gpu";
import { boxBlur, blur3 as blur3Surface } from "../engine/gpu/passes";
import { bloomHalo } from "../engine/gpu/tone";
import { blur, blur3, smooth, steadyTone, toned } from "../engine/grid";
import { FIELDS_GLSL } from "../engine/helpers/fields";
import { type Kept, keptFor, keptLaidOut } from "../engine/helpers/kept";
import { fieldOf, gridSurface, readGrid } from "../engine/helpers/read";
import { fieldEAOf, guided } from "../engine/helpers/tone-ea";
import { ghash } from "../engine/random";

// Line art: clean lines traced from the edges. Ported from his final `drawLineArt` (the Nov 29 fix) and `drawOutline`
// (effects.js at dd71277). Ink, Blueprint, Neon and Night: an extended difference of Gaussians on the edge-aware tone,
// smoothed first so texture under the line level is averaged away; specks dropped, crowded short marks (grass, leaves)
// thinned to a few strokes, a more sensitive pass joining the firm lines, and a finer one keeping long quiet lines (dark
// hair on a dark backdrop); Weight thickens, Tone washes the shadows beside the forms. Blueprint adds a grid, Neon
// glows, Night keeps the brightest parts lit warm and glows a little. Outline traces the light's slope (Sobel) and lets
// each line expose the tint like light on film, on a dark paper with a three-width bloom. Outline opens on colours of
// our own (Image Effects spec, "Effects and kinds that came from X posts"), not the violet on black it came with.
//
// All of it is worked out on a grid at most 1000 rows tall (Outline 1100) and drawn read smoothly between the cells.
// The edges are kept while the picture and their settings stay; on a device that draws into floats, Weight, Tone and
// all of Outline are a few passes on the GPU each render, and on one that can't they are kept too.

type Tone = { contrast: number; light: number };

/** Edges where the narrow blur dips under the wide one past `eps`, through a steep curve: his XDoG's line. */
function dog(G1: Float32Array, G2: Float32Array, eps: number, phi: number): Float32Array {
  const C = new Float32Array(G1.length);
  for (let k = 0; k < C.length; k++) {
    const dd = G1[k] - 0.985 * G2[k] - 0.0075;
    C[k] = dd >= eps ? 0 : Math.min(1, -Math.tanh(phi * (dd - eps)));
  }
  return C;
}

/** The marks (C > t) as kept pieces: a mask (1 a kept mark's cell), each piece's cells in `members`, and its start, end, extent and centre in `pieces`. */
type Pieces = { M: Float32Array; members: Int32Array; pieces: number[] };

/**
 * Marks (C > t) as 8-connected pieces, cleaned in place: a piece shorter than `base` cells (its bounding box's longer
 * side) is a speck and goes; with `need`, so does a piece holding no cell where need > 0.5 (hysteresis).
 */
function despeck(C: Float32Array, cols: number, rows: number, t: number, base: number, need?: Float32Array): Pieces {
  const n = cols * rows, seen = new Uint8Array(n), stack = new Int32Array(n), members = new Int32Array(n), pieces: number[] = []; // each: start, end, extent, x, y
  let m = 0;
  for (let i0 = 0; i0 < n; i0++) {
    if (seen[i0] || C[i0] <= t) continue;
    let sp = 0, x0 = cols, x1 = 0, y0 = rows, y1 = 0, strong = !need;
    const m0 = m;
    stack[sp++] = i0;
    seen[i0] = 1;
    while (sp) {
      const k = stack[--sp], x = k % cols, y = (k / cols) | 0;
      members[m++] = k;
      if (need && need[k] > 0.5) strong = true;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= rows) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= cols) continue;
          const q = yy * cols + xx;
          if (!seen[q] && C[q] > t) {
            seen[q] = 1;
            stack[sp++] = q;
          }
        }
      }
    }
    const extent = Math.max(x1 - x0, y1 - y0) + 1;
    if (!strong || extent < base) {
      for (let j = m0; j < m; j++) C[members[j]] = 0;
      continue;
    }
    pieces.push(m0, m, extent, (x0 + x1) >> 1, (y0 + y1) >> 1);
  }
  const M = new Float32Array(n);
  for (let k = 0; k < n; k++) M[k] = C[k] > t ? 1 : 0;
  return { M, members, pieces };
}

/**
 * Where the marks crowd (ink covering much of a wide window) the pieces under `long` thin, a fixed share by a hash of
 * where they sit, as a pen draws a field with a few strokes; long lines all stay. In place; returns the crowding, 0..1.
 */
function thinCrowded(C: Float32Array, { M, members, pieces }: Pieces, cols: number, rows: number, long: number): Float32Array {
  const n = cols * rows, r = Math.max(3, Math.round(rows * 0.025)), cov = blur(blur(M, cols, rows, r), cols, rows, r), crowd = new Float32Array(n);
  for (let k = 0; k < n; k++) crowd[k] = smooth(0.1, 0.26, cov[k]);
  for (let p = 0; p < pieces.length; p += 5) {
    if (pieces[p + 2] >= long) continue;
    if (ghash(pieces[p + 3], pieces[p + 4], 41) < 0.7 * crowd[pieces[p + 4] * cols + pieces[p + 3]])
      for (let j = pieces[p]; j < pieces[p + 1]; j++) {
        C[members[j]] = 0;
        M[members[j]] = 0;
      }
  }
  return crowd;
}

/** The soft fringe (C > 0 off the mask) kept only within two cells of a kept mark: a removed piece's goes with it. In place. */
function trimFringe(C: Float32Array, { M }: Pieces, cols: number, rows: number) {
  for (let y = 0, k = 0; y < rows; y++)
    for (let x = 0; x < cols; x++, k++) {
      if (!(C[k] > 0) || M[k]) continue;
      let near = false;
      for (let j = Math.max(0, y - 2), j1 = Math.min(rows - 1, y + 2); j <= j1 && !near; j++)
        for (let i = Math.max(0, x - 2), i1 = Math.min(cols - 1, x + 2); i <= i1; i++)
          if (M[j * cols + i]) {
            near = true;
            break;
          }
      if (!near) C[k] = 0;
    }
}

/** despeck, then thinCrowded (when `long` is given), then trimFringe: returns the crowding, or null without `long`. */
function clean(C: Float32Array, cols: number, rows: number, t: number, base: number, long: number, need?: Float32Array): Float32Array;
function clean(C: Float32Array, cols: number, rows: number, t: number, base: number, long: null, need?: Float32Array): null;
function clean(C: Float32Array, cols: number, rows: number, t: number, base: number, long: number | null, need?: Float32Array): Float32Array | null {
  const kept = despeck(C, cols, rows, t, base, need), crowd = long === null ? null : thinCrowded(C, kept, cols, rows, long);
  trimFringe(C, kept, cols, rows);
  return crowd;
}

type EdgeLook = Tone & { detail: number; thresh: number };
type InkLook = { weight: number; wash: number; night: boolean };
/**
 * The slow part of the ink line, kept apart so a drag of Weight, Tone or the kind draws without it: four floats a cell,
 * its line before Weight and Tone (0..1), the crowding, the smoothed light and the toned light, as the GPU reads them.
 */
type Edges = { readonly cells: Float32Array };
/**
 * The ink line's three passes before cleaning, 0..1 a cell: the firm line (C), a more sensitive one on the same light
 * (Ch) and one on the light smoothed finer (Cw); and the light the first two were found in, smoothed (LS).
 */
type Passes = { C: Float32Array; Ch: Float32Array; Cw: Float32Array; LS: Float32Array };

/** The two blurs' radii and the curve's threshold for a grid `rows` tall (Detail narrows the blurs, Lines lowers the threshold), and the two smoothings' box radii. */
function edgeScales(rows: number, look: EdgeLook) {
  const sg = 0.6 + (1 - look.detail) * 2.6 * (rows / 700);
  return { r1: Math.max(1, Math.round(sg)), r2: Math.max(2, Math.round(sg * 1.7)), eps: -0.004 - (1 - look.thresh) * 0.03, near: Math.max(2, Math.round(rows * 0.01)), fine: Math.max(2, Math.round(rows * 0.006)) };
}
/** The curve's steepness, and the two smoothings' (guided filters') eps: the near one averages grass blades and leaves and keeps the outlines, the fine one keeps long quiet lines. */
const PHI = 120, NEAR_EPS = 0.012, FINE_EPS = 0.004;

/** The three passes from the toned light L on the CPU, between checkpoints. */
async function passesOnCpu(L: Float32Array, cols: number, rows: number, look: EdgeLook, step: (progress: number) => Promise<void>): Promise<Passes> {
  const { r1, r2, eps, near, fine } = edgeScales(rows, look), LS = guided(L, L, cols, rows, near, NEAR_EPS);
  await step(0.15);
  const G1 = blur3(LS, cols, rows, r1), G2 = blur3(LS, cols, rows, r2), C = dog(G1, G2, eps, PHI), Ch = dog(G1, G2, eps * 0.45, PHI * 1.6), L0 = guided(L, L, cols, rows, fine, FINE_EPS);
  return { C, Ch, Cw: dog(blur3(L0, cols, rows, r1), blur3(L0, cols, rows, r2), eps * 0.45, PHI * 1.6), LS };
}

// The three passes on the GPU, as passesOnCpu finds them: the light and its square, twice over, for the two smoothings'
// box means (near in r and g, fine in b and a); each smoothing's two coefficients a cell; their box means applied to
// the light; the two smoothed lights blurred at the two widths; the three lines, and the near-smoothed light.
const MOMENTS = `
uniform sampler2D u_light;
void main() {
  float l = texelFetch(u_light, ivec2(gl_FragCoord.xy), 0).r;
  o_col = vec4(l, l * l, l, l * l);
}`;

const COEFFS = `
uniform sampler2D u_means;
uniform vec2 u_eps; // near, fine
void main() {
  vec4 m = texelFetch(u_means, ivec2(gl_FragCoord.xy), 0);
  float vn = m.y - m.x * m.x, vf = m.w - m.z * m.z, an = vn / (vn + u_eps.x), af = vf / (vf + u_eps.y);
  o_col = vec4(an, m.x - an * m.x, af, m.z - af * m.z);
}`;

const SMOOTHED = `
uniform sampler2D u_light;
uniform sampler2D u_coeffs; // their box means
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  float l = texelFetch(u_light, p, 0).r;
  vec4 c = texelFetch(u_coeffs, p, 0);
  float near = c.x * l + c.y, fine = c.z * l + c.w;
  o_col = vec4(near, near, fine, fine);
}`;

const LINES = `
uniform sampler2D u_blurred;  // the near-smoothed light narrow (r) and wide (g), the fine-smoothed (b, a)
uniform sampler2D u_smoothed;
uniform float u_eps;
float dog(float g1, float g2, float eps, float phi) {
  float dd = g1 - 0.985 * g2 - 0.0075;
  return dd >= eps ? 0.0 : min(1.0, -tanh(max(phi * (dd - eps), -10.0)));
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 g = texelFetch(u_blurred, p, 0);
  o_col = vec4(dog(g.x, g.y, u_eps, ${PHI.toFixed(1)}), dog(g.x, g.y, u_eps * 0.45, ${(PHI * 1.6).toFixed(1)}), dog(g.z, g.w, u_eps * 0.45, ${(PHI * 1.6).toFixed(1)}), texelFetch(u_smoothed, p, 0).r);
}`;

/**
 * passesOnCpu on the GPU: five passes and one read-back in place of most of a second's filters on a grid 1,000 rows
 * tall. Null on a device that can't draw into 32-bit floats: the smoothings' variance in flat light is lost in 16 bits.
 */
function passesOnGpu(gpu: Gpu, L: Float32Array, cols: number, rows: number, look: EdgeLook): Passes | null {
  if (gpu.float !== "rgba32f") return null;
  const { r1, r2, eps, near, fine } = edgeScales(rows, look), light = gpu.upload(cols, rows, "r32f", L), moments = gpu.target(cols, rows, "rgba32f");
  gpu.draw(MOMENTS, moments, { u_light: light });
  const means = boxBlur(gpu, moments, [near, near, fine, fine], 1), coeffs = gpu.target(cols, rows, "rgba32f");
  gpu.draw(COEFFS, coeffs, { u_means: means, u_eps: [NEAR_EPS, FINE_EPS] });
  const spread = boxBlur(gpu, coeffs, [near, near, fine, fine], 1), smoothed = gpu.target(cols, rows, "rgba32f");
  gpu.draw(SMOOTHED, smoothed, { u_light: light, u_coeffs: spread });
  const blurred = blur3Surface(gpu, smoothed, [r1, r2, r1, r2]), lines = gpu.target(cols, rows, "rgba32f");
  gpu.draw(LINES, lines, { u_blurred: blurred, u_smoothed: smoothed, u_eps: eps });
  const px = gpu.read(lines) as Float32Array, n = cols * rows, out: Passes = { C: new Float32Array(n), Ch: new Float32Array(n), Cw: new Float32Array(n), LS: new Float32Array(n) };
  gpu.release(light, moments, means, coeffs, spread, smoothed, blurred, lines);
  for (let k = 0, o = 0; k < n; k++, o += 4) {
    out.C[k] = px[o];
    out.Ch[k] = px[o + 1];
    out.Cw[k] = px[o + 2];
    out.LS[k] = px[o + 3];
  }
  return out;
}

/** The line before Weight and Tone (C, 0..1 a cell), the crowding, the smoothed and the toned light, on the grid: the three passes cleaned, between checkpoints. */
async function inkEdges({ C, Ch, Cw, LS }: Passes, L: Float32Array, cols: number, rows: number, step: (progress: number) => Promise<void>): Promise<Edges> {
  const n = cols * rows, busy = clean(C, cols, rows, 0.2, Math.max(4, Math.round(rows * 0.018)), Math.round(rows * 0.08));
  await step(0.5);
  // hysteresis: the more sensitive pass, out of the crowds and kept where it runs into a firm line (it fills and joins the outlines)
  for (let k = 0; k < n; k++) if (busy[k] > 0.5) Ch[k] = 0;
  clean(Ch, cols, rows, 0.3, Math.max(6, Math.round(rows * 0.035)), null, C);
  for (let k = 0; k < n; k++) if (Ch[k] * 0.9 > C[k]) C[k] = Ch[k] * 0.9;
  await step(0.7);
  // the finer pass for the long quiet lines the smoothing loses (dark hair on a dark backdrop, a jaw in shade): only
  // pieces at least about 5% of the height long, and only where its own marks don't crowd
  const Mw = new Float32Array(n);
  for (let k = 0; k < n; k++) Mw[k] = Cw[k] > 0.3 ? 1 : 0;
  clean(Cw, cols, rows, 0.3, Math.max(8, Math.round(rows * 0.05)), null);
  for (let k = 0; k < n; k++) if (Cw[k] > 0.3) Mw[k] = 0; // what crowds is the short marks it dropped, not the long lines it kept
  const rw = Math.max(3, Math.round(rows * 0.025)), cw = blur(blur(Mw, cols, rows, rw), cols, rows, rw);
  for (let k = 0; k < n; k++) {
    const quiet = Math.min(1, Cw[k] * 2.2) * (1 - smooth(0.035, 0.09, cw[k])); // a kept quiet line is drawn as firmly as the rest
    if (quiet > C[k]) C[k] = quiet;
  }
  // where marks still crowd (foliage, a gravel road) they thin to a lighter hand: a mat of ink reads as dirt, not drawing
  const Dn = blur(C, cols, rows, Math.max(2, Math.round(rows * 0.012))), cells = new Float32Array(n * 4);
  for (let k = 0; k < n; k++) {
    cells[k * 4] = C[k] * (1 - 0.6 * smooth(0.25, 0.5, Dn[k]));
    cells[k * 4 + 1] = busy[k];
    cells[k * 4 + 2] = LS[k];
    cells[k * 4 + 3] = L[k];
  }
  return { cells };
}

/** Weight's blur radius in cells, and the wash's, on a grid `rows` tall. */
const inkRadii = (rows: number, look: InkLook) => ({ wr: Math.round(look.weight * 2 * (rows / 700)), rw: Math.max(2, Math.round(rows * 0.007)) });

/**
 * Ink, Blueprint, Neon and Night's line (0..1) and Night's lit parts (0 in the other kinds), on the grid, four floats a
 * cell: the edges with Weight and Tone, on the CPU (inkLinesOnGpu's twin, for a device that can't draw into floats).
 */
function inkLinesOnCpu({ cells }: Edges, cols: number, rows: number, look: InkLook): Float32Array {
  const n = cols * rows, [C, busy, LS, L] = [0, 1, 2, 3].map((c) => Float32Array.from({ length: n }, (_, k) => cells[k * 4 + c])), { wr, rw } = inkRadii(rows, look);
  let A: Float32Array = C;
  if (wr > 0) {
    A = blur(C, cols, rows, wr);
    for (let k = 0; k < n; k++) A[k] = Math.min(1, A[k] * (1.6 + wr));
  }
  if (look.wash > 0) { // the wash shades the forms: only where the light varies, so a flat dark backdrop stays paper
    const m = blur(LS, cols, rows, rw), L2 = new Float32Array(n);
    for (let k = 0; k < n; k++) L2[k] = LS[k] * LS[k];
    const m2 = blur(L2, cols, rows, rw);
    for (let k = 0; k < n; k++) {
      const sd = Math.sqrt(Math.max(0, m2[k] - m[k] * m[k]));
      A[k] = Math.max(A[k], Math.max(0, 1 - LS[k]) ** 1.5 * look.wash * 0.5 * smooth(0.04, 0.12, sd) * (1 - busy[k]));
    }
  }
  const out = new Float32Array(n * 4);
  for (let k = 0; k < n; k++) {
    out[k * 4] = A[k];
    out[k * 4 + 1] = look.night ? smooth(0.78, 0.95, L[k]) : 0;
  }
  return out;
}

// Weight and Tone on the GPU, as inkLinesOnCpu works them out: the line, the smoothed light and its square, blurred at
// Weight's and the wash's radii; then the line thickened, the wash shading the forms beside it, and Night's lit parts.
const INK_MOMENTS = `
uniform sampler2D u_edges; // the line, the crowding, the smoothed light, the toned light
void main() {
  vec4 e = texelFetch(u_edges, ivec2(gl_FragCoord.xy), 0);
  o_col = vec4(e.x, e.z, e.z * e.z, 0.0);
}`;

const INK_LINE = `
uniform sampler2D u_edges;
uniform sampler2D u_means; // INK_MOMENTS blurred
uniform float u_wr;
uniform float u_wash;
uniform bool u_night;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 e = texelFetch(u_edges, p, 0), m = texelFetch(u_means, p, 0);
  float a = u_wr > 0.0 ? min(1.0, m.x * (1.6 + u_wr)) : e.x;
  if (u_wash > 0.0) {
    float sd = sqrt(max(0.0, m.z - m.y * m.y));
    a = max(a, pow(max(0.0, 1.0 - e.z), 1.5) * u_wash * 0.5 * smooth01(0.04, 0.12, sd) * (1.0 - e.y));
  }
  o_col = vec4(a, u_night ? smooth01(0.78, 0.95, e.w) : 0.0, 0.0, 1.0);
}`;

/**
 * inkLinesOnCpu on the GPU: the line in red and Night's lit parts in green of a float surface on the grid, which the
 * caller releases. Any float device: the wash's spread starts at 0.04, far above what 16 bits lose (passesOnGpu's
 * smoothings work at 0.004); the 16-bit device test checks it.
 */
function inkLinesOnGpu(gpu: Gpu, { cells }: Edges, cols: number, rows: number, look: InkLook): Surface {
  const { wr, rw } = inkRadii(rows, look), edges = gpu.uploadKept(cols, rows, "rgba32f", cells), moments = gpu.target(cols, rows, gpu.float);
  gpu.draw(INK_MOMENTS, moments, { u_edges: edges });
  const means = boxBlur(gpu, moments, [wr, rw, rw, 0], 1), line = gpu.target(cols, rows, gpu.float);
  gpu.draw(INK_LINE, line, { u_edges: edges, u_means: means, u_wr: wr, u_wash: look.wash, u_night: look.night });
  gpu.release(edges, moments, means);
  return line;
}

/** The two whole radii of three boxes either side of a Gaussian of σ, and how far between them it lies (three boxes of radius r: variance r(r + 1)). */
function boxesFor(sigma: number) {
  const v = sigma * sigma, r0 = Math.floor((Math.sqrt(1 + 4 * v) - 1) / 2), v0 = r0 * (r0 + 1), v1 = (r0 + 1) * (r0 + 2);
  return { r0, mix: Math.min(1, Math.max(0, (v - v0) / (v1 - v0))) };
}

/** A Gaussian of any σ from three box passes: the two whole radii either side of it, blended by variance. */
function gaussian(g: Float32Array, cols: number, rows: number, sigma: number): Float32Array {
  const { r0, mix } = boxesFor(sigma), A = r0 > 0 ? blur3(g, cols, rows, r0) : g, B = blur3(g, cols, rows, r0 + 1), o = new Float32Array(g.length);
  for (let k = 0; k < o.length; k++) o[k] = A[k] + (B[k] - A[k]) * mix;
  return o;
}

/** An RGBA byte grid averaged down to w × h (each cell the mean of the cells it covers). */
function shrink(src: Uint8ClampedArray, cols: number, rows: number, w: number, h: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const ya = Math.floor((y * rows) / h), yb = Math.max(ya + 1, Math.floor(((y + 1) * rows) / h));
    for (let x = 0; x < w; x++) {
      const xa = Math.floor((x * cols) / w), xb = Math.max(xa + 1, Math.floor(((x + 1) * cols) / w));
      let r = 0, g = 0, b = 0;
      for (let j = ya; j < yb; j++)
        for (let i = xa; i < xb; i++) {
          const o = (j * cols + i) * 4;
          r += src[o];
          g += src[o + 1];
          b += src[o + 2];
        }
      const c = (yb - ya) * (xb - xa), o = (y * w + x) * 4;
      out[o] = r / c;
      out[o + 1] = g / c;
      out[o + 2] = b / c;
      out[o + 3] = 255;
    }
  }
  return out;
}

type SlopeLook = Tone & { detail: number; thresh: number; weight: number };
type OutlineLook = { wash: number; ink: Rgb; paper: Rgb };
/** Outline's drawing (RGBA bytes on its grid) and, on a dark paper, its bloom (RGBA floats 0..1 on a grid hw × hh) to add over it. */
type Outlined = { lay: Uint8ClampedArray; haze: Float32Array | null; hw: number; hh: number };

/**
 * The slope's smoothing σ (Weight sets the line's width, 0.002–0.0055 of the height as a Gaussian; low Detail smooths
 * small texture away), the Sobel's scale to a step's size (a blurred step of height h peaks at 8h/(σ√2π)), and the
 * line level (Lines lowers it).
 */
function slopeScales(rows: number, look: SlopeLook) {
  const fw = rows * (0.001 + 0.0045 * look.weight), sd = rows * (1 - look.detail) * 0.002, sig = Math.max(0.7, Math.sqrt((fw / 2.355) ** 2 + sd * sd));
  return { sig, nrm: (Math.max(1, sig) * 2.5066) / 8, t0: 0.012 + (1 - look.thresh) * 0.12 };
}

/** Outline's line strength a cell, from the light's slope: the slow part, kept apart so the colours and Tone draw without it. */
function slopeOf(grid: Uint8Array, cols: number, rows: number, look: SlopeLook): Float32Array {
  const n = cols * rows, L = toned(fieldOf(grid, cols, rows), look.contrast, look.light);
  // 1. Sobel on the light, smoothed first
  const { sig, nrm, t0 } = slopeScales(rows, look), G = gaussian(L, cols, rows, sig), V = new Float32Array(n), t1 = t0 + 0.2;
  for (let y = 0; y < rows; y++) {
    const u = (y > 0 ? y - 1 : 0) * cols, m = y * cols, dn = (y < rows - 1 ? y + 1 : y) * cols;
    for (let i = 0; i < cols; i++) {
      const l = i > 0 ? i - 1 : 0, r = i < cols - 1 ? i + 1 : i;
      const gx = G[u + r] + 2 * G[m + r] + G[dn + r] - G[u + l] - 2 * G[m + l] - G[dn + l], gy = G[dn + l] + 2 * G[dn + i] + G[dn + r] - G[u + l] - 2 * G[u + i] - G[u + r];
      const c = Math.sqrt(gx * gx + gy * gy) * nrm; // c is the step's size: over the line level it lights up, a bigger step brighter; under it, on lit surfaces only, a faint glow of their soft shading
      V[m + i] = smooth(t0, t1, c) * (0.3 + Math.min(1.3, c * 2)) + Math.min(c, t0) * 0.8 * smooth(0.35, 0.75, G[m + i]);
    }
  }
  return V;
}

function outlined(grid: Uint8Array, V: Float32Array, cols: number, rows: number, look: OutlineLook): Outlined {
  const n = cols * rows;
  // 2. The light: each channel of the tint exposed by the line (weak lines keep the hue, strong ones burn white)
  const ink = look.ink.map((v) => Math.max(0.04, v / 255)), pap = look.paper, dark = lum(pap) < 0.5, keep = look.wash > 0 ? look.wash ** 1.5 : 0, K = 3.4;
  const lay = new Uint8ClampedArray(n * 4), core = dark ? new Uint8ClampedArray(n * 4) : null;
  for (let k = 0; k < n; k++) {
    const v = V[k], o = k * 4, b = [0, 1, 2].map((c) => pap[c] + (grid[o + c] - pap[c]) * keep);
    for (let c = 0; c < 3; c++) {
      if (core) {
        const e = v > 0 ? 1 - Math.exp(-ink[c] * v * K) : 0;
        core[o + c] = e * 255;
        lay[o + c] = b[c] + (255 - b[c]) * e; // the light screened over the ground
      } else lay[o + c] = b[c] + (ink[c] * 255 - b[c]) * (1 - Math.exp(-v * 3));
    }
    lay[o + 3] = 255;
    if (core) core[o + 3] = 255;
  }
  if (!core) return { lay, haze: null, hw: 0, hh: 0 };
  // 3. The bloom: the light blurred at three widths (0.008, 0.024 and 0.055 of the height), added; a little dither so the haze has no bands
  const hh = Math.max(16, Math.min(rows, 360)), hw = Math.max(8, Math.round((hh * cols) / rows)), hd = shrink(core, cols, rows, hw, hh), hn = hw * hh;
  const im = Math.max(...ink), tint = ink.map((v) => 0.7 + 0.3 * (v / im) ** 0.5), bright = new Float32Array(hn), haze = new Float32Array(hn * 4); // the haze leans to the tint
  for (let i = 0; i < hn; i++) bright[i] = 0.25 + 0.75 * smooth(0.15, 0.6, (0.2126 * hd[i * 4] + 0.7152 * hd[i * 4 + 1] + 0.0722 * hd[i * 4 + 2]) / 255); // the strong lines bloom most
  for (let c = 0; c < 3; c++) {
    const P = new Float32Array(hn);
    for (let i = 0; i < hn; i++) P[i] = (hd[i * 4 + c] / 255) * bright[i];
    const B1 = gaussian(P, hw, hh, hh * 0.008), B2 = gaussian(P, hw, hh, hh * 0.024), B3 = gaussian(P, hw, hh, hh * 0.055);
    for (let i = 0; i < hn; i++) {
      const dn = (ghash(i % hw, (i / hw) | 0, c) - 0.5) * 1.5;
      haze[i * 4 + c] = Math.min(255, Math.max(0, Math.round((B1[i] * 0.8 + B2[i] * 2.1 + B3[i] * 1.1) * tint[c] * 255 + dn))) / 255;
    }
    for (let i = 0; i < hn; i++) haze[i * 4 + 3] = 1;
  }
  return { lay, haze, hw, hh };
}

// Outline on the GPU, as slopeOf and outlined work it out. The toned light twice over, for its blurs at the two whole
// radii either side of the Gaussian's (gaussian, above); then its Sobel slope through the line's curve.
const OUTLINE_LIGHT = `
uniform sampler2D u_light;
void main() {
  float l = texelFetch(u_light, ivec2(gl_FragCoord.xy), 0).r;
  o_col = vec4(l, l, 0.0, 1.0);
}`;

const OUTLINE_SLOPE = `
uniform sampler2D u_blurred; // the light at the two radii (r, g)
uniform float u_mix;         // how far between them the Gaussian lies
uniform float u_nrm;         // the slope a step of height 1 gives, as 1
uniform vec2 u_lines;        // the line's curve: from, to
float at(ivec2 p) {
  vec2 b = texelFetch(u_blurred, clamp(p, ivec2(0), ivec2(u_size) - 1), 0).rg;
  return b.x + (b.y - b.x) * u_mix;
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  float a = at(p + ivec2(-1, -1)), b = at(p + ivec2(0, -1)), c = at(p + ivec2(1, -1)), d = at(p + ivec2(-1, 0)), f = at(p + ivec2(1, 0));
  float g = at(p + ivec2(-1, 1)), h = at(p + ivec2(0, 1)), i = at(p + ivec2(1, 1));
  float gx = c + 2.0 * f + i - a - 2.0 * d - g, gy = g + 2.0 * h + i - a - 2.0 * b - c, s = sqrt(gx * gx + gy * gy) * u_nrm;
  o_col = vec4(smooth01(u_lines.x, u_lines.y, s) * (0.3 + min(1.3, s * 2.0)) + min(s, u_lines.x) * 0.8 * smooth01(0.35, 0.75, at(p)), 0.0, 0.0, 1.0);
}`;

// The drawing: the picture washed toward the paper, the tint exposed by the line (on a dark paper the light screened
// over it); with u_core, the light alone, for the bloom.
const OUTLINE_LAY = `
uniform sampler2D u_slope;
uniform sampler2D u_grid;
uniform vec3 u_ink;   // the tint, each channel at least 0.04
uniform vec3 u_paper;
uniform float u_keep;
uniform bool u_dark;
uniform bool u_core;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  float v = texelFetch(u_slope, p, 0).r;
  vec3 b = u_paper + (texelFetch(u_grid, p, 0).rgb - u_paper) * u_keep, e = v > 0.0 ? 1.0 - exp(-u_ink * v * 3.4) : vec3(0.0);
  o_col = vec4(u_dark ? (u_core ? e : b + (1.0 - b) * e) : b + (u_ink - b) * (1.0 - exp(-v * 3.0)), 1.0);
}`;

// The light averaged down to the bloom's grid, each cell the mean of the cells it covers (shrink), and weighted by its
// brightness: the strong lines bloom most.
const OUTLINE_SHRINK = `
uniform sampler2D u_core;
uniform ivec2 u_from; // the drawing's grid
void main() {
  ivec2 o = ivec2(gl_FragCoord.xy), to = ivec2(u_size);
  ivec2 a = o * u_from / to, b = max(a + 1, (o + 1) * u_from / to);
  vec3 s = vec3(0.0);
  for (int j = 0; j < 8; j++) {
    if (a.y + j >= b.y) break;
    for (int i = 0; i < 8; i++) {
      if (a.x + i >= b.x) break;
      s += texelFetch(u_core, ivec2(a.x + i, a.y + j), 0).rgb;
    }
  }
  vec3 hd = s / float((b.y - a.y) * (b.x - a.x));
  o_col = vec4(hd * (0.25 + 0.75 * smooth01(0.15, 0.6, dot(hd, LUMA))), 1.0);
}`;

// The bloom: the weighted light blurred at three widths (each the blend of two radii), added, leaning to the tint, with
// a little dither so the haze has no bands.
const OUTLINE_HAZE = `
uniform sampler2D u_a1;
uniform sampler2D u_b1;
uniform sampler2D u_a2;
uniform sampler2D u_b2;
uniform sampler2D u_a3;
uniform sampler2D u_b3;
uniform vec3 u_mix;
uniform vec3 u_tint;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 b1 = mix(texelFetch(u_a1, p, 0).rgb, texelFetch(u_b1, p, 0).rgb, u_mix.x);
  vec3 b2 = mix(texelFetch(u_a2, p, 0).rgb, texelFetch(u_b2, p, 0).rgb, u_mix.y);
  vec3 b3 = mix(texelFetch(u_a3, p, 0).rgb, texelFetch(u_b3, p, 0).rgb, u_mix.z);
  vec3 dn = (vec3(ghash(p.x, p.y, 0), ghash(p.x, p.y, 1), ghash(p.x, p.y, 2)) - 0.5) * 1.5;
  o_col = vec4(clamp(floor((b1 * 0.8 + b2 * 2.1 + b3 * 1.1) * u_tint * 255.0 + dn + 0.5), 0.0, 255.0) / 255.0, 1.0);
}`;

/**
 * Outline's drawing and, on a dark paper, its bloom, as slopeOf and outlined work them out, on the GPU: surfaces on
 * their grids, which the caller releases. A dozen small passes, so a drag of any of its settings only redraws. Any
 * float device: the line level starts at 0.012 of a step and the bloom is bytes, far above what 16 bits lose; the
 * 16-bit device test checks it.
 */
function outlineOnGpu(gpu: Gpu, input: Pick<EffectInput, "source">, grid: Uint8Array, cols: number, rows: number, slope: SlopeLook, look: OutlineLook): { lay: Surface; haze: Surface | null } {
  const L = keptFor(lightKept, grid, `${slope.contrast}|${slope.light}`, () => toned(fieldOf(grid, cols, rows), slope.contrast, slope.light));
  const { sig, nrm, t0 } = slopeScales(rows, slope), { r0, mix } = boxesFor(sig);
  const light = gpu.uploadKept(cols, rows, "r32f", L), twice = gpu.target(cols, rows, gpu.float);
  gpu.draw(OUTLINE_LIGHT, twice, { u_light: light });
  const blurred = blur3Surface(gpu, twice, [r0, r0 + 1, 0, 0]), V = gpu.target(cols, rows, gpu.floatOne);
  gpu.draw(OUTLINE_SLOPE, V, { u_blurred: blurred, u_mix: mix, u_nrm: nrm, u_lines: [t0, t0 + 0.2] });
  gpu.release(light, twice, blurred);
  const pic = gridSurface(gpu, input.source, cols, rows), dark = lum(look.paper) < 0.5, lay = gpu.target(cols, rows); // bytes, as outlined's
  const ink = look.ink.map((v) => Math.max(0.04, v / 255)), shared = { u_slope: V, u_grid: pic, u_ink: ink, u_paper: look.paper.map((v) => v / 255), u_keep: look.wash > 0 ? look.wash ** 1.5 : 0, u_dark: dark };
  gpu.draw(OUTLINE_LAY, lay, { ...shared, u_core: false });
  if (!dark) {
    gpu.release(V, pic);
    return { lay, haze: null };
  }
  const core = gpu.target(cols, rows);
  gpu.draw(OUTLINE_LAY, core, { ...shared, u_core: true });
  gpu.release(V, pic);
  const hh = Math.max(16, Math.min(rows, 360)), hw = Math.max(8, Math.round((hh * cols) / rows)), weighted = gpu.target(hw, hh, gpu.float);
  gpu.draw(OUTLINE_SHRINK, weighted, { u_core: core, u_from: [cols, rows] });
  gpu.release(core);
  const widths = [0.008, 0.024, 0.055].map((w) => boxesFor(hh * w)), blurs = widths.flatMap(({ r0 }) => [blur3Surface(gpu, weighted, r0), blur3Surface(gpu, weighted, r0 + 1)]);
  const im = Math.max(...ink), haze = gpu.target(hw, hh);
  gpu.draw(OUTLINE_HAZE, haze, {
    u_a1: blurs[0], u_b1: blurs[1], u_a2: blurs[2], u_b2: blurs[3], u_a3: blurs[4], u_b3: blurs[5],
    u_mix: widths.map((w) => w.mix), u_tint: ink.map((v) => 0.7 + 0.3 * (v / im) ** 0.5),
  });
  gpu.release(weighted, ...blurs);
  return { lay, haze };
}

const edgesKept: Kept<Edges> = new WeakMap();
const lightKept: Kept<Float32Array> = new WeakMap();
const inkKept: Kept<Float32Array> = new WeakMap();
const slopeKept: Kept<Float32Array> = new WeakMap();
const outlineKept: Kept<Outlined> = new WeakMap();

const gridOf = (full: { width: number; height: number }, cap: number) => {
  const rows = Math.min(full.height, cap);
  return { rows, cols: Math.max(4, Math.round((full.width * rows) / full.height)) };
};

// The grid read smoothly at this output pixel as the full render's pixels have it: the full render's pixel itself, or
// in a draft the full render's pixels it stands for, averaged.
const OVER_GLSL = `${FIELDS_GLSL}
uniform vec2 u_full;
vec2 fullAt(int i, int j, ivec2 n, vec2 k) { return (floor(gl_FragCoord.xy) + (vec2(i, j) + 0.5) / vec2(n)) * k; }
`;

// Ink, Blueprint, Neon and Night: the paper (Night's warmed where the picture is brightest) inked by the line; Blueprint's
// grid a full render's pixel wide every 24th of the height.
const INKED = `${OVER_GLSL}
uniform sampler2D u_line; // the line (r), Night's lit parts (g)
uniform bool u_night;
uniform float u_grid;
uniform vec3 u_ink;
uniform vec3 u_paper;
void main() {
  vec2 k = u_full / u_size, s = vec2(textureSize(u_line, 0)) / u_full;
  ivec2 n = ivec2(ceil(k - 0.001));
  vec3 acc = vec3(0.0);
  for (int j = 0; j < n.y; j++) for (int i = 0; i < n.x; i++) {
    vec2 P = fullAt(i, j, n, k), at = floor(P);
    vec2 line = clamp(fieldsAt(u_line, P * s).rg, 0.0, 1.0);
    float a = line.x;
    if (u_grid > 0.0 && (mod(at.x, u_grid) < 0.5 || mod(at.y, u_grid) < 0.5)) a = max(a, 0.18);
    vec3 paper = u_paper;
    if (u_night) paper = mix(paper, vec3(1.0, 196.0 / 255.0, 110.0 / 255.0), line.y);
    acc += mix(paper, u_ink, a);
  }
  o_col = vec4(acc / float(n.x * n.y), 1.0);
}`;

// Outline: its drawing read smoothly, and on a dark paper its bloom added over it, as his canvas drew it ("lighter").
const OUTLINED = `${OVER_GLSL}
uniform sampler2D u_lay;
uniform sampler2D u_haze;
uniform bool u_glow;
void main() {
  vec2 k = u_full / u_size, s = vec2(textureSize(u_lay, 0)) / u_full;
  ivec2 n = ivec2(ceil(k - 0.001));
  vec3 acc = vec3(0.0);
  for (int j = 0; j < n.y; j++) for (int i = 0; i < n.x; i++) acc += clamp(fieldsAt(u_lay, fullAt(i, j, n, k) * s).rgb, 0.0, 1.0);
  vec3 c = acc / float(n.x * n.y);
  if (u_glow) c = min(vec3(1.0), c + clamp(fieldsAt(u_haze, gl_FragCoord.xy * k * vec2(textureSize(u_haze, 0)) / u_full).rgb, 0.0, 1.0));
  o_col = vec4(c, 1.0);
}`;

const SCREEN = `
uniform sampler2D u_src;
uniform sampler2D u_halo;
uniform float u_amount;
void main() {
  vec3 c = texelFetch(u_src, ivec2(gl_FragCoord.xy), 0).rgb, g = clamp(texture(u_halo, gl_FragCoord.xy / u_size).rgb, 0.0, 1.0);
  o_col = vec4(mix(c, 1.0 - (1.0 - c) * (1.0 - g), u_amount), 1.0);
}`;

type Values = EffectInput["values"];
const edgeLook = (values: Values, tone: EffectInput["tone"]): EdgeLook => {
  const { contrast, light } = steadyTone(tone); // a redraw a hair apart in tone keeps the edges
  return { contrast, light, detail: num(values, "detail"), thresh: num(values, "thresh") };
};

/**
 * Line art's line for a layer in Ink, Blueprint, Neon or Night: a surface on the grid with the line in red and Night's
 * lit parts in green, which the caller releases. The edges are worked out between checkpoints (a fraction of a second
 * at the full size: a full render shows its progress and can be cancelled) and kept apart from Weight and Tone, which
 * take a few blurs on the GPU.
 */
export async function inkedLines(gpu: Gpu, input: Pick<EffectInput, "source" | "full" | "tone" | "values" | "checkpoint">): Promise<Surface> {
  const { cols, rows } = gridOf(input.full, 1000), grid = readGrid(gpu, input.source, cols, rows), edge = edgeLook(input.values, input.tone), edgeKey = JSON.stringify(edge);
  const edges = await keptLaidOut(edgesKept, grid, edgeKey, async () => {
    const step = input.checkpoint ?? (async () => {}), L = toned(fieldEAOf(grid, cols, rows), edge.contrast, edge.light);
    const passes = passesOnGpu(gpu, L, cols, rows, edge) ?? (await passesOnCpu(L, cols, rows, edge, step));
    await step(0.3);
    return inkEdges(passes, L, cols, rows, step);
  });
  const look: InkLook = { weight: num(input.values, "weight"), wash: num(input.values, "wash"), night: choice(input.values, "mode") === "night" };
  if (gpu.float !== "rgba8") return inkLinesOnGpu(gpu, edges, cols, rows, look);
  return gpu.uploadKept(cols, rows, "rgba32f", keptFor(inkKept, grid, edgeKey + JSON.stringify(look), () => inkLinesOnCpu(edges, cols, rows, look)));
}

/**
 * Line art's Outline for a layer: its drawing and, on a dark paper, its bloom, as surfaces on their grids, which the
 * caller releases. Drawn on the GPU on a device that draws into floats; on the CPU otherwise, the slope kept apart from
 * the colours and Tone, and both kept.
 */
export function outlineOf(gpu: Gpu, input: Pick<EffectInput, "source" | "full" | "tone" | "values" | "colours">): { lay: Surface; haze: Surface | null } {
  const { cols, rows } = gridOf(input.full, 1100), grid = readGrid(gpu, input.source, cols, rows), slope: SlopeLook = { ...edgeLook(input.values, input.tone), weight: num(input.values, "weight") }, slopeKey = JSON.stringify(slope);
  const look: OutlineLook = { wash: num(input.values, "wash"), ink: input.colours.ink, paper: input.colours.paper };
  if (gpu.float !== "rgba8") return outlineOnGpu(gpu, input, grid, cols, rows, slope, look);
  const V = keptFor(slopeKept, grid, slopeKey, () => slopeOf(grid, cols, rows, slope)), o = keptFor(outlineKept, grid, slopeKey + JSON.stringify(look), () => outlined(grid, V, cols, rows, look));
  return { lay: gpu.uploadKept(cols, rows, "rgba8", o.lay), haze: o.haze ? gpu.uploadKept(o.hw, o.hh, "rgba32f", o.haze) : null };
}

const lineart: Effect = {
  shaders: [INKED, OUTLINED, SCREEN, MOMENTS, COEFFS, SMOOTHED, LINES, INK_MOMENTS, INK_LINE, OUTLINE_LIGHT, OUTLINE_SLOPE, OUTLINE_LAY, OUTLINE_SHRINK, OUTLINE_HAZE],
  async render(gpu, input) {
    const { size, full, colours, values } = input, mode = choice(values, "mode"), fullSize = [full.width, full.height];
    if (mode === "outline") {
      const { lay, haze } = outlineOf(gpu, input), out = gpu.target(size.width, size.height);
      gpu.draw(OUTLINED, out, { u_full: fullSize, u_lay: lay, u_haze: haze ?? lay, u_glow: Boolean(haze) });
      gpu.release(lay, haze);
      return out;
    }
    const line = await inkedLines(gpu, input), out = gpu.target(size.width, size.height);
    gpu.draw(INKED, out, {
      u_full: fullSize, u_line: line, u_night: mode === "night", u_grid: mode === "blueprint" ? Math.round(full.height / 24) : 0,
      u_ink: colours.ink.map((v) => v / 255), u_paper: colours.paper.map((v) => v / 255),
    });
    gpu.release(line);
    if (mode !== "neon" && mode !== "night") return out;
    const halo = bloomHalo(gpu, out, 0), glowed = gpu.target(size.width, size.height);
    gpu.draw(SCREEN, glowed, { u_src: out, u_halo: halo, u_amount: mode === "neon" ? 0.7 : 0.4 });
    gpu.release(out, halo);
    return glowed;
  },
};

export default lineart;
