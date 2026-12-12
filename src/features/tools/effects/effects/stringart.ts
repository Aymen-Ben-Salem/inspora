import { lum, type Rgb } from "../engine/colour";
import { choice, type Effect, type EffectInput, num } from "../engine/effect";
import type { Gpu } from "../engine/gpu/gpu";
import { boxBlur, windowOf } from "../engine/gpu/passes";
import { bilinear, blur, clamp01, steadyTone } from "../engine/grid";
import { edgeRing, ringSides, coons } from "../engine/helpers/ground";
import { type Kept, keptFor } from "../engine/helpers/kept";
import { readGrid } from "../engine/helpers/read";
import { Strokes } from "../engine/helpers/strokes";
import { ghash } from "../engine/random";

// String art: one thread wound from nail to nail round a board of nails, thousands of straight chords that build the
// picture only where they cross. Ported from his final `stringart` (the Nov 29 fix, effects.js at dd71277).
//
// The greedy picker (Vrellis): from the nail the thread is on, try every nail it may go to, take the chord with the most
// darkness still owed along it (the mean over its cells), pay a fixed amount off along it, go on from that nail.
// Neighbouring nails (a sixteenth of the ring), the last 24 nails and chords already strung are skipped. The darkness
// owed is optical density on a 320-cell grid of the board, walked chord by chord (a DDA, no tables).
//
// The board reads the part of the picture that matters: on a plain ground (a product shot, a horse in fog) the subject
// is found against the ground modelled from the frame's edge ring, the square the board reads is fitted round it, the
// ground becomes bare board and the subject keeps its own tone, its outline drawn in. A busy picture keeps the centred
// square, stretched between its 2nd and 98th percentiles with a gentle wide local contrast.
//
// The picker is the slow part (a few hundred milliseconds to seconds on the CPU, by Nails × Lines): it runs once a
// layout, between checkpoints, so a full render shows its progress and can be cancelled; Thickness, Crisp and the
// colours only draw again. The chords are drawn at their true width (under a pixel, fainter), one stroke a chord so
// crossings darken, then a fine unsharp mask gives the sub-pixel lines a crisp core, then the rim lap and the nails.
// The SVG export (ticket 15) reads `stringArt`: the nails and the order the thread visits them, one polyline.

const GRID = 320; // cells across the board
const READ = 160; // cells the picture is read at across the board's square
const SUBJECT_COLS = 192;

/** The thread's layout: the nails in board cells (0..GRID), clockwise from the top, and the nails it visits in turn. */
export type Thread = { readonly px: Float32Array; readonly py: Float32Array; readonly seq: Uint16Array };

/** Nail positions in grid units (0..R), clockwise from the top, each up to a quarter step off as hammered by hand (even nails make moiré fans); `side` the square's side, or −1. */
function nails(P: number, square: boolean, R: number, seed: number) {
  const px = new Float32Array(P), py = new Float32Array(P), side = new Int8Array(P), c = R / 2, r = R / 2 - 0.5;
  for (let i = 0; i < P; i++) {
    const u = ((i + (ghash(i, P, 7 + seed) - 0.5) * 0.5) / P + 1) % 1;
    if (square) { // round the perimeter from the top-left corner
      const t = u * 4, k = Math.min(3, Math.floor(t)), a = -r + 2 * r * (t - k);
      const [x, y] = k === 0 ? [a, -r] : k === 1 ? [r, a] : k === 2 ? [-a, r] : [-r, -a];
      px[i] = c + x;
      py[i] = c + y;
      side[i] = k;
    } else {
      const a = 2 * Math.PI * u - Math.PI / 2;
      px[i] = c + r * Math.cos(a);
      py[i] = c + r * Math.sin(a);
      side[i] = -1;
    }
  }
  return { px, py, side };
}

const lightOf = (grid: Uint8Array, n: number) => {
  const L = new Float32Array(n);
  for (let i = 0; i < n; i++) L[i] = (0.2126 * grid[i * 4] + 0.7152 * grid[i * 4 + 1] + 0.0722 * grid[i * 4 + 2]) / 255;
  return L;
};

/** The subject against its ground, on the frame at 192 cells across: how plain the ground is (kp), plain and light or truly black (k), the subject mask and its box (fractions of the frame), or no box. */
function subjectOf(grid: Uint8Array, cols: number, rows: number) {
  const n = cols * rows, L = lightOf(grid, n), { ring, r } = edgeRing(cols, rows), B = blur(L, cols, rows, r);
  let busy = 0, mean = 0, count = 0;
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      if (x >= ring && x < cols - ring && y >= ring && y < rows - ring) continue;
      const i = y * cols + x;
      busy += Math.abs(L[i] - B[i]);
      mean += B[i];
      count++;
    }
  busy /= count;
  mean /= count;
  // kp: the edge ring is plain (a studio ground, fog, a flat sky); k: plain and either light or truly black (a dark but
  // not black ground, as a portrait's backdrop, keeps the picture as it is: dark hair would fall into it)
  const kp = clamp01((0.03 - busy) / 0.015), k = Math.max(clamp01((mean - 0.25) / 0.15), clamp01((0.12 - mean) / 0.05)) * kp;
  const s = ringSides(B, cols, rows, ring), D = new Float32Array(n);
  for (let y = 0; y < rows; y++) {
    const v = y / (rows - 1);
    for (let x = 0; x < cols; x++) D[y * cols + x] = Math.abs(B[y * cols + x] - coons(s, x, y, x / (cols - 1), v));
  }
  const t97 = Math.max(0.1, D.slice().sort()[Math.floor(n * 0.97)]), M = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = clamp01((D[i] / t97 - 0.18) / 0.3);
    M[i] = t * t * (3 - 2 * t);
  }
  // holes in the mask (a highlight on chrome as light as the ground) are subject too: whatever ground the border can't reach
  const out = new Uint8Array(n), stack: number[] = [];
  for (let x = 0; x < cols; x++) stack.push(x, (rows - 1) * cols + x);
  for (let y = 0; y < rows; y++) stack.push(y * cols, y * cols + cols - 1);
  while (stack.length) {
    const i = stack.pop()!;
    if (out[i] || M[i] >= 0.5) continue;
    out[i] = 1;
    const x = i % cols, y = (i / cols) | 0;
    if (x > 0) stack.push(i - 1);
    if (x < cols - 1) stack.push(i + 1);
    if (y > 0) stack.push(i - cols);
    if (y < rows - 1) stack.push(i + cols);
  }
  for (let i = 0; i < n; i++) if (!out[i] && M[i] < 0.5) M[i] = 1;
  // the subject's box: percentiles of the mask's mass along x and y
  const hx = new Float32Array(cols), hy = new Float32Array(rows);
  let total = 0;
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      const v = M[y * cols + x] > 0.5 ? 1 : 0;
      hx[x] += v;
      hy[y] += v;
      total += v;
    }
  const pct = (h: Float32Array, q: number) => {
    let c = 0;
    for (let i = 0; i < h.length; i++) if ((c += h[i]) >= total * q) return i;
    return h.length - 1;
  };
  const box = total > n * 0.01 ? [pct(hx, 0.03) / cols, pct(hy, 0.03) / rows, (pct(hx, 0.97) + 1) / cols, (pct(hy, 0.97) + 1) / rows] : null;
  return { k: box ? k : 0, kp: box ? kp : 0, M, box };
}

type Look = { pins: number; lines: number; square: boolean; contrast: number; light: number; invert: boolean; darkBoard: boolean; seed: number; W: number; H: number };

/** The square of the frame (full render px) the board reads: centred, or fitted round a subject on a plain ground in steps of 2% of the frame. */
function squareOf(subject: ReturnType<typeof subjectOf>, W: number, H: number): [number, number, number] {
  const m = Math.min(W, H);
  if (!(subject.kp > 0.3) || !subject.box) return [(W - m) / 2, (H - m) / 2, m];
  const [x0, y0, x1, y1] = subject.box, q = m * 0.02, size = Math.round(Math.min(m, Math.max(m * 0.4, Math.max((x1 - x0) * W, (y1 - y0) * H) * 1.3)) / q) * q;
  const fx = Math.min(W - size, Math.max(0, Math.round((((x0 + x1) / 2) * W - size / 2) / q) * q)), fy = Math.min(H - size, Math.max(0, Math.round((((y0 + y1) / 2) * H - size / 2) / q) * q));
  return [fx, fy, size];
}

/** The board's target lightness on READ × READ cells, from the square's grid. */
function targetLight(grid: Uint8Array, subject: ReturnType<typeof subjectOf>, sq: [number, number, number], look: Look): Float32Array {
  const G = READ, n = G * G, L = lightOf(grid, n), Mk = new Float32Array(n), [fx, fy, size] = sq, { W, H } = look, cols = SUBJECT_COLS, rows = subject.M.length / cols;
  for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) Mk[y * G + x] = bilinear(subject.M, cols, rows, ((fx + ((x + 0.5) * size) / G) / W) * cols, ((fy + ((y + 0.5) * size) / G) / H) * rows);
  const Ls = blur(L, G, G, 1);
  const percentiles = (w: Float32Array | null, lo: number, hi: number): [number, number] => { // weighted percentiles of Ls
    const h = new Float64Array(256);
    let t = 0;
    for (let i = 0; i < n; i++) {
      const v = w ? w[i] : 1;
      h[Math.min(255, (Ls[i] * 255) | 0)] += v;
      t += v;
    }
    let a = 0, b = 255, c = 0;
    for (; a < 255 && (c += h[a]) < t * lo; ) a++;
    c = 0;
    for (; b > 0 && (c += h[b]) < t * (1 - hi); ) b--;
    return [a / 255, Math.max(a / 255 + 0.12, b / 255)];
  };
  const [a0, b0] = percentiles(null, 0.02, 0.98), wide = Math.round(G * 0.08), Bw = blur(blur(Ls, G, G, wide), G, G, wide), [a1, b1] = percentiles(Mk, 0.03, 0.97), out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const busy = clamp01((Ls[i] - a0) / (b0 - a0) + (0.35 * (Ls[i] - Bw[i])) / (b0 - a0)); // a busy picture: stretched, a gentle wide local contrast
    const x = i % G, y = (i / G) | 0, gx = Mk[y * G + Math.min(G - 1, x + 1)] - Mk[y * G + Math.max(0, x - 1)], gy = Mk[Math.min(G - 1, y + 1) * G + x] - Mk[Math.max(0, y - 1) * G + x];
    const own = 0.1 + 0.6 * clamp01((Ls[i] - a1) / (b1 - a1)), plain = (own + (1 - own) * (1 - Mk[i])) * (1 - 0.65 * clamp01(Math.hypot(gx, gy) * 3)); // the outline drawn in, so a rim highlight keeps its shape
    out[i] = clamp01((busy + (plain - busy) * subject.k - 0.5) * look.contrast + 0.5 + look.light);
  }
  return out;
}

/** The darkness each board cell is owed, as optical density: bare board owes nothing and pushes back a little, so chords keep to the picture; on a dark board a light thread builds the lights. */
function owed(L0: Float32Array, look: Look): Float32Array {
  const G = READ, R = GRID, dark = look.darkBoard, T = new Float32Array(R * R), c = R / 2, r2 = (R / 2 - 0.5) ** 2, flip = look.invert !== dark;
  for (let y = 0; y < R; y++)
    for (let x = 0; x < R; x++) {
      if (!look.square && (x + 0.5 - c) ** 2 + (y + 0.5 - c) ** 2 > r2) continue;
      const Lk = bilinear(L0, G, G, ((x + 0.5) * G) / R, ((y + 0.5) * G) / R), l = flip ? 1 - Lk : Lk, fl = clamp01((1 - l) * 8);
      T[y * R + x] = -Math.log(1 - (dark ? 0.03 * fl + 0.8 * (1 - l) ** 2 : 0.08 * fl + 0.9 * (1 - l) ** 1.8)) - 0.05 * clamp01((l - 0.875) * 8);
    }
  return T;
}

const CHORDS_A_STEP = 200;

async function pick(E: Float32Array, look: Look, checkpoint: (progress: number) => Promise<void>): Promise<Thread> {
  const P = look.pins, N = look.lines, R = GRID, { px, py, side } = nails(P, look.square, R, look.seed);
  let total = 0;
  for (let i = 0; i < E.length; i++) total += E[i];
  const pay = Math.max((R / 2500) * 0.6 * 0.92, total / (N * R * (look.square ? 0.95 : 0.78))) || 0.01;
  const gap = Math.max(2, Math.round(P / 16)), used = new Uint8Array(P * P), recent = new Int32Array(24).fill(-1), seq = new Uint16Array(N + 1);
  let cur = 0, n = 0;
  for (; n < N; n++) {
    if (n % CHORDS_A_STEP === 0) await checkpoint(n / N);
    let best = -1, bs = -1e9;
    const ax = px[cur], ay = py[cur];
    for (let j = 0; j < P; j++) {
      let d = j - cur;
      if (d < 0) d = -d;
      if (d > P - d) d = P - d;
      if (d < gap || used[cur * P + j] || (side[cur] >= 0 && side[cur] === side[j])) continue;
      let skip = false;
      for (let q = 0; q < 24; q++)
        if (recent[q] === j) {
          skip = true;
          break;
        }
      if (skip) continue;
      const dx = px[j] - ax, dy = py[j] - ay, k1 = Math.ceil(Math.max(dx < 0 ? -dx : dx, dy < 0 ? -dy : dy)), sx = dx / k1, sy = dy / k1;
      let fx = ax, fy = ay, sum = 0;
      for (let k = 0; k <= k1; k++) {
        sum += E[(fy | 0) * R + (fx | 0)];
        fx += sx;
        fy += sy;
      }
      const sc = sum / (k1 + 1);
      if (sc > bs) {
        bs = sc;
        best = j;
      }
    }
    if (best < 0 || bs < pay * 0.25) break;
    const dx = px[best] - ax, dy = py[best] - ay, k1 = Math.ceil(Math.max(Math.abs(dx), Math.abs(dy))), sx = dx / k1, sy = dy / k1, floor = -3 * pay, step = pay * Math.hypot(sx, sy);
    let fx = ax, fy = ay;
    for (let k = 0; k <= k1; k++) {
      const q = (fy | 0) * R + (fx | 0), v = E[q] - step;
      E[q] = v > floor ? v : floor;
      fx += sx;
      fy += sy;
    }
    used[cur * P + best] = used[best * P + cur] = 1;
    recent[n % 24] = cur;
    cur = best;
    seq[n + 1] = best;
  }
  return { px, py, seq: seq.slice(0, n + 1) };
}

const kept: Kept<Thread> = new WeakMap();

/** The thread for a layer, over the full render's frame (also what its SVG draws). Laid out once and kept. */
export async function stringArt(gpu: Gpu, input: Pick<EffectInput, "source" | "full" | "tone" | "colours" | "values" | "seed" | "checkpoint">): Promise<Thread> {
  const { width: W, height: H } = input.full, { values } = input, tone = steadyTone(input.tone);
  const look: Look = {
    pins: Math.round(num(values, "pins")), lines: Math.round(num(values, "lines")), square: choice(values, "shape") === "square", contrast: tone.contrast, light: tone.light,
    invert: tone.invert, darkBoard: lum(input.colours.paper) < 0.4, seed: input.seed, W, H,
  };
  const rows = Math.max(8, Math.round((SUBJECT_COLS * H) / W)), whole = readGrid(gpu, input.source, SUBJECT_COLS, rows), key = JSON.stringify(look), had = kept.get(whole)?.get(key);
  if (had) return keptFor(kept, whole, key, () => had);
  const subject = subjectOf(whole, SUBJECT_COLS, rows), sq = squareOf(subject, W, H);
  const grid = readGrid(gpu, windowOf(input.source, { x: sq[0] / W, y: sq[1] / H, w: sq[2] / W, h: sq[2] / H }), READ, READ);
  const thread = await pick(owed(targetLight(grid, subject, sq, look), look), look, input.checkpoint ?? (async () => {}));
  return keptFor(kept, whole, key, () => thread);
}

const PAPER = `
uniform vec3 u_paper;
void main() { o_col = vec4(u_paper, 1.0); }`;

// A fine unsharp mask on the light: the sub-pixel chords get the crisp core a photo of thread has.
const CRISP = `
uniform sampler2D u_src;
uniform sampler2D u_blur;
uniform float u_amount;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 c = texelFetch(u_src, p, 0).rgb, b = texelFetch(u_blur, p, 0).rgb;
  o_col = vec4(clamp(c + (dot(c, vec3(1.0 / 3.0)) - dot(b, vec3(1.0 / 3.0))) * u_amount, 0.0, 1.0), 1.0);
}`;

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

const stringart: Effect = {
  shaders: [PAPER, CRISP],
  async render(gpu, input) {
    const { px, py, seq } = await stringArt(gpu, input), { size, full, colours, values } = input, ink = colours.ink, paper = colours.paper, dark = lum(paper) < 0.4;
    const m = Math.min(full.width, full.height), Dd = m * 0.88, k = Dd / GRID, ox = (full.width - Dd) / 2, oy = (full.height - Dd) / 2, cx = full.width / 2, cy = full.height / 2;
    const X = (i: number) => ox + px[i] * k, Y = (i: number) => oy + py[i] * k, P = px.length, head = Math.max(0.9, Dd * 0.0028), weight = num(values, "weight"), crisp = num(values, "crisp");
    const pen = new Strokes(size, full);
    // the nails' shadows, falling down and away from the middle
    const shadow: Rgb = dark ? [0, 0, 0] : mix(ink, paper, 0.35), shadowAlpha = dark ? 0.4 : 0.09;
    for (let i = 0; i < P; i++) {
      let ux = X(i) - cx, uy = Y(i) - cy;
      const l = Math.hypot(ux, uy) || 1;
      ux = (ux / l) * 0.6;
      uy = (uy / l) * 0.6 + 0.8;
      const L = (Dd * 0.014) / Math.hypot(ux, uy);
      pen.segment(X(i) + ux * head * 0.8, Y(i) + uy * head * 0.8, X(i) + ux * L, Y(i) + uy * L, head * 0.7, shadowAlpha, shadow);
    }
    const w = (Dd / 2500) * weight; // a chord under a pixel wide is drawn a pixel wide, fainter
    for (let b = 1; b < seq.length; b++) pen.segment(X(seq[b - 1]), Y(seq[b - 1]), X(seq[b]), Y(seq[b]), w, 0.92, ink);
    let out = gpu.target(size.width, size.height);
    gpu.draw(PAPER, out, { u_paper: paper.map((v) => v / 255) });
    gpu.marks(out, "strokes", pen.marks);
    if (crisp > 0) {
      const blurred = boxBlur(gpu, out, Math.max(1, Math.round((Dd * size.height) / full.height / 760)), 1), next = gpu.target(size.width, size.height);
      gpu.draw(CRISP, next, { u_src: out, u_blur: blurred, u_amount: 1.6 * crisp });
      gpu.release(out, blurred);
      out = next;
    }
    // the outline lap round the rim, then the nails: rim, grey head, lit top
    const rim = new Strokes(size, full), lap = Math.max(1, w * 2.5);
    for (let i = 0; i < P; i++) rim.segment(X(i), Y(i), X((i + 1) % P), Y((i + 1) % P), lap, 0.85, ink);
    const HX = (i: number) => X(i) + ((X(i) - cx) / (Dd / 2)) * head * 0.6, HY = (i: number) => Y(i) + ((Y(i) - cy) / (Dd / 2)) * head * 0.6;
    const edge = mix(ink, paper, 0.45), face = mix(ink, paper, 0.84), lit = mix(paper, [255, 255, 255], 0.7);
    for (let i = 0; i < P; i++) rim.dot(HX(i), HY(i), head, 1, edge);
    for (let i = 0; i < P; i++) rim.dot(HX(i), HY(i), head * 0.7, 1, face);
    for (let i = 0; i < P; i++) rim.dot(HX(i) - head * 0.25, HY(i) - head * 0.3, head * 0.35, 1, lit);
    gpu.marks(out, "strokes", rim.marks);
    return out;
  },
};

export default stringart;
