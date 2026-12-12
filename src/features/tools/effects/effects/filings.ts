import type { Rgb } from "../engine/colour";
import { type Effect, type EffectInput, num } from "../engine/effect";
import type { Gpu, Surface } from "../engine/gpu/gpu";
import { bilinear, blur, clamp01, smooth, steadyTone, toned } from "../engine/grid";
import { bluePoints, TILE } from "../engine/helpers/blue-points";
import { FIELDS_GLSL } from "../engine/helpers/fields";
import { type Kept, keptFor, keptLaidOut } from "../engine/helpers/kept";
import { PAPER } from "../engine/helpers/paper";
import { fieldOf, readGrid } from "../engine/helpers/read";
import { Strokes } from "../engine/helpers/strokes";
import { mulberry32, valueNoise } from "../engine/random";

// Iron filings: short metal slivers that line up along the picture's contours, as filings round a magnet. Ported from
// his final `drawFilings` (the Nov 29 fix, effects.js at dd71277). The darkness comes from the subject when the ground
// is plain (a white horse in fog becomes a dark mass of filings on clean ground), else from the tone; the slivers lie
// along the structure tensor at two scales (the near one follows the forms, the wide one sweeps the open field, a slow
// noise where the picture is calm); a soft haze of filings deeper down; the darkest masses as a solid pile with a little
// sheen; Bristles grows spikes standing out of the pile. His canvas filled the slivers in buckets of opacity, each bucket
// one path; here each bucket is one coverage, laid over in turn.

/** The darkness a cell, 0..1: on a plain ground, what differs from the ground the frame's edge ring makes (its own darks deepest); else the tone. */
function darkness(raw: Uint8Array, T: Float32Array, cols: number, rows: number, tone: { contrast: number; light: number; invert: boolean }): Float32Array {
  const n = cols * rows, L = new Float32Array(n), out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    L[i] = (0.2126 * raw[i * 4] + 0.7152 * raw[i * 4 + 1] + 0.0722 * raw[i * 4 + 2]) / 255;
    out[i] = tone.invert ? T[i] : 1 - T[i];
  }
  const ring = Math.max(1, Math.round(Math.min(cols, rows) * 0.06)), B = blur(L, cols, rows, Math.max(1, ring >> 1));
  const top = new Float32Array(cols), bot = new Float32Array(cols), lef = new Float32Array(rows), rig = new Float32Array(rows);
  for (let x = 0; x < cols; x++) {
    let a = 0, c = 0;
    for (let y = 0; y < ring; y++) {
      a += B[y * cols + x];
      c += B[(rows - 1 - y) * cols + x];
    }
    top[x] = a / ring;
    bot[x] = c / ring;
  }
  for (let y = 0; y < rows; y++) {
    let a = 0, c = 0;
    for (let x = 0; x < ring; x++) {
      a += B[y * cols + x];
      c += B[y * cols + cols - 1 - x];
    }
    lef[y] = a / ring;
    rig[y] = c / ring;
  }
  let hp = 0, m = 0, count = 0;
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      if (x >= ring && x < cols - ring && y >= ring && y < rows - ring) continue;
      const i = y * cols + x;
      hp += Math.abs(L[i] - B[i]);
      m += B[i];
      count++;
    }
  hp /= count;
  m /= count;
  const wiggle = (A: Float32Array) => { // the variation beyond one rise and fall
    let t = 0, mx = -1, mn = 2;
    for (let i = 0; i < A.length; i++) {
      if (i) t += Math.abs(A[i] - A[i - 1]);
      mx = Math.max(mx, A[i]);
      mn = Math.min(mn, A[i]);
    }
    return t - (mx - mn);
  };
  const ex = wiggle(top) + wiggle(bot) + wiggle(lef) + wiggle(rig);
  // plain: little texture in the ring; and the ground light, or black, or (a dark backdrop) a ring with hardly any
  // wiggle, so dark hair that reaches the frame's edge is not taken for ground
  const k = clamp01((0.035 - hp) / 0.015) * Math.max(clamp01((m - 0.25) / 0.15), clamp01((0.12 - m) / 0.05), clamp01((0.8 - ex) / 0.2));
  if (!(k > 0)) return out;
  const c00 = top[0], c10 = top[cols - 1], c01 = bot[0], c11 = bot[cols - 1], Dg = new Float32Array(n);
  for (let y = 0; y < rows; y++) {
    const v = y / (rows - 1);
    for (let x = 0; x < cols; x++) {
      const u = x / (cols - 1), i = y * cols + x;
      const g = (1 - v) * top[x] + v * bot[x] + (1 - u) * lef[y] + u * rig[y] - ((1 - u) * (1 - v) * c00 + u * (1 - v) * c10 + (1 - u) * v * c01 + u * v * c11);
      Dg[i] = Math.abs(B[i] - g);
    }
  }
  const sorted = Dg.slice().sort(), t97 = Math.max(0.1, sorted[Math.floor(n * 0.97)]), M = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = clamp01((Dg[i] / t97 - 0.18) / 0.3);
    M[i] = t * t * (3 - 2 * t);
  }
  // holes (a highlight as light as the ground) are subject too: whatever the border can't reach through ground
  const seen = new Uint8Array(n), stack: number[] = [];
  for (let x = 0; x < cols; x++) stack.push(x, (rows - 1) * cols + x);
  for (let y = 0; y < rows; y++) stack.push(y * cols, y * cols + cols - 1);
  while (stack.length) {
    const i = stack.pop()!;
    if (seen[i] || M[i] >= 0.5) continue;
    seen[i] = 1;
    const x = i % cols, y = (i / cols) | 0;
    if (x > 0) stack.push(i - 1);
    if (x < cols - 1) stack.push(i + 1);
    if (y > 0) stack.push(i - cols);
    if (y < rows - 1) stack.push(i + cols);
  }
  const h = new Float64Array(256);
  let total = 0;
  for (let i = 0; i < n; i++) {
    if (!seen[i] && M[i] < 0.5) M[i] = 1;
    h[Math.min(255, (L[i] * 255) | 0)] += M[i];
    total += M[i];
  }
  let a = 0, b = 255, c = 0;
  for (; a < 255 && (c += h[a]) < total * 0.03; ) a++;
  c = 0;
  for (; b > 0 && (c += h[b]) < total * 0.03; ) b--;
  const lo = a / 255, span = Math.max(0.12, (b - a) / 255);
  for (let i = 0; i < n; i++) {
    const tl = clamp01((clamp01((L[i] - lo) / span) - 0.5) * tone.contrast + 0.5 + tone.light), dk = M[i] * (0.6 + 0.4 * (tone.invert ? tl : 1 - tl));
    out[i] += (dk - out[i]) * k;
  }
  return out;
}

/** A sliver: blunt ends, full width through its middle, as a closed polygon. */
function spindle(cx: number, cy: number, ux: number, uy: number, l: number, w: number, k = 1): Float32Array {
  const hx = (ux * l) / 2, hy = (uy * l) / 2, nx = (-uy * w) / 2, ny = (ux * w) / 2, e = 0.35;
  return Float32Array.from([
    cx - hx - nx * e, cy - hy - ny * e, cx - hx * 0.45 - nx, cy - hy * 0.45 - ny, cx + hx * 0.45 - nx, cy + hy * 0.45 - ny, cx + hx - nx * e, cy + hy - ny * e,
    cx + hx + nx * e, cy + hy + ny * e, cx + hx * 0.45 + nx, cy + hy * 0.45 + ny, cx - hx * 0.45 + nx, cy - hy * 0.45 + ny, cx - hx + nx * e, cy - hy + ny * e,
  ].map((v) => v * k));
}

/** A quadratic Bézier from (x0, y0) by (cx, cy) to (x1, y1), its points after the first pushed onto `out`. */
function quad(out: number[], x0: number, y0: number, cx: number, cy: number, x1: number, y1: number, steps = 6) {
  for (let s = 1; s <= steps; s++) {
    const t = s / steps, u = 1 - t;
    out.push(u * u * x0 + 2 * u * t * cx + t * t * x1, u * u * y0 + 2 * u * t * cy + t * t * y1);
  }
}

const mixRgb = (a: Rgb, b: Rgb, t: number): Rgb => [0, 1, 2].map((c) => Math.round(a[c] + (b[c] - a[c]) * t)) as unknown as Rgb;

/**
 * A haze pass: slivers on a canvas q times smaller than the frame (in its pixels), in six buckets of opacity, laid over
 * the picture enlarged soft at `alpha` at Depth ½, scaled with Depth up to 1 (drawn, so a drag of Depth only redraws).
 */
type Haze = { q: number; alpha: number; buckets: Float32Array[][] };
/** Iron filings' layout over the full render: the haze passes, the field's eight buckets, the pole field, the pile's sheen and the bristles, in the full render's pixels. */
type Layout = {
  haze: Haze[];
  field: Float32Array[][];
  poles: { cols: number; rows: number; field: Float32Array } | null;
  sheen: Float32Array[][];
  bristles: Float32Array[][];
  glints: number[];
  glintWidth: number;
};

/** What the fields hang on: the tone, and the seed for the slow sweep where the picture is calm. */
type FieldLook = { contrast: number; light: number; invert: boolean; seed: number };
/** What the slivers hang on besides the fields. Not Depth, which only sets the haze's opacity. */
type Look = FieldLook & { amount: number; length: number; bristles: number; W: number; H: number };
/** The fields on the grid the slivers are laid out by: the darkness, blurred a little (Db) and wide (Fw), and the slivers' direction (UX, UY) and how sure it is (CO). */
type Fields = { D: Float32Array; Db: Float32Array; Fw: Float32Array; UX: Float32Array; UY: Float32Array; CO: Float32Array };

const ROWS = 360;

/** The fields for a grid cols × ROWS of the picture: kept apart from the slivers, so a drag of Amount, Length or Bristles lays out the slivers alone. */
function fieldsOf(raw: Uint8Array, cols: number, look: FieldLook): Fields {
  const rows = ROWS, n = cols * rows, T = toned(fieldOf(raw, cols, rows), look.contrast, look.light), D = darkness(raw, T, cols, rows, look);
  const Ds = blur(D, cols, rows, 1), Db = blur(blur(D, cols, rows, 2), cols, rows, 2), Fw = blur(blur(blur(D, cols, rows, 18), cols, rows, 18), cols, rows, 18);
  // the structure tensor at two scales: the near one follows the forms, the wide one gives the open field a gentle sweep
  const A = new Float32Array(n), B = new Float32Array(n), C = new Float32Array(n);
  for (let y = 0, k = 0; y < rows; y++)
    for (let i = 0; i < cols; i++, k++) {
      const gx = Ds[k + (i < cols - 1 ? 1 : 0)] - Ds[k - (i > 0 ? 1 : 0)], gy = Ds[k + (y < rows - 1 ? cols : 0)] - Ds[k - (y > 0 ? cols : 0)];
      A[k] = gx * gx;
      B[k] = gx * gy;
      C[k] = gy * gy;
    }
  const b3 = (g: Float32Array, r: number) => blur(blur(blur(g, cols, rows, r), cols, rows, r), cols, rows, r);
  const a1 = b3(A, 3), bb1 = b3(B, 3), c1 = b3(C, 3), a2 = b3(A, 20), bb2 = b3(B, 20), c2 = b3(C, 20);
  const UX = new Float32Array(n), UY = new Float32Array(n), CO = new Float32Array(n);
  let mE = 0;
  for (let k = 0; k < n; k++) mE += a2[k] + c2[k];
  mE = mE / n + 1e-9;
  const nr = mulberry32(look.seed * 7 + 3), nox = nr() * 60, noy = nr() * 60, nf = 4 / rows; // where the picture is calm, a slow random sweep, not a ruled grain
  for (let k = 0; k < n; k++) {
    const ph = valueNoise((k % cols) * nf + nox, ((k / cols) | 0) * nf + noy) * 12.566, cp = Math.cos(ph), sp0 = Math.sin(ph), e0 = 0.05 * mE;
    const a = a1[k] + 1.5 * a2[k] + e0 * cp * cp, b = bb1[k] + 1.5 * bb2[k] + e0 * cp * sp0, c = c1[k] + 1.5 * c2[k] + e0 * sp0 * sp0, th = 0.5 * Math.atan2(2 * b, a - c);
    UX[k] = -Math.sin(th);
    UY[k] = Math.cos(th);
    CO[k] = Math.sqrt((a - c) ** 2 + 4 * b * b) / (a + c + 1e-9);
  }
  return { D, Db, Fw, UX, UY, CO };
}

async function layOut({ D, Db, Fw, UX, UY, CO }: Fields, cols: number, look: Look, step: (progress: number) => Promise<void>): Promise<Layout> {
  const { W, H } = look, rows = ROWS, n = cols * rows, gs = H / rows;
  await step(0.25);
  const at = (G: Float32Array, px: number, py: number) => bilinear(G, cols, rows, px / gs, py / gs);
  const dirAt = (px: number, py: number, ox: number, oy: number): [number, number] => { // the field there, turned to agree with the way the chain came
    const fx = Math.min(cols - 1, Math.max(0, px / gs - 0.5)), fy = Math.min(rows - 1, Math.max(0, py / gs - 0.5)), i = fx | 0, j = fy | 0, u = fx - i, v = fy - j, i1 = Math.min(cols - 1, i + 1), j1 = Math.min(rows - 1, j + 1);
    let vx = 0, vy = 0;
    const one = (q: number, w: number) => {
      const s = UX[q] * ox + UY[q] * oy < 0 ? -w : w;
      vx += UX[q] * s;
      vy += UY[q] * s;
    };
    one(j * cols + i, (1 - u) * (1 - v));
    one(j * cols + i1, u * (1 - v));
    one(j1 * cols + i, (1 - u) * v);
    one(j1 * cols + i1, u * v);
    const m = Math.hypot(vx, vy) || 1;
    return [vx / m, vy / m];
  };
  const r = mulberry32(look.seed * 131 + 17), P = bluePoints(), NP = P.length / 2, Lm = look.length;
  // How dark a pole is: never lighter than 0.97 − 0.3 × Bristles, and only the darkest (2 + 28 × Bristles)% of the
  // picture, capped at 0.97 so a mostly black picture still gets its blackest part as poles. Over Bristles 0..0.3 the
  // piles grow from the deepest point of each dark mass outwards (a chamfer distance inside it), so the first step of
  // the slider adds a speck, not a blob.
  const bri = look.bristles, pa = bri <= 0 ? 0 : smooth(0, 0.3, bri);
  let thr = 0.97 - 0.3 * bri;
  {
    const h = new Uint32Array(256);
    for (let k = 0; k < n; k++) h[Math.min(255, (Db[k] * 255) | 0)]++;
    let c = 0, q = 255;
    for (const want = n * (0.02 + 0.28 * bri); q > 0 && (c += h[q]) < want; ) q--;
    thr = Math.min(0.97, Math.max(thr, q / 255 + 0.02));
  }
  const Pm = new Float32Array(n);
  let anyPole = false;
  if (pa > 0) {
    for (let k = 0; k < n; k++) Pm[k] = clamp01((Db[k] - thr) / 0.12 + 0.5);
    if (pa < 1) {
      const E = new Float32Array(n), BIG = 1e9; // chamfer distance (3-4) to the outside of the masses, two passes
      for (let k = 0; k < n; k++) E[k] = Pm[k] > 0.5 ? BIG : 0;
      for (let y = 0, k = 0; y < rows; y++)
        for (let i = 0; i < cols; i++, k++)
          if (E[k]) {
            let v = E[k];
            if (i > 0) v = Math.min(v, E[k - 1] + 3);
            if (y > 0) {
              v = Math.min(v, E[k - cols] + 3);
              if (i > 0) v = Math.min(v, E[k - cols - 1] + 4);
              if (i < cols - 1) v = Math.min(v, E[k - cols + 1] + 4);
            }
            E[k] = i === 0 || y === 0 || i === cols - 1 || y === rows - 1 ? Math.min(v, 3) : v;
          }
      let em = 0;
      for (let y = rows - 1, k = n - 1; y >= 0; y--)
        for (let i = cols - 1; i >= 0; i--, k--)
          if (E[k]) {
            let v = E[k];
            if (i < cols - 1) v = Math.min(v, E[k + 1] + 3);
            if (y < rows - 1) {
              v = Math.min(v, E[k + cols] + 3);
              if (i < cols - 1) v = Math.min(v, E[k + cols + 1] + 4);
              if (i > 0) v = Math.min(v, E[k + cols - 1] + 4);
            }
            E[k] = v;
            if (v > em) em = v;
          }
      const lv = (1 - pa) * em;
      for (let k = 0; k < n; k++) Pm[k] = Math.min(Pm[k], clamp01((E[k] - lv) / 3 + 0.5));
    }
    for (let k = 0; k < n; k++)
      if (Pm[k] > 0.5) {
        anyPole = true;
        break;
      }
  }
  const poleAt = (px: number, py: number) => anyPole && at(Pm, px, py) > 0.5; // no bristles: the dark is all loose filings
  // every blue-noise point of the tile repeated at spacing sp, its rank 0..1: kept below a density, even at any density
  const scatter = (sp: number, ox: number, oy: number, fn: (px: number, py: number, rank: number) => void) => {
    const ts = TILE * sp, nx = Math.ceil(W / ts) + 1, ny = Math.ceil(H / ts) + 1;
    for (let ty = 0; ty < ny; ty++)
      for (let tx = 0; tx < nx; tx++)
        for (let q = 0; q < NP; q++) {
          const px = ((P[q * 2] + ox) % TILE) * sp + tx * ts - sp, py = ((P[q * 2 + 1] + oy) % TILE) * sp + ty * ts - sp;
          if (px < -sp || py < -sp || px > W + sp || py > H + sp) continue;
          fn(px, py, q / NP);
        }
  };
  const buckets = (count: number) => Array.from({ length: count }, () => [] as Float32Array[]);
  await step(0.4);
  // 1. the haze: filings deeper in the oil, out of focus, drawn small and enlarged soft; laid out at any Depth
  const haze: Haze[] = [];
  for (const [q, hsp, hl, ha, oo] of [[6, 0.028, 0.032, 0.34, 37], [2.5, 0.024, 0.017, 0.16, 91]]) {
      const hb = buckets(6);
      scatter(H * hsp, oo, oo * 1.7, (px, py, rank) => {
        const f = at(Fw, px, py), d = at(D, px, py);
        if (rank > 0.4 + 0.6 * Math.min(1, 0.5 * d + 1.4 * f)) return;
        const ang = Math.atan2(at(UY, px, py), at(UX, px, py)) + (r() - 0.5) * 1.1, l = H * hl * Lm * (0.5 + 0.9 * r());
        hb[Math.min(5, (r() * 6) | 0)].push(spindle(px, py, Math.cos(ang), Math.sin(ang), l, H * 0.0045, 1 / q));
      });
      haze.push({ q, alpha: ha, buckets: hb });
  }
  await step(0.55);
  // 2. the field: chains of slivers along the contours, crowding with the dark and round the dark masses
  const NB = 8, field = buckets(NB), sp = H * (0.027 - 0.015 * look.amount);
  scatter(sp, 0, 0, (px, py, rank) => {
    const d = at(D, px, py), f = at(Fw, px, py), dens = 0.14 + 0.86 * Math.min(1, 0.85 * d ** 1.2 + 1.6 * f * f);
    if (rank > dens || poleAt(px, py)) return;
    const co = at(CO, px, py), str = Math.min(1, 0.6 * d + 0.9 * f), links = 1 + Math.floor(r() * (1.2 + 2.6 * str)), al = Math.min(1, 0.36 + 0.6 * Math.min(1, d * 1.1 + 0.6 * f));
    let [ux, uy] = dirAt(px, py, 1, 0);
    if (r() < 0.5) {
      ux = -ux;
      uy = -uy;
    }
    let cx = px, cy = py;
    for (let c = 0; c < links; c++) {
      const l = H * 0.019 * Lm * (0.6 + 0.8 * r()) * (0.85 + 0.5 * d), w = H * 0.0027 * (0.75 + 0.5 * r()) * (0.9 + 0.35 * d), jit = (r() - 0.5) * (0.3 + 0.9 * (1 - co));
      [ux, uy] = dirAt(cx + ux * l * 0.5, cy + uy * l * 0.5, ux, uy);
      const ca = Math.cos(jit), sa = Math.sin(jit), vx = ux * ca - uy * sa, vy = ux * sa + uy * ca, mx = cx + vx * l * 0.5, my = cy + vy * l * 0.5;
      if (poleAt(mx, my)) break;
      field[Math.min(NB - 1, (al * (0.55 + 0.6 * r()) * NB) | 0)].push(spindle(mx, my, vx, vy, l, w));
      const gap = l * (0.08 + 0.5 * r()), side = (r() - 0.5) * w * 1.4;
      cx += vx * (l + gap) - vy * side;
      cy += vy * (l + gap) + vx * side;
    }
  });
  await step(0.8);
  const sheen = buckets(3), bristles = buckets(4), glints: number[] = [];
  if (anyPole) {
    // the pile has a little sheen: short paler slivers here and there inside it, standing out of the mass
    scatter(H * 0.011, 23, 5, (px, py, rank) => {
      if (rank > 0.55 || at(Pm, px, py) < 0.9) return;
      const e = gs * 3, gx = at(Fw, px + e, py) - at(Fw, px - e, py), gy = at(Fw, px, py + e) - at(Fw, px, py - e), a = (Math.hypot(gx, gy) > 1e-5 ? Math.atan2(-gy, -gx) : 0) + (r() - 0.5) * 1.2;
      const bucket = sheen[(r() * 3) | 0];
      bucket.push(spindle(px, py, Math.cos(a), Math.sin(a), H * 0.016 * Lm * (0.5 + r()), H * 0.0022));
    });
    // bristles: spikes rooted just inside the rim, standing straight out of the mass, longest where the mass is thin or a tip
    const reach = H * 0.02;
    scatter(H * 0.0044, 11, 53, (px, py) => {
      if (at(Pm, px, py) < 0.5) return;
      const e = gs * 1.5, gx = at(Pm, px + e, py) - at(Pm, px - e, py), gy = at(Pm, px, py + e) - at(Pm, px, py - e), gm = Math.hypot(gx, gy);
      if (gm < 1e-4) return; // inside the pile, away from its rim
      const ox = -gx / gm, oy = -gy / gm; // out of the dark
      if (at(Pm, px + ox * reach, py + oy * reach) >= 0.5) return; // too deep inside to reach out
      const tip = clamp01((1 - at(Fw, px, py)) * 1.4 - 0.1), l = H * (0.02 + 0.075 * look.bristles) * Lm * (0.3 + 0.7 * r() ** 0.55) * (0.8 + 0.45 * tip);
      const jit = (r() - 0.5) * 0.55, ca = Math.cos(jit), sa = Math.sin(jit), ux = ox * ca - oy * sa, uy = ox * sa + oy * ca, w = H * 0.0076 * (0.6 + 0.7 * r());
      const bx = px - ux * l * 0.25, by = py - uy * l * 0.25, tx = bx + ux * l, ty = by + uy * l, nx = (-uy * w) / 2, ny = (ux * w) / 2, bucket = bristles[Math.min(3, (r() * 4) | 0)];
      const spike = [bx + nx, by + ny];
      quad(spike, bx + nx, by + ny, bx + ux * l * 0.55 + nx * 0.45, by + uy * l * 0.55 + ny * 0.45, tx, ty);
      quad(spike, tx, ty, bx + ux * l * 0.55 - nx * 0.45, by + uy * l * 0.55 - ny * 0.45, bx - nx, by - ny);
      bucket.push(Float32Array.from(spike));
      if (r() < 0.1 && at(Pm, bx + ux * l * 0.45, by + uy * l * 0.45) < 0.3) glints.push(bx + ux * l * 0.35 + nx * 0.5, by + uy * l * 0.35 + ny * 0.5, bx + ux * l * 0.8 + nx * 0.15, by + uy * l * 0.8 + ny * 0.15);
    });
  }
  return { haze, field, poles: anyPole ? { cols, rows, field: Pm } : null, sheen, bristles, glints, glintWidth: Math.max(0.5, H * 0.0011) };
}

const fieldsKept: Kept<Fields> = new WeakMap();
const kept: Kept<Layout> = new WeakMap();

/**
 * Iron filings' layout for a layer, over the full render's frame, kept while the picture and settings stay; worked out
 * between checkpoints. Its fields are kept apart, by the tone and the seed.
 */
export async function filingsLayout(gpu: Gpu, input: Pick<EffectInput, "source" | "full" | "tone" | "values" | "seed" | "checkpoint">): Promise<Layout> {
  const { width: W, height: H } = input.full, { values } = input, tone = steadyTone(input.tone), cols = Math.max(8, Math.round((ROWS * W) / H)), raw = readGrid(gpu, input.source, cols, ROWS);
  const fieldLook: FieldLook = { contrast: tone.contrast, light: tone.light, invert: tone.invert, seed: input.seed };
  const look: Look = { ...fieldLook, amount: num(values, "amount"), length: num(values, "length"), bristles: num(values, "bristles"), W, H };
  return keptLaidOut(kept, raw, JSON.stringify(look), () => layOut(keptFor(fieldsKept, raw, JSON.stringify(fieldLook), () => fieldsOf(raw, cols, fieldLook)), cols, look, input.checkpoint ?? (async () => {})));
}

// Up to four buckets laid over in turn, each its coverage in one colour at its opacity, as his canvas filled them.
const BUCKETS = `
uniform sampler2D u_under;
uniform sampler2D u_c0;
uniform sampler2D u_c1;
uniform sampler2D u_c2;
uniform sampler2D u_c3;
uniform vec4 u_alpha;
uniform vec3 u_colour;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 c = texelFetch(u_under, p, 0).rgb;
  c = mix(c, u_colour, u_alpha.x * texelFetch(u_c0, p, 0).r);
  c = mix(c, u_colour, u_alpha.y * texelFetch(u_c1, p, 0).r);
  c = mix(c, u_colour, u_alpha.z * texelFetch(u_c2, p, 0).r);
  c = mix(c, u_colour, u_alpha.w * texelFetch(u_c3, p, 0).r);
  o_col = vec4(c, 1.0);
}`;

// A haze canvas's opacity: its buckets laid over in turn on a clear canvas.
const HAZE_ADD = `
uniform sampler2D u_under;
uniform sampler2D u_cov;
uniform float u_alpha;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  float a = texelFetch(u_under, p, 0).r;
  o_col = vec4(1.0 - (1.0 - a) * (1.0 - u_alpha * texelFetch(u_cov, p, 0).r), 0.0, 0.0, 1.0);
}`;

// A haze canvas enlarged soft over the picture, or the pole field cut at its middle with an edge a pixel soft.
const OVER = `${FIELDS_GLSL}
uniform sampler2D u_under;
uniform sampler2D u_field;
uniform vec2 u_full;
uniform vec2 u_span; // the full render's pixels the field's grid spans
uniform bool u_cut;
uniform float u_alpha;
uniform vec3 u_colour;
void main() {
  vec3 c = texelFetch(u_under, ivec2(gl_FragCoord.xy), 0).rgb;
  float a = u_cut ? coverAbove(u_field, 0.5, u_full) : clamp(fieldsAt(u_field, gl_FragCoord.xy * (u_full / u_size) * vec2(textureSize(u_field, 0)) / u_span).r, 0.0, 1.0);
  o_col = vec4(mix(c, u_colour, a * u_alpha), 1.0);
}`;

/** Polygons laid out in the full render's pixels, scaled by k. */
const scaled = (polys: readonly Float32Array[], kx: number, ky: number) =>
  polys.map((p) => {
    const out = new Float32Array(p.length);
    for (let i = 0; i < p.length; i += 2) {
      out[i] = p[i] * kx;
      out[i + 1] = p[i + 1] * ky;
    }
    return out;
  });

/** Buckets of polygons (in pixels of a w × h surface) laid over `under` in one colour at their opacities, four at a time: the new surface, `under` given back. */
function layBuckets(gpu: Gpu, under: Surface, buckets: readonly Float32Array[][], alphas: readonly number[], colour: Rgb): Surface {
  const { width: w, height: h } = under;
  for (let b = 0; b < buckets.length; b += 4) {
    const covs = [0, 1, 2, 3].map((i) => (buckets[b + i]?.length ? gpu.coverage(w, h, buckets[b + i], buckets[b + i].length) : null));
    if (covs.every((c) => !c)) continue;
    const out = gpu.target(w, h), any = covs.find(Boolean)!;
    gpu.draw(BUCKETS, out, {
      u_under: under, u_c0: covs[0] ?? any, u_c1: covs[1] ?? any, u_c2: covs[2] ?? any, u_c3: covs[3] ?? any,
      u_alpha: [0, 1, 2, 3].map((i) => (covs[i] ? alphas[b + i] : 0)), u_colour: colour.map((v) => v / 255),
    });
    gpu.release(under, ...covs);
    under = out;
  }
  return under;
}

const filings: Effect = {
  shaders: [PAPER, BUCKETS, HAZE_ADD, OVER],
  async render(gpu, input) {
    const { size, full, colours } = input, plan = await filingsLayout(gpu, input), kx = size.width / full.width, ky = size.height / full.height, ink = colours.ink, depth = num(input.values, "haze");
    let out = gpu.target(size.width, size.height);
    gpu.draw(PAPER, out, { u_paper: colours.paper.map((v) => v / 255) });
    for (const pass of depth > 0 ? plan.haze : []) { // the haze canvas at its own size, the same for a draft and the full render
      const hw = Math.ceil(full.width / pass.q), hh = Math.ceil(full.height / pass.q);
      let opacity = gpu.target(hw, hh);
      gpu.draw(PAPER, opacity, { u_paper: [0, 0, 0] });
      pass.buckets.forEach((polys, i) => {
        if (!polys.length) return;
        const cov = gpu.coverage(hw, hh, polys, polys.length), next = gpu.target(hw, hh);
        gpu.draw(HAZE_ADD, next, { u_under: opacity, u_cov: cov, u_alpha: (i + 0.5) / pass.buckets.length });
        gpu.release(opacity, cov);
        opacity = next;
      });
      const next = gpu.target(size.width, size.height);
      gpu.draw(OVER, next, { u_under: out, u_field: opacity, u_full: [full.width, full.height], u_span: [hw * pass.q, hh * pass.q], u_cut: false, u_alpha: Math.min(1, pass.alpha * depth * 2), u_colour: ink.map((v) => v / 255) });
      gpu.release(out, opacity);
      out = next;
    }
    out = layBuckets(gpu, out, plan.field.map((b) => scaled(b, kx, ky)), plan.field.map((_, i) => (i + 0.5) / plan.field.length), ink);
    if (plan.poles) {
      const field = gpu.uploadKept(plan.poles.cols, plan.poles.rows, "r32f", plan.poles.field), next = gpu.target(size.width, size.height);
      gpu.draw(OVER, next, { u_under: out, u_field: field, u_full: [full.width, full.height], u_span: [full.width, full.height], u_cut: true, u_alpha: 1, u_colour: ink.map((v) => v / 255) });
      gpu.release(out, field);
      out = layBuckets(gpu, next, plan.sheen.map((b) => scaled(b, kx, ky)), [0.04, 0.07, 0.1], mixRgb(ink, [200, 205, 198], 0.45));
      out = layBuckets(gpu, out, plan.bristles.map((b) => scaled(b, kx, ky)), [0.82, 0.88, 0.94, 1], ink);
      if (plan.glints.length) {
        const pen = new Strokes(size, full), glint = mixRgb(ink, [235, 238, 232], 0.5);
        for (let g = 0; g < plan.glints.length; g += 4) pen.segment(plan.glints[g], plan.glints[g + 1], plan.glints[g + 2], plan.glints[g + 3], plan.glintWidth, 0.4, glint);
        gpu.marks(out, "strokes", pen.marks);
      }
    }
    return out;
  },
};

export default filings;
