import { type Effect, num } from "../engine/effect";
import { bilinear, blur, blur3, clamp01, smooth, toned } from "../engine/grid";
import { averagedMain } from "../engine/helpers/averaged";
import { FIELDS_GLSL } from "../engine/helpers/fields";
import { ringGround } from "../engine/helpers/ground";
import { type Kept, keptFor } from "../engine/helpers/kept";
import { oklabOfBytes } from "../engine/helpers/oklab";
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

/** Where the subject lies on a coarse grid, keyed off a ground modelled from the edge ring, and how far to trust it. */
type Key = { cols: number; rows: number; M: Float32Array; G: Float32Array[]; t: number; conf: number };

/** His gramKey_photogram: the subject keyed off the ground, on the grid `data` (RGBA bytes, cols × rows). */
export function keyOf(data: Uint8Array, cols: number, rows: number): Key {
  const n = cols * rows, C = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  for (let i = 0; i < n; i++) {
    const o = oklabOfBytes(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
    C[0][i] = o[0];
    C[1][i] = o[1] * 1.7;
    C[2][i] = o[2] * 1.7;
  }
  const Cb = C.map((g) => blur(g, cols, rows, 1)), rw = Math.max(2, Math.round(rows * 0.06)), G = Cb.map((g) => Float32Array.from(ringGround(g, cols, rows, rw))); // kept in floats, as his
  const E = new Float32Array(n), dist = () => {
    for (let i = 0; i < n; i++) E[i] = Math.hypot(Cb[0][i] - G[0][i], Cb[1][i] - G[1][i], Cb[2][i] - G[2][i]);
  };
  const otsu = () => {
    let mx = 1e-6;
    for (let i = 0; i < n; i++) if (E[i] > mx) mx = E[i];
    const h = new Float64Array(64);
    for (let i = 0; i < n; i++) h[Math.min(63, ((E[i] / mx) * 64) | 0)]++;
    let sum = 0;
    for (let i = 0; i < 64; i++) sum += i * h[i];
    let wB = 0, sB = 0, best = 0, t = 32;
    for (let i = 0; i < 64; i++) {
      wB += h[i];
      if (!wB) continue;
      const wF = n - wB;
      if (!wF) break;
      sB += i * h[i];
      const v = wB * wF * (sB / wB - (sum - sB) / wF) ** 2;
      if (v > best) [best, t] = [v, i + 0.5];
    }
    return (t / 64) * mx;
  };
  dist();
  let t = Math.max(0.04, otsu());
  const rb = Math.max(2, Math.round(rows * 0.15));
  for (let it = 0; it < 2; it++) { // a local ground map from the cells that look like ground; where the subject fills the window, the patch stays
    const w = new Float32Array(n);
    for (let i = 0; i < n; i++) w[i] = 1 - smooth(t * 0.5, t * 1.1, E[i]);
    const bw = blur3(w, cols, rows, rb);
    for (let c = 0; c < 3; c++) {
      const wc = new Float32Array(n);
      for (let i = 0; i < n; i++) wc[i] = w[i] * Cb[c][i];
      const b = blur3(wc, cols, rows, rb);
      for (let i = 0; i < n; i++) G[c][i] = (b[i] + 0.05 * G[c][i]) / (bw[i] + 0.05);
    }
    dist();
    t = Math.max(0.04, otsu());
  }
  // pieces that run into the frame's sides or top and hold little near the middle are ground (a window, a table edge)
  type Piece = { mass: number; edge: number; area: number; x0: number; x1: number; y0: number; y1: number; sx: number; sy: number };
  const lab = new Int32Array(n).fill(-1), comps: Piece[] = [], st: number[] = [], t6 = t * 0.7;
  for (let i0 = 0; i0 < n; i0++) {
    if (lab[i0] >= 0 || E[i0] <= t6) continue;
    const id = comps.length, cp: Piece = { mass: 0, edge: 0, area: 0, x0: 1e9, x1: -1, y0: 1e9, y1: -1, sx: 0, sy: 0 };
    comps.push(cp);
    lab[i0] = id;
    st.push(i0);
    while (st.length) {
      const i = st.pop()!, x = i % cols, y = (i / cols) | 0, ex = (x + 0.5) / cols - 0.5, ey = (y + 0.5) / rows - 0.5;
      cp.area++;
      cp.sx += x;
      cp.sy += y;
      cp.x0 = Math.min(cp.x0, x);
      cp.x1 = Math.max(cp.x1, x);
      cp.y0 = Math.min(cp.y0, y);
      cp.y1 = Math.max(cp.y1, y);
      cp.mass += Math.min(E[i], t * 3) * Math.exp(-(ex * ex + ey * ey) / 0.08);
      if (y === 0 || x === 0 || x === cols - 1) cp.edge++;
      for (const j of [x > 0 ? i - 1 : -1, x < cols - 1 ? i + 1 : -1, y > 0 ? i - cols : -1, y < rows - 1 ? i + cols : -1]) {
        if (j >= 0 && lab[j] < 0 && E[j] > t6) {
          lab[j] = id;
          st.push(j);
        }
      }
    }
  }
  let main = -1, best = 0;
  comps.forEach((c, i) => {
    if (c.mass > best) [best, main] = [c.mass, i];
  });
  const M = new Float32Array(n), mc = comps[main] ?? { x0: 0, x1: cols, y0: 0, y1: rows };
  const outside = (c: Piece) => {
    const x = c.sx / c.area, y = c.sy / c.area;
    return x < mc.x0 || x > mc.x1 || y < mc.y0 || y > mc.y1;
  }; // a speck off the subject's box
  let area = 0;
  for (let i = 0; i < n; i++) {
    const c = lab[i];
    let k = smooth(t * 0.7, t * 1.3, E[i]);
    if (c >= 0 && c !== main && ((comps[c].mass < best * 0.25 && comps[c].edge > 0) || (comps[c].area < n * 0.008 && outside(comps[c])))) k *= 0.15; // specks of the ground (tufts of grass) too
    M[i] = k;
    area += k;
  }
  { // holes: ground cells the subject closes round (a dark chest inside a chrome rim, a face inside its hair) are subject
    const Dl = blur(Float32Array.from(M, (v) => +(v > 0.3)), cols, rows, Math.max(1, Math.round(rows * 0.035))); // closed over gaps of ~7% of the height first
    const seen = new Uint8Array(n), q: number[] = [];
    for (let i = 0; i < n; i++) {
      const x = i % cols, y = (i / cols) | 0;
      if ((x === 0 || y === 0 || x === cols - 1 || y === rows - 1) && Dl[i] < 0.12) {
        seen[i] = 1;
        q.push(i);
      }
    }
    while (q.length) {
      const i = q.pop()!, x = i % cols, y = (i / cols) | 0;
      for (const j of [x > 0 ? i - 1 : -1, x < cols - 1 ? i + 1 : -1, y > 0 ? i - cols : -1, y < rows - 1 ? i + cols : -1]) {
        if (j >= 0 && !seen[j] && Dl[j] < 0.12) {
          seen[j] = 1;
          q.push(j);
        }
      }
    }
    for (let i = 0; i < n; i++) {
      if (!seen[i] && Dl[i] < 0.12) {
        area += 1 - M[i];
        M[i] = 1;
      }
    }
  }
  area /= n;
  // trust: the edge ring is smooth (a studio ground, a sky, a wall) and the key holds a real subject, not most of the frame
  let tex = 0, nr = 0;
  const Lb2 = blur(C[0], cols, rows, 2);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      if (x >= rw && x < cols - rw && y >= rw && y < rows - rw) continue;
      const i = y * cols + x;
      tex += Math.abs(C[0][i] - Lb2[i]);
      nr++;
    }
  }
  tex /= nr;
  const conf = (1 - smooth(0.02, 0.035, tex)) * smooth(0.015, 0.05, area) * (1 - smooth(0.55, 0.75, area));
  return { cols, rows, M, G, t, conf };
}

const mitchell = (x: number) => { // the Mitchell–Netravali cubic, B = C = 1/3
  x = Math.abs(x);
  return x < 1 ? (7 * x ** 3 - 12 * x * x + 16 / 3) / 6 : x < 2 ? ((-7 / 3) * x ** 3 + 12 * x * x - 20 * x + 32 / 3) / 6 : 0;
};

/** One direction of a Mitchell shrink: `lines` lines of `n` RGBA cells, `along` apart, to `m` cells each. */
function shrinkLines(src: ArrayLike<number>, n: number, m: number, lines: number, along: number, across: number, outAlong: number, outAcross: number, out: Float32Array) {
  const f = n / m;
  for (let o = 0; o < m; o++) {
    const c = (o + 0.5) * f - 0.5, lo = Math.ceil(c - 2 * f), hi = Math.floor(c + 2 * f), taps: [number, number][] = [];
    let w = 0;
    for (let i = lo; i <= hi; i++) {
      const k = mitchell((i - c) / f);
      taps.push([Math.min(n - 1, Math.max(0, i)), k]);
      w += k;
    }
    for (let l = 0; l < lines; l++) {
      for (let ch = 0; ch < 4; ch++) {
        let acc = 0;
        for (const [i, k] of taps) acc += k * src[(l * across + i * along) * 4 + ch];
        out[(l * outAcross + o * outAlong) * 4 + ch] = acc / w;
      }
    }
  }
}

/**
 * A grid shrunk with a Mitchell cubic (to cols × rows, from a box-averaged grid twice as large): the softness of his
 * canvas's high-quality shrink. The key's trust reads the texture of the frame's edge, and a box average alone leaves
 * enough of it to doubt a plain sky (an oak against the sky printed the sky as a sheet of cells).
 */
export function shrunk(g: Uint8Array, sc: number, sr: number, cols: number, rows: number): Uint8Array {
  const h = new Float32Array(cols * sr * 4), v = new Float32Array(cols * rows * 4);
  shrinkLines(g, sc, cols, sr, 1, sc, 1, cols, h);
  shrinkLines(h, sr, rows, cols, cols, 1, cols, 1, v);
  return Uint8Array.from(v, (x) => Math.round(Math.min(255, Math.max(0, x))));
}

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
  for (let i = 0; i < n; i++) Lab.set(oklabOfBytes(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]), i * 3);
  // 1. the subject keyed off its ground; on a busy photo, its darker part (about 40% of the print) on a softened copy
  const kc = key.cols, kr = key.rows, t = key.t, cf = smooth(0.3, 0.75, key.conf), sx = kc / cols, sy = kr / rows;
  const keep = blur(Float32Array.from(key.M, (v) => smooth(0.2, 0.5, v)), kc, kr, 3); // ground specks out, a margin round the subject in
  let M: Float32Array = new Float32Array(n), C: Float32Array = new Float32Array(n), Lb: Float32Array | null = null, tl = 0;
  if (cf < 1) {
    Lb = blur3(L, cols, rows, Math.max(1, Math.round(rows * 0.008)));
    const v: number[] = [];
    for (let i = 0; i < n; i += 13) v.push(Lb[i]);
    v.sort((p, q) => p - q);
    tl = v[(v.length * 0.4) | 0];
  }
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = y * cols + x, cx = (x + 0.5) * sx, cy = (y + 0.5) * sy;
      let m = 0, c = 0;
      if (cf > 0) {
        const e = Math.hypot(Lab[i * 3] - bilinear(key.G[0], kc, kr, cx, cy), Lab[i * 3 + 1] * 1.7 - bilinear(key.G[1], kc, kr, cx, cy), Lab[i * 3 + 2] * 1.7 - bilinear(key.G[2], kc, kr, cx, cy));
        m = cf * Math.max(smooth(t * 0.6, t * 1.2, e) * smooth(0.04, 0.3, bilinear(keep, kc, kr, cx, cy)), smooth(0.7, 0.95, bilinear(key.M, kc, kr, cx, cy))); // the coarse key fills the subject's own ground-coloured patches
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
  const V = new Float32Array(n), Qs = blur3(Float32Array.from(Ds, (v) => smooth(0.08, 0.14, v)), cols, rows, 1), thr = 0.03 + 0.12 * (1 - edges);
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

const kept: Kept<Fields> = new WeakMap();
const keys: Kept<Key> = new WeakMap();
const dusts = new Map<string, ImageBitmap>();

const photogram: Effect = {
  shaders: [PRINT],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values, colours, tone, seed } = input;
    const rows = Math.min(H, 760), cols = Math.max(4, Math.round((W * rows) / H)), layers = num(values, "layers"), edges = num(values, "edges");
    const grid = readGrid(gpu, input.source, cols, rows), kr = 90, kc = Math.max(4, Math.round((W * kr) / H)), kgrid = readGrid(gpu, input.source, kc * 2, kr * 2);
    const key = keptFor(keys, kgrid, "key", () => keyOf(shrunk(kgrid, kc * 2, kr * 2, kc, kr), kc, kr));
    const F = keptFor(kept, grid, `${tone.contrast}|${tone.light}|${layers}|${edges}`, () => analyse(grid, cols, rows, key, tone, layers, edges));
    const n = cols * rows, packed = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) packed.set([F.Q[i], F.V[i], F.R[i], F.M[i]], i * 4);
    const fields = gpu.upload(cols, rows, "rgba32f", packed), ev = gpu.upload(cols, rows, "r32f", F.Ev);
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
