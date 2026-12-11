import { type Effect, num } from "../engine/effect";
import { bilinear, bilinearAt, blur, blur3, clamp01, kthSmallest, smooth, steadyTone, taps, toned } from "../engine/grid";
import { averagedMain } from "../engine/helpers/averaged";
import { FIELDS_GLSL } from "../engine/helpers/fields";
import { type Kept, keptFor } from "../engine/helpers/kept";
import { type Key, subjectKey } from "../engine/helpers/key";
import { oklabOfBytesInto } from "../engine/helpers/oklab";
import { fieldOf, readGrid } from "../engine/helpers/read";
import { mulberry32, valueNoise } from "../engine/random";

// Photogram: a print made without a camera, the subject laid on the paper and light passing through it. Whatever differs
// from the ground blocks light: a translucent sheet stepped into layers that darken where they stack, every vein a crisp
// near-black line (the subject's outline and its own thin dense ridges), a network of warped cells laid over it, each
// pillowed with its own density and a fine silver mottle, and dust in the lighter parts. Ported from his
// `drawPhotogram` and `gramKey_photogram` as his Nov 29 fix left them (effects.js at dd71277): the ground is modelled
// from the frame's edge ring, and on a busy photo the darker part of it lies on the paper. The analysis runs on a grid
// at most 760 rows tall on the CPU, kept while only Cells, Veins, Dust or the colours change; the print is drawn per
// pixel of the full render on the GPU, so a draft is the full render made smaller.

/** The max of a grid over a window of radius r along the rows, then down the columns. */
function maxNear(g: Float32Array, cols: number, rows: number, r: number): Float32Array {
  const T = new Float32Array(g.length), o = new Float32Array(g.length);
  for (let y = 0; y < rows; y++) {
    for (let x = 0, row = y * cols; x < cols; x++) {
      let m = 0;
      for (let t = Math.max(0, x - r), e = Math.min(cols - 1, x + r); t <= e; t++) if (g[row + t] > m) m = g[row + t];
      T[row + x] = m;
    }
  }
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      let m = 0;
      for (let t = Math.max(0, y - r), e = Math.min(rows - 1, y + r); t <= e; t++) if (T[t * cols + x] > m) m = T[t * cols + x];
      o[y * cols + x] = m;
    }
  }
  return o;
}

/** The analysis: the print's density stepped into layers, the veins, their soft rim, the subject and where its veins lie. */
type Fields = { Q: Float32Array; V: Float32Array; R: Float32Array; M: Float32Array; Ev: Float32Array };

export function analyse(data: Uint8Array, cols: number, rows: number, key: Key, tone: { contrast: number; light: number }, layers: number, edges: number): Fields {
  const n = cols * rows, L = toned(fieldOf(data, cols, rows), tone.contrast, tone.light), Lab = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) oklabOfBytesInto(data[i * 4], data[i * 4 + 1], data[i * 4 + 2], Lab, i * 3);
  // 1. the subject keyed off its ground; on a busy photo, its darker part (about 40% of the print) on a softened copy
  const kc = key.cols, kr = key.rows, t = key.t, cf = smooth(0.3, 0.75, key.conf), sx = kc / cols, sy = kr / rows, X = taps(kc, cols, (x) => (x + 0.5) * sx), Y = taps(kr, rows, (y) => (y + 0.5) * sy);
  const keep = blur(Float32Array.from(key.M, (v) => smooth(0.2, 0.5, v)), kc, kr, 3); // ground specks out, a margin round the subject in
  let M: Float32Array = new Float32Array(n), C: Float32Array = new Float32Array(n), Lb: Float32Array | null = null, tl = 0;
  if (cf < 1) {
    Lb = blur3(L, cols, rows, Math.max(1, Math.round(rows * 0.008)));
    const v = new Float32Array(Math.ceil(n / 13));
    for (let i = 0, m = 0; i < n; i += 13) v[m++] = Lb[i];
    tl = kthSmallest(v, (v.length * 0.4) | 0);
  }
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = y * cols + x;
      let m = 0, c = 0;
      if (cf > 0) {
        const e = Math.hypot(Lab[i * 3] - bilinearAt(key.G[0], kc, X, x, Y, y), Lab[i * 3 + 1] * 1.7 - bilinearAt(key.G[1], kc, X, x, Y, y), Lab[i * 3 + 2] * 1.7 - bilinearAt(key.G[2], kc, X, x, Y, y));
        m = cf * Math.max(smooth(t * 0.6, t * 1.2, e) * smooth(0.04, 0.3, bilinearAt(keep, kc, X, x, Y, y)), smooth(0.7, 0.95, bilinearAt(key.M, kc, X, x, Y, y))); // the coarse key fills the subject's own ground-coloured patches
        c = cf * clamp01((e - t * 0.6) / 0.6);
      }
      if (Lb) { // a little lighter: a whole scene printed at full density reads as soot
        m += (1 - cf) * (1 - smooth(tl - 0.035, tl + 0.035, Lb[i]));
        c += (1 - cf) * 0.8 * clamp01((tl + 0.08 - Lb[i]) / (tl + 0.08));
      }
      M[i] = m;
      C[i] = c;
    }
  }
  M = blur3(M, cols, rows, 1);
  C = maxNear(C, cols, rows, Math.max(1, Math.round(rows * 0.003))); // the densest neighbour: a soft-focus rim does not ring into a pale band round a dark stem
  // 2. density: a translucent sheet wherever the subject lies, more where it differs more, stepped into layers
  const nl = Math.round(layers), base = 0.22, D0 = new Float32Array(n), Q = new Float32Array(n);
  for (let i = 0; i < n; i++) D0[i] = M[i] * (base + (1 - base) * (0.75 * C[i] + 0.25 * (1 - L[i])) ** 1.5);
  const Ds = blur3(D0, cols, rows, 1);
  for (let i = 0; i < n; i++) { // the first layer is the subject itself; each further one stacks on it; one layer is a plain silhouette
    const u = (Ds[i] - 0.11) / 0.89, v = Math.max(0, u) ** 1.3 * nl, f = Math.floor(v), k = Math.min(nl, f + 1 + smooth(0.9, 1, v - f)) * smooth(-0.03, 0.01, u);
    Q[i] = Math.min(1, (0.75 * k) / nl + 0.25 * Ds[i]); // stepped, keeping a little of the gradation
  }
  // 3. veins, as a field peaked on each line: the subject's outline, and every thin dense ridge along its middle only, at
  // an even width (compared with the strongest ridge within two cells: a soft non-maximum suppression)
  const Qd = new Float32Array(n);
  for (let i = 0; i < n; i++) Qd[i] = smooth(0.08, 0.14, Ds[i]);
  const V = new Float32Array(n), Qs = blur3(Qd, cols, rows, 1), thr = 0.03 + 0.12 * (1 - edges);
  const ra = Math.max(1, Math.round(rows * 0.0025)), Rg = new Float32Array(n);
  let Mx: Float32Array = new Float32Array(n);
  if (edges > 0) {
    const Mb = blur3(M, cols, rows, ra), DM = new Float32Array(n);
    for (let i = 0; i < n; i++) DM[i] = D0[i] * M[i];
    const Da = blur3(DM, cols, rows, ra);
    for (let i = 0; i < n; i++) Rg[i] = Mb[i] > 0.02 ? Math.max(0, D0[i] - Da[i] / Mb[i]) * smooth(0.1, 0.5, M[i]) : 0;
    Mx = maxNear(Rg, cols, rows, 2);
  }
  for (let y = 1; y < rows - 1; y++) {
    for (let x = 1; x < cols - 1; x++) {
      const i = y * cols + x, gx = Qs[i + 1] - Qs[i - 1], gy = Qs[i + cols] - Qs[i - cols], st = smooth(0.45, 1, Math.hypot(gx, gy) * 1.6);
      const rd = Mx[i] > 0 ? smooth(0.5, 0.95, Rg[i] / Mx[i]) * smooth(thr * 0.4, thr, Mx[i]) : 0;
      V[i] = Math.max(st, rd);
    }
  }
  const R = blur3(V, cols, rows, Math.max(1, Math.round(rows * 0.004)));
  const Ev = blur3(V, cols, rows, Math.max(2, Math.round(rows * 0.02))); // where the subject has veins of its own, the cell network gives way
  return { Q, V, R, M, Ev };
}

const PRINT = `
uniform sampler2D u_f; // density, veins, the veins' rim, the subject
uniform sampler2D u_ev; // where the subject's own veins lie
uniform sampler2D u_noise;
uniform sampler2D u_dust;
uniform vec2 u_full;
uniform vec2 u_o;
uniform int u_sd;
uniform float u_nl;
uniform float u_ca;
uniform float u_cs;
uniform float u_hw;
uniform float u_aa;
uniform float u_mo;
uniform float u_vt;
uniform vec3 u_ink;
uniform vec3 u_paper;
${FIELDS_GLSL}
float G(vec2 p) { return vnoise(u_noise, p); }
// the distance to the nearest wall of a jittered-grid Voronoi, in cell units (to the bisector of the two nearest sites),
// and the cell it lies in
float vor(vec2 p, int sd, out ivec2 cell) {
  ivec2 ix = ivec2(floor(p));
  float d1 = 1e9, d2 = 1e9;
  vec2 a = vec2(0.0), b = vec2(0.0);
  cell = ix;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    ivec2 c = ix + ivec2(i, j);
    vec2 d = vec2(c) + 0.1 + 0.8 * vec2(ghash(c.x, c.y, sd), ghash(c.x, c.y, sd + 1)) - p;
    float dd = dot(d, d);
    if (dd < d1) { d2 = d1; b = a; d1 = dd; a = d; cell = c; }
    else if (dd < d2) { d2 = dd; b = d; }
  }
  float l = length(b - a);
  return (d2 - d1) / (2.0 * (l > 0.0 ? l : 1.0));
}
vec3 print(vec2 at) {
  float x = at.x, y = at.y, H = u_full.y;
  vec2 s = vec2(textureSize(u_f, 0)) / u_full, P = (at + 0.5) * s;
  vec4 f, gx, gy;
  fieldsSlope(u_f, P, f, gx, gy);
  f = clamp(f, 0.0, 1.0);
  float m = f.w, dq = f.x, wall = 0.0, pil = 0.0, cellJ = 0.0;
  if (u_ca > 0.01 && m > 0.03) {
    float fe = clamp(fieldsAt(u_ev, P).x, 0.0, 1.0) * 255.0;
    float fade = smooth01(0.35, 0.55, smooth01(0.12, 0.5, m) * (1.0 - smooth01(20.0, 70.0, fe)) * smooth01(0.1, 0.5, dq * u_nl) * min(1.0, u_ca * 4.0));
    if (fade > 0.0) {
      float cs = u_cs, cb = cs * 3.4, wf = 1.0 / (cs * 2.6), bf = 1.0 / (cb * 1.6);
      float wx = (G(vec2(x * wf + u_o.x, y * wf + u_o.y)) - 0.5) * cs * 0.9, wy = (G(vec2(x * wf + u_o.y + 40.0, y * wf + u_o.x + 40.0)) - 0.5) * cs * 0.9; // warped walls
      ivec2 c, cbig;
      float e = vor(vec2((x + wx) / cs, (y + wy) / cs * 0.82), u_sd, c) * cs * 0.9; // small cells, a little longer than wide
      float bx = (G(vec2(x * bf + u_o.x + 70.0, y * bf + u_o.y + 20.0)) - 0.5) * cb * 0.7, by = (G(vec2(x * bf + u_o.y + 90.0, y * bf + u_o.x + 60.0)) - 0.5) * cb * 0.7;
      float eb = vor(vec2((x + bx + wx * 0.5) / cb, (y + by + wy * 0.5) / cb * 0.6), u_sd + 5, cbig) * cb * 0.75; // the main veins: long, continuous, round groups of cells
      float w2 = u_hw * 1.9, cov = max(1.0 - smooth01(u_hw - u_aa, u_hw + u_aa, e), 1.0 - smooth01(w2 - u_aa, w2 + u_aa, eb)), ed = min(e - u_hw, eb - w2);
      wall = cov * fade;
      pil = (smooth01(0.0, cs * 0.09, ed) - 0.7) * fade; // a light rim along each wall
      cellJ = (ghash(c.x, c.y, u_sd + 3) - 0.5) * fade; // each cell its own density
    }
  }
  if (dq > 0.0) { // the membrane's silver mottle: a slow drift, and fine blotches in two rotated octaves
    float mf = 1.0 / (H * 0.06), f1 = 1.0 / (H * 0.0045), f2 = 1.0 / (H * 0.013);
    float mot = G(vec2(x * mf + u_o.x, y * mf + u_o.y)) - 0.5;
    float fine = (G(vec2((x + y * 0.31) * f1 + u_o.y, (y - x * 0.27) * f1 + u_o.x)) - 0.5) * 0.6 + (G(vec2((x * 0.8 - y * 0.6) * f2 + 13.0, (x * 0.6 + y * 0.8) * f2 + 29.0)) - 0.5) * 0.4;
    dq = clamp(dq * (1.0 + 0.22 * pil + 0.1 * cellJ + 0.1 * mot + u_mo * fine + u_mo * 0.25 * (ghash(int(x), int(y), u_sd + 9) - 0.5)) - 0.05 * f.z * dq, 0.0, 1.0);
  }
  float T = pow(10.0, -1.15 * pow(dq, 2.8));
  // the veins: a crisp line where the vein field passes its level, a pixel soft
  float v = f.y * 255.0 - u_vt, slope = length(vec2(gx.y, gy.y) * s) * 255.0;
  float iso = v > 56.0 ? 1.0 : v < -56.0 ? 0.0 : clamp(v / max(slope, 0.75) + 0.5, 0.0, 1.0);
  T *= 1.0 - 0.97 * max(iso, wall);
  float pf = 1.0 / (H * 0.25);
  T *= 1.0 + (G(vec2(x * pf + u_o.y, y * pf + u_o.x)) - 0.5) * 0.04; // the paper's slow unevenness
  vec3 c = roundEven(clamp(u_ink + (u_paper - u_ink) * T, 0.0, 255.0)) / 255.0;
  vec4 d = texture(u_dust, (at + 0.5) / u_full);
  return mix(c, d.rgb, d.a);
}
${averagedMain("print")}`;

/** Dust: fine specks of Silver, clustered, mostly where the print is light, as his drew them on his canvas. */
function drawDust(W: number, H: number, dust: number, ink: string, r: () => number, o: [number, number], Q: Float32Array, cols: number, rows: number): ImageBitmap {
  const canvas = new OffscreenCanvas(W, H), x = canvas.getContext("2d");
  if (!x) throw new Error("No 2D canvas to draw the photogram's dust on.");
  const cnt = Math.round(dust * 4200 * (W / H)), u = H / 1000;
  x.fillStyle = ink;
  for (let i = 0; i < cnt; i++) {
    const px = r() * W, py = r() * H, cl = valueNoise((px / H) * 9 + o[0] + 11, (py / H) * 9 + o[1] + 7);
    if (r() > cl * cl * 1.6) continue;
    if (bilinear(Q, cols, rows, ((Math.min(W - 1, px | 0) + 0.5) * cols) / W, ((Math.min(H - 1, py | 0) + 0.5) * rows) / H) * 255 > 235) continue;
    x.globalAlpha = 0.18 + 0.45 * r() ** 2;
    const rad = u * (0.45 + 1.1 * r() ** 3);
    x.beginPath();
    x.arc(px, py, rad, 0, 6.283);
    x.fill();
  }
  return canvas.transferToImageBitmap();
}

/** The analysis as the print reads it: density, veins, their rim and the subject packed four a cell, and the veins' spread. */
type Packed = { packed: Float32Array; Ev: Float32Array; Q: Float32Array };
function packedOf({ Q, V, R, M, Ev }: Fields): Packed {
  const n = Q.length, packed = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    packed[i * 4] = Q[i];
    packed[i * 4 + 1] = V[i];
    packed[i * 4 + 2] = R[i];
    packed[i * 4 + 3] = M[i];
  }
  return { packed, Ev, Q };
}

const kept: Kept<Packed> = new WeakMap();
const dusts = new Map<string, ImageBitmap>();

const photogram: Effect = {
  shaders: [PRINT],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values, colours, seed } = input, tone = steadyTone(input.tone);
    const rows = Math.min(H, 760), cols = Math.max(4, Math.round((W * rows) / H)), layers = num(values, "layers"), edges = num(values, "edges");
    const grid = readGrid(gpu, input.source, cols, rows), key = subjectKey(gpu, input.source, W, H);
    const F = keptFor(kept, grid, `${tone.contrast}|${tone.light}|${layers}|${edges}`, () => packedOf(analyse(grid, cols, rows, key, tone, layers, edges)));
    const fields = gpu.uploadKept(cols, rows, "rgba32f", F.packed), ev = gpu.uploadKept(cols, rows, "r32f", F.Ev);
    const r = mulberry32(seed * 131 + 17), ox = r() * 97, oy = r() * 97, dust = num(values, "dust");
    const inkHex = `#${colours.ink.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
    let dustTexture = gpu.upload(1, 1, "rgba8", new Uint8Array(4));
    if (dust > 0) {
      const dk = `${W}x${H}|${seed}|${dust}|${inkHex}|${tone.contrast}|${tone.light}|${layers}|${edges}|${input.source.key}`;
      let bitmap = dusts.get(dk);
      if (bitmap) dusts.delete(dk);
      else bitmap = drawDust(W, H, dust, inkHex, r, [ox, oy], F.Q, cols, rows);
      dusts.set(dk, bitmap);
      if (dusts.size > 2) {
        const [oldest, old] = dusts.entries().next().value!;
        old.close();
        dusts.delete(oldest);
      }
      gpu.release(dustTexture);
      dustTexture = gpu.uploadImage(bitmap);
    }
    const ca = num(values, "cells"), veins = num(values, "veins"), out = gpu.target(input.size.width, input.size.height);
    gpu.draw(PRINT, out, {
      u_f: fields,
      u_ev: ev,
      u_noise: gpu.noise,
      u_dust: dustTexture,
      u_full: [W, H],
      u_o: [ox, oy],
      u_sd: seed * 7919,
      u_nl: Math.round(layers),
      u_ca: ca,
      u_cs: H * (0.05 - 0.04 * ca),
      u_hw: H * 0.0009 * (0.45 + 1.1 * veins),
      u_aa: Math.max(0.6, H / 2000),
      u_mo: 0.25 + 0.6 * dust,
      u_vt: 255 * (0.62 - 0.3 * veins),
      u_ink: colours.ink,
      u_paper: colours.paper,
    });
    gpu.release(fields, ev, dustTexture);
    return out;
  },
};

export default photogram;
