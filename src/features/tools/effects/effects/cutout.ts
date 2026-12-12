import type { Rgb } from "../engine/colour";
import { choice, type Effect, num } from "../engine/effect";
import { blur, blur3, clamp01, smooth, steadyTone } from "../engine/grid";
import { averagedMain } from "../engine/helpers/averaged";
import { FIELDS_GLSL } from "../engine/helpers/fields";
import { type Kept, keptFor } from "../engine/helpers/kept";
import { LINEAR, oklab, unlab } from "../engine/helpers/oklab";
import { readGrid } from "../engine/helpers/read";
import { mulberry32 } from "../engine/random";

// Cutout: the picture cut from sheets of coloured paper, one sheet for each band of light, stacked and lifted so each
// casts a soft shadow on the next, like a papercut light box; Torn gives a deckled edge with the white core showing.
// Ported from his `drawCutout` as his Nov 29 fix left it (effects.js at dd71277): the light stretched by percentiles
// without a halo; a plain ground (modelled from the frame's edge ring) becomes one back sheet in the photo's own
// ground light, so every cut goes to the subject; the cuts sit in the valleys of the subject's own histogram
// (multi-level Otsu), eased toward equal area and equal steps. The cuts, colours and shadows are worked out on his
// grid; the GPU reads them smoothly between its cells and draws each sheet's edge a pixel soft.

/** The most sheets: the Sheets slider's top. */
const MOST = 8;

const SHEETS = `
${FIELDS_GLSL}
uniform sampler2D u_m0; // each cut as a steep ramp, 0..1, sheets 1 to 4
uniform sampler2D u_m1; // and 5 to 7
uniform sampler2D u_s0; // each sheet's shadow
uniform sampler2D u_s1;
uniform sampler2D u_back; // the back sheet in the photo's ground light, where there is a plain ground
uniform vec3 u_cols[${MOST}]; // the sheets' colours, 0..255, back to front
uniform int u_n;
uniform bool u_hasBack;
uniform vec2 u_full;
uniform vec2 u_grid;
uniform vec2 u_rim; // toward the light, full pixels: where a sheet's lit cut edge is looked for
uniform float u_fib; // Torn: the white core's width, full pixels
uniform float u_sk; // how dark a shadow is
float pick(vec4 a, vec4 b, int i) {
  if (i < 4) return i == 0 ? a.x : i == 1 ? a.y : i == 2 ? a.z : a.w;
  return i == 4 ? b.x : i == 5 ? b.y : i == 6 ? b.z : b.w;
}
vec3 sheets(vec2 at) {
  vec2 cell = u_grid / u_full, p = (at + 0.5) * cell, pk = (clamp(at + u_rim, vec2(0.0), u_full - 1.0) + 0.5) * cell;
  vec4 m0, gx0, gy0, m1, gx1, gy1;
  fieldsSlope(u_m0, p, m0, gx0, gy0);
  fieldsSlope(u_m1, p, m1, gx1, gy1);
  vec4 s0 = fieldsAt(u_s0, p), s1 = fieldsAt(u_s1, p), k0 = fieldsAt(u_m0, pk), k1 = fieldsAt(u_m1, pk);
  vec3 c = u_hasBack ? clamp(fieldsAt(u_back, p).rgb, 0.0, 1.0) * 255.0 : u_cols[0];
  for (int l = 1; l < ${MOST}; l++) {
    if (l >= u_n) break;
    int i = l - 1;
    c *= 1.0 - u_sk * clamp(pick(s0, s1, i), 0.0, 1.0); // the sheet's shadow on those below
    float m = clamp(pick(m0, m1, i), 0.0, 1.0);
    if (m < 0.5 / 255.0) continue;
    float g = max(0.75 / 255.0, length(vec2(pick(gx0, gx1, i) * cell.x, pick(gy0, gy1, i) * cell.y))); // the ramp's slope a pixel
    float v = m >= 1.0 ? 9.0 : (m - 0.5) / g; // pixels inside the cut
    if (v < -0.5 - u_fib) continue;
    float a = clamp(v + 0.5, 0.0, 1.0);
    if (u_fib > 0.0) c += (vec3(250.0, 248.0, 242.0) - c) * max(0.0, clamp(v + 0.5 + u_fib, 0.0, 1.0) - a); // the torn paper's white core, an even band outside the sheet
    if (a <= 0.0) continue;
    float mk = clamp(pick(k0, k1, i), 0.0, 1.0), e = mk >= 1.0 ? 0.0 : clamp(a - clamp((mk - 0.5) / g + 0.5, 0.0, 1.0), 0.0, 1.0) * 0.35; // the cut edge facing the light
    vec3 col = u_cols[l];
    c += (col + (255.0 - col) * e - c) * a;
  }
  return c / 255.0;
}
${averagedMain("sheets")}`;

/** The cut on the grid: its sheets' colours, each cell's sheet, the cuts as ramps (sheets 1.., four a cell, two sets) and the back sheet's light. */
type Cut = { readonly n: number; readonly cols: Rgb[]; readonly lev: Uint8Array; readonly ramps: [Float32Array, Float32Array]; readonly back: Float32Array | null };
const cuts: Kept<Cut> = new WeakMap();
const shadows: Kept<[Float32Array, Float32Array]> = new WeakMap();

/** The light, stretched between its 1st and 99th percentiles (never more than a 0.2 span), then Contrast and Light; no halo. */
function lightOf(grid: Uint8Array, n: number, tone: { contrast: number; light: number }): Float32Array {
  const L = new Float32Array(n), hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) {
    const l = (0.2126 * grid[i * 4] + 0.7152 * grid[i * 4 + 1] + 0.0722 * grid[i * 4 + 2]) / 255;
    L[i] = l;
    hist[Math.min(255, (l * 255) | 0)]++;
  }
  let lo = 0, hi = 255;
  for (let c = 0; lo < 255 && (c += hist[lo]) < n * 0.01; ) lo++;
  for (let c = 0; hi > 0 && (c += hist[hi]) < n * 0.01; ) hi--;
  const span = Math.max(0.2, (hi - lo) / 255), from = Math.min(lo / 255, 1 - span);
  for (let i = 0; i < n; i++) L[i] = clamp01((clamp01((L[i] - from) / span) - 0.5) * tone.contrast + 0.5 + tone.light);
  return L;
}

/**
 * A plain ground under the field (his `cutoutGround`): the frame's edge ring, calm and unbroken by a subject that runs
 * off the frame, modelled as a Coons patch of its four sides; `k`, how sure, 0..1. Null for none.
 */
function groundOf(T: Float32Array, cols: number, rows: number): { g: Float32Array; k: number } | null {
  const ring = Math.max(1, Math.round(Math.min(cols, rows) * 0.06)), B = blur(T, cols, rows, Math.max(1, ring >> 1));
  const sides = (F: Float32Array) => {
    const top = new Float32Array(cols), bot = new Float32Array(cols), lef = new Float32Array(rows), rig = new Float32Array(rows);
    for (let x = 0; x < cols; x++) {
      let a = 0, c = 0;
      for (let y = 0; y < ring; y++) {
        a += F[y * cols + x];
        c += F[(rows - 1 - y) * cols + x];
      }
      top[x] = a / ring;
      bot[x] = c / ring;
    }
    for (let y = 0; y < rows; y++) {
      let a = 0, c = 0;
      for (let x = 0; x < ring; x++) {
        a += F[y * cols + x];
        c += F[y * cols + cols - 1 - x];
      }
      lef[y] = a / ring;
      rig[y] = c / ring;
    }
    return [top, bot, lef, rig];
  };
  const [top, bot, lef, rig] = sides(B);
  let hp = 0, nn = 0;
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      if (x >= ring && x < cols - ring && y >= ring && y < rows - ring) continue;
      const i = y * cols + x;
      hp += Math.abs(T[i] - B[i]);
      nn++;
    }
  hp /= nn;
  let jump = 0; // a subject that runs off the frame breaks the ring: a step along it
  const st = Math.max(1, Math.round(Math.min(cols, rows) * 0.04));
  for (const A of sides(T)) for (let i = st; i < A.length; i++) jump = Math.max(jump, Math.abs(A[i] - A[i - st]));
  const k = clamp01((0.009 - hp) / 0.003) * clamp01((0.17 - jump) / 0.04);
  if (!(k > 0)) return null;
  const c00 = top[0], c10 = top[cols - 1], c01 = bot[0], c11 = bot[cols - 1], g = new Float32Array(T.length);
  for (let y = 0; y < rows; y++) {
    const v = y / Math.max(1, rows - 1);
    for (let x = 0; x < cols; x++) {
      const u = x / Math.max(1, cols - 1);
      g[y * cols + x] = (1 - v) * top[x] + v * bot[x] + (1 - u) * lef[y] + u * rig[y] - ((1 - u) * (1 - v) * c00 + u * (1 - v) * c10 + (1 - u) * v * c01 + u * v * c11);
    }
  }
  return { g, k };
}

/** N-class Otsu on a 64-bin histogram of sorted values (his `cutoutOtsu`): N - 1 thresholds. */
export function otsu(sorted: Float32Array, N: number): number[] {
  const nb = 64, lo = sorted[0], hi = sorted[sorted.length - 1], w = Math.max(1e-6, hi - lo), h = new Float64Array(nb), sv = new Float64Array(nb);
  for (const v of sorted) {
    const b = Math.min(nb - 1, (((v - lo) / w) * nb) | 0);
    h[b]++;
    sv[b] += v;
  }
  const P = new Float64Array(nb + 1), Q = new Float64Array(nb + 1);
  for (let i = 0; i < nb; i++) {
    P[i + 1] = P[i] + h[i];
    Q[i + 1] = Q[i] + sv[i];
  }
  const cost = (a: number, b: number) => {
    const c = P[b] - P[a];
    return c > 0 ? (Q[b] - Q[a]) ** 2 / c : 0;
  };
  const D = Array.from({ length: N + 1 }, () => new Float64Array(nb + 1).fill(-1)), A = Array.from({ length: N + 1 }, () => new Int32Array(nb + 1));
  D[0][0] = 0;
  for (let c = 1; c <= N; c++)
    for (let b = c; b <= nb; b++)
      for (let a = c - 1; a < b; a++) {
        if (D[c - 1][a] < 0) continue;
        const v = D[c - 1][a] + cost(a, b);
        if (v > D[c][b]) {
          D[c][b] = v;
          A[c][b] = a;
        }
      }
  const t: number[] = [];
  for (let c = N, b = nb; c > 1; c--) {
    b = A[c][b];
    t.unshift(lo + (b / nb) * w);
  }
  return t;
}

type Look = { tone: { contrast: number; light: number }; sheets: number; smooth: number; torn: boolean; seed: number; original: boolean; ink: Rgb; paper: Rgb };

/** The cut (his Nov 29 `drawCutout`, all but the drawing): see the header. */
export function cutOf(grid: Uint8Array, cols: number, rows: number, look: Look): Cut {
  const n = cols * rows, N = look.sheets, T = lightOf(grid, n, look.tone), F = blur3(T, cols, rows, Math.max(1, Math.round((rows / 480) * (2 + 10 * look.smooth))));
  // a plain ground (a product shot, a studio sweep): one sheet at the back, and every cut goes to the subject
  const gd = groundOf(F, cols, rows);
  let gm: Float32Array | null = null;
  if (gd) {
    const g0 = new Float32Array(n);
    for (let i = 0; i < n; i++) g0[i] = gd.k * (1 - smooth(0.035, 0.09, Math.abs(F[i] - gd.g[i])));
    gm = blur3(g0, cols, rows, Math.max(1, Math.round(rows / 160)));
    let sub = 0;
    for (let i = 0; i < n; i++) {
      gm[i] = smooth(0.35, 0.65, gm[i]);
      sub += 1 - gm[i];
    }
    // specks of texture that stand off the ground (tufts of grass, a cloud's edge) go back to it: only real shapes are cut
    const cid = new Int32Array(n).fill(-1), q = new Int32Array(n);
    for (let k0 = 0; k0 < n; k0++) {
      if (gm[k0] >= 0.5 || cid[k0] >= 0) continue;
      let qt = 0;
      q[qt++] = k0;
      cid[k0] = k0;
      for (let qh = 0; qh < qt; qh++) {
        const k = q[qh], i = k % cols, j = (k / cols) | 0;
        for (const m of [i > 0 ? k - 1 : -1, i < cols - 1 ? k + 1 : -1, j > 0 ? k - cols : -1, j < rows - 1 ? k + cols : -1])
          if (m >= 0 && gm[m] < 0.5 && cid[m] < 0) {
            cid[m] = k0;
            q[qt++] = m;
          }
      }
      if (qt < 0.01 * n)
        for (let t = 0; t < qt; t++) {
          gm[q[t]] = 1;
          sub--;
        }
    }
    if (sub < 0.03 * n || sub > 0.85 * n) gm = null; // nothing, or nearly everything, stands off the ground: no ground after all
  }
  if (look.torn) {
    // fray the contour by a few cells whatever its slope: noise scaled by the field's own gradient
    const r = mulberry32(look.seed * 37 + 1), a = Float32Array.from({ length: n }, () => r()), b = blur(a, cols, rows, 1), c = blur3(a, cols, rows, 3), G = new Float32Array(n);
    for (let y = 0, k = 0; y < rows; y++)
      for (let x = 0; x < cols; x++, k++) G[k] = Math.hypot(F[k + (x < cols - 1 ? 1 : 0)] - F[k - (x > 0 ? 1 : 0)], F[k + (y < rows - 1 ? cols : 0)] - F[k - (y > 0 ? cols : 0)]) * 0.5;
    for (let i = 0; i < n; i++) F[i] = clamp01(F[i] + ((b[i] - 0.5) * 3 + (c[i] - 0.5) * 12 + (a[i] - 0.5) * 0.8) * G[i] * (rows / 480));
  }
  const ground = gm;
  const sorted = (ground ? Float32Array.from(F.filter((_, i) => ground[i] < 0.5)) : Float32Array.from(F)).sort(), Ns = ground ? N - 1 : N, nv = sorted.length, ot = otsu(sorted, Ns), lo0 = sorted[0], hi0 = sorted[nv - 1];
  const thr = [-1];
  if (ground) {
    thr.push(Math.max(0.005, lo0 - 0.02));
    const gF = lo0 - 0.06;
    for (let i = 0; i < n; i++) F[i] += (gF - F[i]) * ground[i];
  }
  // the subject's cuts: in the valleys of its own histogram, eased toward equal area and equal steps
  for (let i = 1; i < Ns; i++) thr.push(Math.min(0.96, 0.5 * ot[i - 1] + 0.3 * sorted[Math.min(nv - 1, Math.floor((nv * i) / Ns))] + 0.2 * (lo0 + ((hi0 - lo0) * i) / Ns)));
  for (let i = 1; i < N; i++) thr[i] = Math.max(thr[i], thr[i - 1] + 0.02);
  const lev = new Uint8Array(n), acc = new Float64Array(N * 4);
  for (let i = 0; i < n; i++) {
    let l = 0;
    while (l < N - 1 && F[i] > thr[l + 1]) l++;
    lev[i] = l;
    for (let c = 0; c < 3; c++) acc[l * 4 + c] += LINEAR[grid[i * 4 + c]];
    acc[l * 4 + 3]++;
  }
  const cols3: Rgb[] = Array.from({ length: N }, (_, l) => {
    if (!look.original) {
      const t = N > 1 ? (l / (N - 1)) ** 0.9 : 1;
      return [0, 1, 2].map((c) => look.ink[c] + (look.paper[c] - look.ink[c]) * t) as [number, number, number];
    }
    const m = acc[l * 4 + 3] || 1, o = oklab(acc[l * 4] / m, acc[l * 4 + 1] / m, acc[l * 4 + 2] / m), ch = Math.hypot(o[1], o[2]), f = ch > 1e-4 ? Math.min(1.5, (ch + 0.02) / ch) : 1; // coloured paper is a touch richer than the photo's average
    return unlab(o[0], o[1] * f, o[2] * f);
  });
  // each cut as its own steep ramp: the contour stays exact where the shallow light would step
  const ramps: [Float32Array, Float32Array] = [new Float32Array(n * 4), new Float32Array(n * 4)];
  for (let l = 1; l < N; l++) {
    const R = ramps[(l - 1) >> 2], c = (l - 1) & 3;
    for (let i = 0; i < n; i++) R[i * 4 + c] = clamp01((F[i] - thr[l]) * 9 + 0.5);
  }
  let back: Float32Array | null = null; // the ground's sheet takes the photo's ground light, filled under the subject from the ground round it
  if (ground && look.original) {
    const rb = Math.max(2, Math.round(rows / 10)), wb = blur3(ground, cols, rows, rb), rf = Math.max(3, Math.round(rows / 5)), fill = blur3(ground, cols, rows, rf);
    back = new Float32Array(n * 4);
    for (let c = 0; c < 3; c++) {
      const a = blur3(Float32Array.from({ length: n }, (_, i) => (grid[i * 4 + c] / 255) * ground[i]), cols, rows, rb);
      for (let i = 0; i < n; i++) a[i] = wb[i] > 1e-3 ? a[i] / wb[i] : 0.5;
      const under = blur3(Float32Array.from(a, (v, i) => v * ground[i]), cols, rows, rf);
      for (let i = 0; i < n; i++) back[i * 4 + c] = ground[i] < 0.99 ? a[i] * ground[i] + (fill[i] > 1e-3 ? under[i] / fill[i] : a[i]) * (1 - ground[i]) : a[i];
    }
  }
  return { n: N, cols: cols3, lev, ramps, back };
}

/** Each sheet's shadow on the grid: its cells moved (ox, oy) away from the light and blurred by sr; four a cell, two sets. */
export function shadowsOf(cut: Cut, cols: number, rows: number, ox: number, oy: number, sr: number): [Float32Array, Float32Array] {
  const n = cols * rows, out: [Float32Array, Float32Array] = [new Float32Array(n * 4), new Float32Array(n * 4)], m = new Float32Array(n);
  for (let l = 1; l < cut.n; l++) {
    for (let y = 0; y < rows; y++)
      for (let x = 0; x < cols; x++) {
        const sx = Math.min(cols - 1, Math.max(0, x - ox)), sy = Math.min(rows - 1, Math.max(0, y - oy));
        m[y * cols + x] = cut.lev[sy * cols + sx] >= l ? 1 : 0;
      }
    const S = blur3(m, cols, rows, sr), R = out[(l - 1) >> 2], c = (l - 1) & 3;
    for (let i = 0; i < n; i++) R[i * 4 + c] = S[i];
  }
  return out;
}

const cutout: Effect = {
  shaders: [SHEETS],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values, colours } = input, tone = steadyTone(input.tone);
    const rows = Math.max(16, Math.min(360, Math.round(H / 2))), cols = Math.max(16, Math.round((W * rows) / H)), grid = readGrid(gpu, input.source, cols, rows);
    const look: Look = { tone, sheets: Math.round(num(values, "layers")), smooth: num(values, "smooth"), torn: choice(values, "edge") === "torn", seed: input.seed, original: colours.original, ink: colours.ink, paper: colours.paper };
    const key = `${tone.contrast}|${tone.light}|${look.sheets}|${look.smooth}|${look.torn}|${look.seed}|${look.original}|${look.ink.join()}|${look.paper.join()}`;
    const cut = keptFor(cuts, grid, key, () => cutOf(grid, cols, rows, look));
    const la = (num(values, "light") * Math.PI) / 180, lx = Math.cos(la), ly = Math.sin(la), depth = num(values, "depth"), off = depth * H * 0.014;
    const ox = Math.round((-lx * off * rows) / H), oy = Math.round((-ly * off * rows) / H), sr = Math.max(1, Math.round(((0.4 + depth) * rows) / 90));
    const sh = keptFor(shadows, grid, `${key}|${ox},${oy},${sr}`, () => shadowsOf(cut, cols, rows, ox, oy, sr));
    const m0 = gpu.uploadKept(cols, rows, "rgba32f", cut.ramps[0]), m1 = gpu.uploadKept(cols, rows, "rgba32f", cut.ramps[1]);
    const s0 = gpu.uploadKept(cols, rows, "rgba32f", sh[0]), s1 = gpu.uploadKept(cols, rows, "rgba32f", sh[1]), back = cut.back ? gpu.uploadKept(cols, rows, "rgba32f", cut.back) : null;
    const sheetCols = new Float32Array(MOST * 3);
    cut.cols.forEach((c, l) => sheetCols.set(c, l * 3));
    const out = gpu.target(input.size.width, input.size.height), reach = Math.max(1, H / 500);
    gpu.draw(SHEETS, out, {
      u_m0: m0,
      u_m1: m1,
      u_s0: s0,
      u_s1: s1,
      u_back: back ?? m0,
      u_cols: sheetCols,
      u_n: cut.n,
      u_hasBack: back !== null,
      u_full: [W, H],
      u_grid: [cols, rows],
      u_rim: [Math.round(lx * reach), Math.round(ly * reach)],
      u_fib: look.torn ? Math.max(1.2, H / 380) : 0,
      u_sk: 0.55 * (0.3 + 0.7 * depth),
    });
    gpu.release(m0, m1, s0, s1);
    if (back) gpu.release(back);
    return out;
  },
};

export default cutout;
