import { choice, type Effect, num, type Size } from "../engine/effect";
import { bilinear, blur, clamp01 } from "../engine/grid";
import { averagedMain } from "../engine/helpers/averaged";
import { fieldOf, readGrid } from "../engine/helpers/read";
import { type Subject, subjectOf } from "../engine/helpers/subject";
import { mulberry32 } from "../engine/random";

// Barrier grid: the picture as a barrier-grid toy. Underneath, a print in one ink cut into thin vertical stripes, the
// stripes taking turns among a few frames of the picture (moved, zoomed or turned a step a frame), so where the frames
// agree the shape prints solid and where they differ it breaks into a comb. Over part of it lies the barrier: bars with
// clear slits one frame wide on the same pitch, lined up on the middle frame, so through it the picture snaps back
// whole. Its edge is a wooden stile casting a shadow on the print, a bare acetate sheet (a clear margin, a cut edge
// catching the light, a faint sheen) or nothing. Ported from his drawBarrier as his Nov 29 fix left it: with Place at
// Auto the barrier lies over the subject from its own side, the seam beside it, and the subject is always the ink.
//
// The tone grid, the one-ink split and the rate the tone changes at are worked out on the CPU, once a picture, tone
// and size (a drag of the barrier's settings reuses them); the print and the barrier are worked out per pixel on the GPU.

/**
 * The grid the print reads: the picture's light at up to 720 rows, in the frame's shape, softened by `radius` cells
 * (one for every 333 rows); q is cells a full pixel. A draft's grid is no finer than its own pixels, nor coarser than
 * its blur can follow (a radius of a cell at least), with the blur scaled to match: the full render's look at the
 * draft's size, from about a third of the cells on a big picture. A full render keeps his grid.
 */
export function gridOf(full: Size, size: Size): { cols: number; rows: number; q: number; radius: number } {
  const top = Math.min(full.height, 720), blur = Math.max(1, Math.round(top * 0.003));
  const scale = Math.max(Math.min(1, size.height / top), 1 / blur);
  const rows = Math.max(1, Math.round(top * scale)), q = rows / full.height;
  return { cols: Math.max(2, Math.round(full.width * q)), rows, q, radius: Math.max(1, Math.round(blur * scale)) };
}

/**
 * The frames: per frame, where it reads the print's point (x, y) in the grid, as an affine map in two rows of four
 * floats, [a, b, tx, 0, d, e, ty, 0]: x' = a x + b y + tx, y' = d x + e y + ty. The middle frame (the one the slits show)
 * reads the picture unmoved; frame k is moved k − middle steps.
 */
export function framesOf(motion: string, N: number, step: number, W: number, H: number, q: number): Float32Array {
  const out = new Float32Array(N * 8), c = (N - 1) >> 1, cx = W / 2, cy = H / 2;
  for (let k = 0; k < N; k++) {
    const o = k - c;
    let a = 1, b = 0, d = 0, e = 1, tx = 0, ty = 0;
    if (motion === "shift") tx = -o * step * 0.07 * H;
    else if (motion === "rise") ty = o * step * 0.06 * H;
    else if (motion === "zoom") {
      const z = 1 / (1 + o * step * 0.12);
      a = e = z;
      tx = cx - cx * z;
      ty = cy - cy * z;
    } else {
      const t = (-o * step * 14 * Math.PI) / 180, ct = Math.cos(t), sn = Math.sin(t);
      a = ct;
      b = -sn;
      d = sn;
      e = ct;
      tx = cx - cx * ct + cy * sn;
      ty = cy - cx * sn - cy * ct;
    }
    out.set([a * q, b * q, tx * q, 0, d * q, e * q, ty * q, 0], k * 8);
  }
  return out;
}

/**
 * Where the barrier lies: from the left over `cover` of the frame, or, with a subject the estimate is sure of, over the
 * subject from its own side (left or right), its edge just beside it, never through it. On a busy picture it eases back
 * to Cover from the left.
 */
export function placeBarrier(subject: Subject | null, cover: number): { cover: number; right: boolean } {
  if (!subject || !(subject.conf > 0)) return { cover, right: false };
  const { cols, mask } = subject, across = new Float64Array(cols);
  let total = 0;
  for (let k = 0; k < mask.length; k++) {
    across[k % cols] += mask[k];
    total += mask[k];
  }
  // the share of the subject outside lo..hi across the frame
  const outside = (lo: number, hi: number) => {
    let m = 0;
    for (let i = 0; i < cols; i++) {
      const x = (i + 0.5) / cols;
      if (x < lo || x > hi) m += across[i];
    }
    return m / Math.max(1e-6, total);
  };
  let best = Infinity, placed = cover, right = false;
  for (let c = 0.4; c <= 0.781; c += 0.01) {
    for (const fromRight of [false, true]) {
      const e = (fromRight ? outside(1 - c + 0.03, 2) : outside(-1, c - 0.03)) * 10 + Math.abs(c - 0.55) + (fromRight ? 0.05 : 0);
      if (e < best) {
        best = e;
        placed = c;
        right = fromRight;
      }
    }
  }
  if (subject.conf < 0.3) return { cover: cover + (placed - cover) * subject.conf, right: false };
  return { cover: placed, right };
}

/** The tone splitting figure from ground in one ink: Otsu's cut of the grid's 64-bin histogram, kept between 0.32 and 0.68. */
export function inkSplit(L: ArrayLike<number>): number {
  const hist = new Float64Array(64), total = L.length;
  for (let i = 0; i < total; i++) hist[Math.min(63, (L[i] * 64) | 0)]++;
  let sum = 0;
  for (let i = 0; i < 64; i++) sum += i * hist[i];
  let best = -1, cut = 32, w0 = 0, s0 = 0;
  for (let i = 0; i < 63; i++) {
    w0 += hist[i];
    s0 += i * hist[i];
    const w1 = total - w0;
    if (!w0 || !w1) continue;
    const between = w0 * w1 * (s0 / w0 - (sum - s0) / w1) ** 2;
    if (between > best) {
      best = between;
      cut = i + 1;
    }
  }
  return Math.min(0.68, Math.max(0.32, cut / 64));
}

export type PrintGrid = {
  /** The tone every frame reads, 0..1 a cell: ink where it is under `split`. */
  readonly L: Float32Array;
  /** How fast the tone changes a full pixel, never under 0.002: each ink edge is cut a pixel soft at any size. */
  readonly rate: Float32Array;
  readonly split: number;
};

// per subject, its weights at the last two grid sizes (a draft's and the full render's)
const pushes = new WeakMap<Float32Array, Map<string, Float32Array>>();

/** The subject's weight per grid cell: its mask a little blurred, read between its cells. */
function subjectWeights(subject: Subject, cols: number, rows: number): Float32Array {
  const key = `${cols}x${rows}`;
  let sizes = pushes.get(subject.mask);
  if (!sizes) pushes.set(subject.mask, (sizes = new Map()));
  const hit = sizes.get(key);
  if (hit) return hit;
  const soft = blur(subject.mask, subject.cols, subject.rows, 1), weights = new Float32Array(cols * rows);
  for (let j = 0, k = 0; j < rows; j++)
    for (let i = 0; i < cols; i++, k++) weights[k] = bilinear(soft, subject.cols, subject.rows, ((i + 0.5) * subject.cols) / cols, ((j + 0.5) * subject.rows) / rows);
  sizes.set(key, weights);
  if (sizes.size > 2) sizes.delete(sizes.keys().next().value!);
  return weights;
}

type Tone = { readonly contrast: number; readonly light: number; readonly invert: boolean };

/**
 * The print's tone grid from the picture's light field: Contrast, Light and Invert, softened by `radius` cells so the
 * split gives clean shapes; with a subject the estimate is sure of, the subject made the ink (a light one on a darker
 * ground turned round) and pushed away from the ground's tone. `q` is cells a full pixel.
 */
export function printGrid(field: ArrayLike<number>, cols: number, rows: number, tone: Tone, subject: Subject | null, q: number, radius: number): PrintGrid {
  const n = cols * rows, toned = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const v = clamp01((field[i] - 0.5) * tone.contrast + 0.5 + tone.light);
    toned[i] = tone.invert ? 1 - v : v;
  }
  const L = blur(toned, cols, rows, radius);
  if (subject && subject.conf > 0) {
    const weights = subjectWeights(subject, cols, rows);
    let a0 = 0, a1 = 0, w0 = 0, w1 = 0;
    for (let k = 0; k < n; k++) {
      const m = weights[k];
      a1 += L[k] * m;
      w1 += m;
      a0 += L[k] * (1 - m);
      w0 += 1 - m;
    }
    const flip = a1 / Math.max(1e-6, w1) > a0 / Math.max(1e-6, w0) && subject.conf > 0.5, push = 0.42 * subject.conf;
    for (let k = 0; k < n; k++) L[k] = clamp01((flip ? 1 - L[k] : L[k]) - push * (weights[k] - 0.5));
  }
  const rate = new Float32Array(n);
  for (let y = 0; y < rows; y++) {
    const row = y * cols, up = Math.max(0, y - 1) * cols, down = Math.min(rows - 1, y + 1) * cols;
    for (let x = 0; x < cols; x++) {
      const gx = L[row + Math.min(cols - 1, x + 1)] - L[row + Math.max(0, x - 1)], gy = L[down + x] - L[up + x];
      rate[row + x] = 0.5 * Math.sqrt(gx * gx + gy * gy) * q + 0.002;
    }
  }
  return { L, rate, split: inkSplit(L) - tone.light };
}

// The last two print grids (a draft's and the full render's), for a drag of the barrier's settings (Slits, Frames,
// Motion, Step, Cover, Tilt, Edge).
const kept: { field: ArrayLike<number>; subject: Subject | null; key: string; grid: PrintGrid }[] = [];
function printGridKept(field: ArrayLike<number>, cols: number, rows: number, tone: Tone, subject: Subject | null, q: number, radius: number): PrintGrid {
  const key = `${cols}x${rows}|${tone.contrast}|${tone.light}|${tone.invert}|${q}|${radius}`;
  const hit = kept.find((k) => k.field === field && k.subject === subject && k.key === key);
  if (hit) return hit.grid;
  const grid = printGrid(field, cols, rows, tone, subject, q, radius);
  kept.unshift({ field, subject, key, grid });
  kept.length = Math.min(kept.length, 2);
  return grid;
}

const EDGES: Readonly<Record<string, number>> = { none: 0, wood: 1, sheet: 2 };

const BARRIER = `
uniform vec2 u_full; // the layout's size, in the pixels at counts
uniform sampler2D u_tone; // the print's tone grid
uniform sampler2D u_rate; // how fast it changes a full pixel
uniform sampler2D u_frames; // each frame's map from the print into the grid, two texels a frame
uniform int u_n; // frames
uniform vec2 u_print; // a frame's stripe width, the split
uniform vec3 u_paper, u_ink, u_bar, u_wood; // 0..255
uniform vec4 u_sheet; // Tilt's cosine and sine, the barrier's edge across its own frame, 1 from the right
uniform int u_edge; // 0 none, 1 a wooden stile, 2 an acetate sheet
uniform vec4 u_slits; // the pitch, a slit's width, the first slit's start, the light through a slit
uniform vec4 u_band; // the edge band's width, the shadow's reach and strength, the cut edge's hairline
uniform float u_grain; // where the stile's grain starts in the noise
uniform sampler2D u_noise;
const float PI = 3.14159265;
// a frame's ink, 0..1, at a point of the print: a narrow smooth split of its tone, a pixel soft
float inkAt(int k, vec2 p) {
  vec4 a = texelFetch(u_frames, ivec2(2 * k, 0), 0), b = texelFetch(u_frames, ivec2(2 * k + 1, 0), 0);
  vec2 g = vec2(a.x * p.x + a.y * p.y + a.z, b.x * p.x + b.y * p.y + b.z);
  return clamp(0.5 + (u_print.y - bilin(u_tone, g).r) / bilin(u_rate, g).r, 0.0, 1.0);
}
// the acetate's one broad soft reflection
float sheen(float u, float v) {
  if (u_edge != 2) return 0.0;
  float t = (u - (0.5 * u_full.x - (v - 0.5 * u_full.y) * 0.55)) / u_full.y + 0.2;
  return 0.07 * exp(-t * t / 0.03);
}
vec3 barrier(vec2 at) {
  vec2 p = at + 0.5;
  float H = u_full.y;
  // the print: the stripes are vertical, each pixel shared between the stripe its left edge falls in and the next
  float sw = u_print.x, i = floor(at.x / sw), share = sw >= 1.0 ? min(1.0, (i + 1.0) * sw - at.x) : 1.0;
  int kA = int(mod(i, float(u_n))), kB = int(mod(i + 1.0, float(u_n)));
  float v = share >= 1.0 ? inkAt(kA, p) : share * inkAt(kA, p) + (1.0 - share) * inkAt(kB, p);
  vec3 c = u_paper + (u_ink - u_paper) * v;
  // the barrier sheet, in its own turned frame
  vec2 d = p - 0.5 * u_full;
  float ub = 0.5 * u_full.x + d.x * u_sheet.x + d.y * u_sheet.y, vb = 0.5 * u_full.y - d.x * u_sheet.y + d.y * u_sheet.x;
  float de = u_sheet.w > 0.5 ? ub - (u_full.x - u_sheet.z) : u_sheet.z - ub; // over 0: under the sheet
  if (de <= -0.5) {
    if (u_edge != 0) c *= 1.0 - u_band.z * exp(de / u_band.y); // the sheet's shadow along its edge
    return c / 255.0;
  }
  vec3 c2;
  if (de < u_band.x) { // the edge band
    if (u_edge == 1) { // a pine stile: grain along it, a lit chamfer on the outer edge, its inner edge in shadow
      float w = de / u_band.x, n1 = vnoise(u_noise, vec2(w * 7.0 + u_grain, vb / H * 1.6 + u_grain));
      float ring = abs(fract(n1 * 9.0 + w * 3.0) - 0.5) * 2.0, fine = vnoise(u_noise, vec2(w * 60.0 + u_grain * 3.0, vb / H * 0.8));
      float l = 0.92 + 0.1 * fine - 0.12 * pow(1.0 - ring, 6.0);
      if (w < 0.12) l *= 1.08;
      if (w < 0.03) l *= 0.8;
      if (w > 0.88) l *= 0.78 + 0.22 * (1.0 - (w - 0.88) / 0.12);
      c2 = u_wood * l;
    } else { // the acetate's clear margin: the print a touch dimmed, a bright cut edge, then a dark line
      float l = 0.9, add = 8.0;
      if (de < u_band.w) {
        l = 0.98;
        add = 40.0;
      } else if (de < 2.2 * u_band.w) l = 0.72;
      c2 = min(vec3(255.0), c * l * vec3(0.98, 1.0, 1.01) + add + vec3(0.0, 0.0, 2.0));
      c2 += (255.0 - c2) * sheen(ub, vb);
    }
  } else { // bars and slits, a pixel soft
    float pitch = u_slits.x, ws = u_slits.y, pb = mod(ub - u_slits.z, pitch);
    float open = min(1.0, clamp(min(pb + 0.5, ws + 0.5 - pb), 0.0, 1.0) + clamp(min(pb - pitch + 0.5, ws + 0.5 - pb + pitch), 0.0, 1.0));
    float light = u_slits.w; // framed slats have depth: the light through a slit falls off towards the slat walls
    if (u_edge == 1 && open > 0.0) light *= 0.72 + 0.28 * sin(PI * clamp((pb > ws + 1.0 ? pb - pitch : pb) / ws, 0.0, 1.0));
    c2 = u_bar + (c * light - u_bar) * open;
    c2 += (255.0 - c2) * sheen(ub, vb);
  }
  return (c + (c2 - c) * min(1.0, de + 0.5)) / 255.0;
}
${averagedMain("barrier")}`;

const barrier: Effect = {
  shaders: [BARRIER],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values, colours, size, tone, seed } = input;
    const N = Math.max(2, Math.round(num(values, "frames"))), pitch = H / Math.max(4, num(values, "lines")), sw = pitch / N, middle = (N - 1) >> 1;
    const { cols, rows, q, radius } = gridOf(input.full, size), field = fieldOf(readGrid(gpu, input.source, cols, rows), cols, rows);
    const subject = choice(values, "aim") !== "point" ? subjectOf(gpu, input.source, input.full) : null;
    const grid = printGridKept(field, cols, rows, tone, subject, q, radius), place = placeBarrier(subject, num(values, "cover"));
    const edge = place.cover >= 1 ? "none" : choice(values, "edge"), tilt = (num(values, "tilt") * Math.PI) / 180, ws = sw * 0.92;
    const toneGrid = gpu.upload(cols, rows, "r32f", grid.L), rate = gpu.upload(cols, rows, "r32f", grid.rate);
    const frames = gpu.upload(N * 2, 1, "rgba32f", framesOf(choice(values, "motion"), N, num(values, "step"), W, H, q));
    const out = gpu.target(size.width, size.height);
    gpu.draw(BARRIER, out, {
      u_full: [W, H],
      u_tone: toneGrid,
      u_rate: rate,
      u_frames: frames,
      u_n: N,
      u_print: [sw, grid.split],
      u_paper: colours.paper,
      u_ink: colours.ink,
      u_bar: colours.ink2,
      u_wood: colours.ink3,
      u_sheet: [Math.cos(tilt), Math.sin(tilt), place.cover * W, place.right ? 1 : 0],
      u_edge: EDGES[edge] ?? 0,
      u_slits: [pitch, ws, middle * sw + (sw - ws) / 2, 0.86],
      u_band: [edge === "wood" ? 0.05 * H : edge === "sheet" ? 0.032 * H : 0, edge === "wood" ? 0.022 * H : 0.009 * H, edge === "wood" ? 0.42 : edge === "sheet" ? 0.22 : 0.1, Math.max(1, H / 900)],
      u_grain: mulberry32(seed * 131 + 7)() * 100,
      u_noise: gpu.noise,
    });
    for (const s of [toneGrid, rate, frames]) gpu.release(s);
    return out;
  },
};

export default barrier;
