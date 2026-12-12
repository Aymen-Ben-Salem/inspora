import type { Rgb } from "../engine/colour";
import { choice, type Effect, num } from "../engine/effect";
import { MARK_KINDS } from "../engine/gpu/gpu";
import { resize, SHADERS as PASSES } from "../engine/gpu/passes";
import { blur, blur3, smooth, steadyTone, tunedColours } from "../engine/grid";
import { type Kept, keptFor } from "../engine/helpers/kept";
import { LINEAR, oklab, unlab } from "../engine/helpers/oklab";
import { envelope, INF } from "../engine/helpers/distance";
import { quantise } from "../engine/helpers/quantise";
import { readGrid } from "../engine/helpers/read";
import { ghash, mulberry32 } from "../engine/random";

// Sequin: the picture sewn in sequins, faceted octagons in rows that run round its shape (rings inside an outline, as a
// sequin artist fills a shape from its edge in), each lapping the one before it on its thread, the facet turned most to
// the light near white, a fine glitter and a soft shadow on the ones beneath. Ported from his `drawSequin` as his Nov 29
// fix left it (effects.js at dd71277), with our own defaults. On the CPU, on a grid of cells a quarter of a sequin
// across: a plain backdrop grown in from the frame's edge, the rows as level lines of the distance to the edges of the
// shapes, a sequin every step along each, the picture's colours quantised and voted among neighbours (Simplify), then
// matched to a card of sequin colours or a metal. His sequins are drawn on a 2D canvas, one per colour and turn, and
// gathered into one atlas; each is laid with its thread and hole in a single draw, so the next one covers them.

/** One sequin colour in his card: its sRGB, its OKLab, how iridescent it is (AB), and whether it is a pale pink or peach. */
type CardColour = readonly [rgb: Rgb, lab: readonly [number, number, number], iri: number, peach: boolean];

const hex = (h: string): Rgb => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const labOfRgb = (c: ArrayLike<number>) => oklab(LINEAR[c[0] | 0], LINEAR[c[1] | 0], LINEAR[c[2] | 0]);

/** His card of sequin colours: reds, maroons, golds, ivory, silver, black and greens, and the rest of a haberdasher's card. */
const CARD: readonly CardColour[] = (
  [
    ["#c42a2a", 0], ["#5e1c1c", 0], ["#6a3a24", 0], ["#d8562c", 0], ["#c9953c", 0], ["#c8ad84", 0], ["#dcb032", 0], ["#f2d84a", 0], ["#b6c25a", 0.35], ["#3a6a24", 0], ["#6e8a2e", 0], ["#9ed6c4", 0.3],
    ["#ece6d4", 0], ["#a9a9ab", 0], ["#232323", 0], ["#36383d", 0], ["#5c5f66", 0], ["#cfd0d4", 0.15], ["#f0a8bc", 0, true], ["#f2b483", 0, true], ["#2a56b8", 0], ["#1c2856", 0], ["#7ab0de", 0], ["#5a3292", 0], ["#b49ad8", 0.2], ["#1d7c7c", 0], ["#f4f4f4", 0.6],
  ] as const
).map(([h, iri, peach]) => {
  const rgb = hex(h);
  return [rgb, labOfRgb(rgb), iri, Boolean(peach)] as const;
});
const GOLD: readonly Rgb[] = [[96, 64, 20], [206, 158, 62], [252, 226, 150]];
const SILVER: readonly Rgb[] = [[62, 64, 68], [162, 164, 168], [240, 241, 244]];
const mix = (a: ArrayLike<number>, b: ArrayLike<number>, t: number): [number, number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const ramp = (R3: readonly Rgb[], t: number) => (t < 0.5 ? mix(R3[0], R3[1], t * 2) : mix(R3[1], R3[2], t * 2 - 1));
/** A colour as a canvas takes it, his `hexOf`: each channel rounded into 0..255. */
const css = (c: ArrayLike<number>) => `rgb(${[0, 1, 2].map((q) => Math.round(Math.max(0, Math.min(255, c[q])))).join(",")})`;
const bytes = (c: ArrayLike<number>) => [0, 1, 2].map((q) => Math.round(Math.max(0, Math.min(255, c[q])))) as [number, number, number];

/** Polylines of the level `t` of a grid (marching squares), in pixels at sx, sy a cell, each rounded once; his `march`. */
export function march(T: ArrayLike<number>, cols: number, rows: number, t: number, sx: number, sy: number, link: Int32Array, px: Float32Array, py: Float32Array, used: number[]): number[][] {
  used.length = 0;
  const put = (id: number, other: number) => {
    if (link[id * 2] < 0) {
      link[id * 2] = other;
      used.push(id);
    } else link[id * 2 + 1] = other;
  };
  const at = (id: number) => {
    // the crossing point on an edge, found once
    if (px[id] === px[id]) return;
    const c = id >> 1, i = c % cols, j = (c / cols) | 0, a = T[c], b = id & 1 ? T[c + cols] : T[c + 1], f = (t - a) / (b - a);
    px[id] = (id & 1 ? i : i + f) * sx;
    py[id] = (id & 1 ? j + f : j) * sy;
  };
  const e = [0, 0, 0, 0];
  const seg = (p: number, q: number) => {
    at(e[p]);
    at(e[q]);
    put(e[p], e[q]);
    put(e[q], e[p]);
  };
  for (let j = 0; j < rows - 1; j++)
    for (let i = 0; i < cols - 1; i++) {
      const c = j * cols + i, A = T[c], B = T[c + 1], C = T[c + cols + 1], D = T[c + cols];
      const m = (A > t ? 8 : 0) | (B > t ? 4 : 0) | (C > t ? 2 : 0) | (D > t ? 1 : 0);
      if (m === 0 || m === 15) continue;
      e[0] = c * 2; // top, right, bottom, left
      e[1] = (c + 1) * 2 + 1;
      e[2] = (c + cols) * 2;
      e[3] = c * 2 + 1;
      const mid = (A + B + C + D) / 4 > t;
      if (m === 1 || m === 14) seg(3, 2);
      else if (m === 2 || m === 13) seg(2, 1);
      else if (m === 3 || m === 12) seg(3, 1);
      else if (m === 4 || m === 11) seg(0, 1);
      else if (m === 6 || m === 9) seg(0, 2);
      else if (m === 7 || m === 8) seg(3, 0);
      else if (m === 5 ? mid : !mid) {
        seg(3, 0);
        seg(1, 2);
      } else {
        seg(0, 1);
        seg(2, 3);
      }
    }
  const out: number[][] = [], seen = new Set<number>();
  const walk = (start: number) => {
    const pts = [px[start], py[start]];
    let prev = -1, cur = start;
    seen.add(start);
    for (;;) {
      const a = link[cur * 2], b = link[cur * 2 + 1], next = a !== prev && !seen.has(a) ? a : b !== prev && b >= 0 && !seen.has(b) ? b : -1;
      if (next < 0) {
        if ((a === start || b === start) && pts.length > 4) pts.push(pts[0], pts[1]);
        break;
      }
      pts.push(px[next], py[next]);
      seen.add(next);
      prev = cur;
      cur = next;
    }
    const n = pts.length;
    if (n >= 4 && !(pts[0] === pts[n - 2] && pts[1] === pts[n - 1] && n < 18)) out.push(chaikin(pts)); // tiny closed loops are noise
  };
  for (const id of used) if (link[id * 2 + 1] < 0 && !seen.has(id)) walk(id); // open lines first, from an end
  for (const id of used) if (!seen.has(id)) walk(id);
  for (const id of used) link[id * 2] = link[id * 2 + 1] = -1;
  for (const id of seen) px[id] = NaN;
  return out;
}

/** One corner-cutting pass; closed lines stay closed, open ones keep their ends. */
function chaikin(p: number[]): number[] {
  const n = p.length / 2, closed = p[0] === p[p.length - 2] && p[1] === p[p.length - 1], o = closed ? [] : [p[0], p[1]];
  for (let i = 0; i < n - 1; i++) {
    const ax = p[i * 2], ay = p[i * 2 + 1], bx = p[i * 2 + 2], by = p[i * 2 + 3];
    o.push(0.75 * ax + 0.25 * bx, 0.75 * ay + 0.25 * by, 0.25 * ax + 0.75 * bx, 0.25 * ay + 0.75 * by);
  }
  if (closed) o.push(o[0], o[1]);
  else o.push(p[p.length - 2], p[p.length - 1]);
  return o;
}


/** The sequins of a picture: where each sits, its colour, its thread, the order they are sewn in and a backdrop to show. */
export type Sewn = {
  readonly Dm: number;
  readonly X: Float32Array;
  readonly Y: Float32Array;
  /** The sequin before each in its row, or -1. */
  readonly prev: Int32Array;
  /** Each sequin's colour, a number into base. */
  readonly lab: Uint8Array;
  readonly base: readonly (readonly [number, number, number])[];
  /** How iridescent each colour is. */
  readonly iri: readonly number[];
  /** The photo's own backdrop, smoothed, cols × rows RGBA, when it is kept bare; else null. */
  readonly backdrop: Uint8Array | null;
  readonly cols: number;
  readonly rows: number;
};

export type SequinLook = { size: number; colours: number; simplify: number; backdrop: string; finish: string; seed: number };

/**
 * Where the sequins sit, without their colours: their rows and threads, the picture's cells their colours come from
 * (`pixels`, three bytes a cell) and the one nearest each sequin's hole (`near`, -1 for none), and the backdrop.
 */
export type Laid = Pick<Sewn, "Dm" | "prev" | "backdrop" | "cols" | "rows"> & { readonly X: Float64Array; readonly Y: Float64Array; readonly W: number; readonly H: number; readonly pixels: Uint8Array; readonly near: Int32Array };

// His drawSequin up to the drawing, on a W × H frame from a cols × rows grid, comes in two steps, each kept while what
// it hangs on stays: the layout (laidOf: Size, Simplify, Backdrop, the seed), then its colours (colouredOf: Colours,
// Simplify's vote, the finish).

/** His drawSequin's layout: where each sequin sits and the picture's cells its colour is read from. */
export function laidOf(data: Uint8Array, gc: number, gr: number, W: number, H: number, P: Float32Array, s: Omit<SequinLook, "colours" | "finish">): Laid {
  const Dm = Math.max(5, s.size * 0.0037 * H), A = 0.66 * Dm, B = 0.78 * Dm, r = mulberry32(s.seed * 977 + 13);
  const cw = W / gc, ch = H / gr, n = gc * gr;
  const Lb = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) Lb.set(oklab(LINEAR[P[i * 3] | 0], LINEAR[P[i * 3 + 1] | 0], LINEAR[P[i * 3 + 2] | 0]), i * 3);
  const Ls = [0, 1, 2].map((c) => blur3(Float32Array.from({ length: n }, (_, i) => Lb[i * 3 + c]), gc, gr, 1));
  const gap = (a: number, b: number) => Math.hypot(Ls[0][a] - Ls[0][b], Ls[1][a] - Ls[1][b], Ls[2][a] - Ls[2][b]);
  // the backdrop: grown in from the frame's edge over smooth, even colour (a studio sweep, a sky), or the transparent part of a cut-out
  const bg = new Uint8Array(n);
  const ref = new Int32Array(n), q = new Int32Array(n);
  let qt = 0;
  const ring: number[] = [];
  for (let i = 0; i < gc; i++) ring.push(i, (gr - 1) * gc + i);
  for (let j = 1; j < gr - 1; j++) ring.push(j * gc, j * gc + gc - 1);
  let mode = ring[0], mc = -1; // the backdrop's colour: the commonest along the frame's edge
  for (let a = 0; a < ring.length; a += 3) {
    let c = 0;
    for (let b = 0; b < ring.length; b += 3) if (gap(ring[a], ring[b]) < 0.05) c++;
    if (c > mc) {
      mc = c;
      mode = ring[a];
    }
  }
  let seeds = 0;
  for (const k of ring)
    if (!bg[k] && (data[k * 4 + 3] < 128 || gap(k, mode) < 0.1)) {
      bg[k] = 1;
      ref[k] = k;
      q[qt++] = k;
      seeds++;
    }
  const around = (k: number, out: number[]) => {
    const i = k % gc, j = (k / gc) | 0;
    out[0] = i > 0 ? k - 1 : -1;
    out[1] = i < gc - 1 ? k + 1 : -1;
    out[2] = j > 0 ? k - gc : -1;
    out[3] = j < gr - 1 ? k + gc : -1;
    return out;
  };
  const nb4 = [0, 0, 0, 0];
  for (let qh = 0; qh < qt; qh++) {
    const k = q[qh];
    for (const m of around(k, nb4)) {
      if (m < 0 || bg[m]) continue;
      if (data[m * 4 + 3] < 128 || (gap(m, k) < 0.022 && gap(m, ref[k]) < 0.11)) {
        bg[m] = 1;
        ref[m] = ref[k];
        q[qt++] = m;
      }
    }
  }
  const sm = Math.max(1, Math.round((Dm / cw) * (0.4 + 0.8 * s.simplify))), bf = blur3(Float32Array.from(bg), gc, gr, sm);
  for (let k = 0; k < n; k++) bg[k] = bf[k] > 0.5 ? 1 : 0;
  {
    // a close on the subject: a highlight that mirrors the backdrop (chrome, glass, a white blaze) is not a hole the flood may take
    const rc = Math.max(1, Math.round(gr * 0.012)), dil = blur3(Float32Array.from(bg, (b) => 1 - b), gc, gr, rc).map((u) => (u > 0.04 ? 1 : 0)), ero = blur3(dil, gc, gr, rc);
    for (let k = 0; k < n; k++) if (ero[k] > 0.96) bg[k] = 0;
  }
  let nb = 0;
  for (let k = 0; k < n; k++) {
    if (data[k * 4 + 3] < 128) bg[k] = 1;
    nb += bg[k];
  }
  // a clean backdrop leaves one or a few solid shapes; a busy one (leaves, fur, rock) breaks the subject into crumbs: then none
  const comp = new Int32Array(n).fill(-1), sizes: number[] = [];
  let tot = 0;
  for (let k0 = 0; k0 < n; k0++) {
    if (bg[k0] || comp[k0] >= 0) continue;
    const c = sizes.length;
    let qt2 = 0;
    q[qt2++] = k0;
    comp[k0] = c;
    for (let qh = 0; qh < qt2; qh++)
      for (const m of around(q[qh], nb4))
        if (m >= 0 && !bg[m] && comp[m] < 0) {
          comp[m] = c;
          q[qt2++] = m;
        }
    sizes.push(qt2);
  }
  for (let k = 0; k < n; k++)
    if (comp[k] >= 0 && sizes[comp[k]] < 0.002 * n) {
      bg[k] = 1; // crumbs go to the backdrop
      nb++;
    }
  for (const z2 of sizes) if (z2 >= 0.002 * n) tot += z2;
  const big = Math.max(0, ...sizes), parts = sizes.filter((z2) => z2 >= 0.01 * n).length;
  let edge = 0, weak = 0; // and its outline is a clear step in colour all round, not a fade into texture
  for (let k = 0; k < n; k++) {
    if (bg[k]) continue;
    const i = k % gc, j = (k / gc) | 0;
    let m = -1;
    for (const o of around(k, nb4))
      if (o >= 0 && bg[o]) {
        m = o;
        break;
      }
    if (m < 0) continue;
    edge++;
    const i2 = Math.max(0, Math.min(gc - 1, i + 2 * (i - (m % gc)))), j2 = Math.max(0, Math.min(gr - 1, j + 2 * (j - ((m / gc) | 0)))), k2 = j2 * gc + i2; // a cell further in, past the soft edge
    if (Math.hypot(Lb[k2 * 3] - Lb[ref[m] * 3], Lb[k2 * 3 + 1] - Lb[ref[m] * 3 + 1], Lb[k2 * 3 + 2] - Lb[ref[m] * 3 + 2]) < 0.07) weak++;
  }
  // the subject may touch the frame anywhere: a backdrop needs only one flat colour holding most of the frame's edge
  const hasBg = nb > 0.15 * n && nb < 0.95 * n && big > 0.68 * tot && parts <= 4 && weak < 0.25 * edge && seeds > 0.5 * ring.length;
  const plain = hasBg && s.backdrop !== "sequin" && Lb[mode * 3] > 0.42; // a dark backdrop swallows the subject's own darks (hair, feathers): there the whole frame is sewn
  if (!hasBg) bg.fill(0);
  // regions the rows run round: subject and backdrop, or (no backdrop) the picture's broad colour areas
  let id: Uint8Array = bg;
  if (!hasBg) {
    const px = new Uint8Array(n * 3);
    for (let k = 0; k < n * 3; k++) px[k] = P[k];
    id = quantise(px, 4).lab;
    const rr = Math.max(1, Math.round((Dm / cw) * (1 + 2 * s.simplify)));
    for (let it = 0; it < 2; it++) {
      // a majority filter: broad areas, no specks
      const cur = id, F = [0, 1, 2, 3].map((c) => blur3(Float32Array.from(cur, (v) => (v === c ? 1 : 0)), gc, gr, rr)), o = new Uint8Array(n);
      for (let k = 0; k < n; k++) {
        let b = 0;
        for (let c = 1; c < 4; c++) if (F[c][k] > F[b][k]) b = c;
        o[k] = b;
      }
      id = o;
    }
  }
  // distance to the nearest region edge or the frame (exact Euclidean, two 1D passes), in px
  const E = new Float64Array(n), len = Math.max(gc, gr), f = new Float64Array(len), v = new Int32Array(len), z = new Float64Array(len + 1), o1 = new Float64Array(len);
  for (let k = 0; k < n; k++) {
    const i = k % gc, j = (k / gc) | 0;
    E[k] = (i > 0 && id[k - 1] !== id[k]) || (i < gc - 1 && id[k + 1] !== id[k]) || (j > 0 && id[k - gc] !== id[k]) || (j < gr - 1 && id[k + gc] !== id[k]) ? 0 : INF;
  }
  for (let i = 0; i < gc; i++) {
    for (let j = 0; j < gr; j++) f[j] = E[j * gc + i];
    envelope(f, o1, v, z, gr);
    for (let j = 0; j < gr; j++) E[j * gc + i] = o1[j];
  }
  for (let j = 0; j < gr; j++) {
    for (let i = 0; i < gc; i++) f[i] = E[j * gc + i];
    envelope(f, o1, v, z, gc);
    for (let i = 0; i < gc; i++) E[j * gc + i] = o1[i];
  }
  const Df = new Float32Array(n);
  let dmax = 0;
  for (let k = 0; k < n; k++) {
    const i = k % gc, j = (k / gc) | 0, fr = Math.min((i + 0.5) * cw, (gc - i - 0.5) * cw, (j + 0.5) * ch, (gr - j - 0.5) * ch); // rows run along the frame where nothing nearer leads them
    Df[k] = Math.min(E[k] < INF ? (Math.sqrt(E[k]) + 0.5) * cw : INF, plain ? fr + 0.15 * Dm : 2 * fr + 0.5 * B);
    if (Df[k] > dmax) dmax = Df[k];
  }
  const Dfs = blur3(Df, gc, gr, 1);
  // rows: the distance field's level lines every B, sequins every A along each
  const inside = (x: number, y: number) => {
    const k = Math.min(gr - 1, Math.max(0, (y / ch) | 0)) * gc + Math.min(gc - 1, Math.max(0, (x / cw) | 0));
    return !plain || !bg[k];
  };
  const X: number[] = [], Y: number[] = [], prev: number[] = [], ne = n * 2, link = new Int32Array(ne * 2).fill(-1), mpx = new Float32Array(ne).fill(NaN), mpy = new Float32Array(ne), used: number[] = [];
  for (let lv = 0; (lv + 0.5) * B < dmax; lv++) {
    for (const p of march(Dfs, gc, gr, (lv + 0.5) * B, cw, ch, link, mpx, mpy, used)) {
      const m = p.length / 2, closed = p[0] === p[p.length - 2] && p[1] === p[p.length - 1];
      let L = 0;
      for (let i = 1; i < m; i++) L += Math.hypot(p[i * 2] - p[i * 2 - 2], p[i * 2 + 1] - p[i * 2 - 1]);
      if (L < 1.25 * A) {
        // a little loop round a peak: one sequin at its middle
        if (!closed && L < 0.5 * A) continue;
        let sx = 0, sy = 0;
        for (let i = 0; i < m; i++) {
          sx += p[i * 2];
          sy += p[i * 2 + 1];
        }
        sx = sx / m + cw / 2;
        sy = sy / m + ch / 2;
        if (inside(sx, sy)) {
          X.push(sx);
          Y.push(sy);
          prev.push(-1);
        }
        continue;
      }
      const cnt = closed ? Math.max(2, Math.round(L / A)) : Math.max(1, Math.floor(L / A) + 1), st = closed ? L / cnt : L / Math.max(1, cnt - 1 + 0.6);
      let at = closed ? r() * st : 0.3 * st, run = 0, last = -1, first = -1;
      for (let i = 1; i < m && run < cnt; i++) {
        const ax = p[i * 2 - 2], ay = p[i * 2 - 1], bx = p[i * 2], by = p[i * 2 + 1], sl = Math.hypot(bx - ax, by - ay);
        while (at <= sl && run < cnt) {
          const t = at / (sl || 1), px2 = ax + (bx - ax) * t + cw / 2 + (r() - 0.5) * 0.16 * Dm, py2 = ay + (by - ay) * t + ch / 2 + (r() - 0.5) * 0.16 * Dm;
          if (inside(px2, py2)) {
            X.push(px2);
            Y.push(py2);
            prev.push(last);
            last = X.length - 1;
            if (first < 0) first = last;
          } else last = -1;
          at += st;
          run++;
        }
        at -= sl;
      }
      if (closed && first >= 0 && last >= 0 && last !== first && prev[first] < 0 && Math.hypot(X[first] - X[last], Y[first] - Y[last]) < 1.5 * A) prev[first] = last; // the ring closes on its thread
    }
  }
  // what the rows left bare (a ridge between two shapes): filled with loose sequins
  const cov = new Uint8Array(n);
  const stamp = (sx: number, sy: number, rad: number) => {
    const i0 = Math.max(0, Math.floor((sx - rad) / cw)), i1 = Math.min(gc - 1, Math.floor((sx + rad) / cw)), j0 = Math.max(0, Math.floor((sy - rad) / ch)), j1 = Math.min(gr - 1, Math.floor((sy + rad) / ch));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (((i + 0.5) * cw - sx) ** 2 + ((j + 0.5) * ch - sy) ** 2 <= rad * rad) cov[j * gc + i] = 1;
  };
  for (let i = 0; i < X.length; i++) stamp(X[i], Y[i], 0.5 * Dm);
  for (let k = 0; k < n; k++)
    if (!cov[k] && !(plain && bg[k])) {
      const sx = ((k % gc) + 0.5) * cw, sy = (((k / gc) | 0) + 0.5) * ch;
      X.push(sx);
      Y.push(sy);
      prev.push(-1);
      stamp(sx, sy, 0.5 * Dm);
    }
  const N = X.length;
  // each sequin's colour: the picture's colours quantised cell by cell (on a plain backdrop, the subject's cells only), the
  // sequin taking the colour at its hole, then a majority among its neighbours (Simplify)
  const sub: number[] = [], cellOf = new Int32Array(n).fill(-1);
  const far = plain ? blur(Float32Array.from(bg), gc, gr, 2) : null; // on a plain backdrop, the subject's edge cells hold some backdrop: colours come from further in
  let bl = [0, 0, 0], nbl = 0;
  if (far)
    for (let k = 0; k < n; k++)
      if (bg[k] && far[k] > 0.999) {
        bl[0] += Lb[k * 3];
        bl[1] += Lb[k * 3 + 1];
        bl[2] += Lb[k * 3 + 2];
        nbl++;
      }
  bl = bl.map((u) => u / (nbl || 1));
  const halo = (k: number) => far![k] > 0 && Math.hypot(Lb[k * 3] - bl[0], Lb[k * 3 + 1] - bl[1], Lb[k * 3 + 2] - bl[2]) < 0.3; // half backdrop, half subject
  for (let k = 0; k < n; k++)
    if (!(plain && (bg[k] || halo(k)))) {
      cellOf[k] = sub.length;
      sub.push(k);
    }
  if (!sub.length)
    for (let k = 0; k < n; k++)
      if (!(plain && bg[k])) {
        cellOf[k] = sub.length;
        sub.push(k);
      }
  const pixels = new Uint8Array(sub.length * 3), near = new Int32Array(N);
  sub.forEach((k, i) => {
    pixels[i * 3] = P[k * 3];
    pixels[i * 3 + 1] = P[k * 3 + 1];
    pixels[i * 3 + 2] = P[k * 3 + 2];
  });
  for (let i = 0; i < N; i++) {
    const ci = Math.min(gc - 1, Math.max(0, (X[i] / cw) | 0)), cj = Math.min(gr - 1, Math.max(0, (Y[i] / ch) | 0));
    let best = -1, bd = 1e9;
    for (let j = Math.max(0, cj - 2); j <= Math.min(gr - 1, cj + 2); j++)
      for (let ii = Math.max(0, ci - 2); ii <= Math.min(gc - 1, ci + 2); ii++) {
        const k = j * gc + ii, d2 = (ii - ci) ** 2 + (j - cj) ** 2;
        if (cellOf[k] >= 0 && d2 < bd) {
          bd = d2;
          best = cellOf[k];
        }
      }
    near[i] = best;
  }
  // the photo's own backdrop, kept as it is (a white sweep stays white, a dark one dark), smoothed, and carried in under the subject
  let backdrop: Uint8Array | null = null;
  if (plain && s.backdrop === "plain") {
    const in0 = blur(Float32Array.from(bg), gc, gr, 2).map((u, k) => (bg[k] && u > 0.999 ? 1 : 0)), wide = Math.max(3, Math.round(gr / 8)), dW = blur3(in0, gc, gr, wide);
    const Lw = [0, 1, 2].map((c) => blur3(Float32Array.from({ length: n }, (_, k) => Ls[c][k] * in0[k]), gc, gr, wide)); // the backdrop's own slow gradient
    // only cells of the backdrop's own colour there: a blurred petal the flood took in is not kept, a sweep's gradient is
    const mk = in0.map((u, k) => (u && (dW[k] < 1e-4 || Math.hypot(Ls[0][k] - Lw[0][k] / dW[k], Ls[1][k] - Lw[1][k] / dW[k], Ls[2][k] - Lw[2][k] / dW[k]) < 0.06) ? 1 : 0));
    const rL = Math.max(3, Math.round(gr / 10)), dS = blur3(mk, gc, gr, 1), dL = blur3(mk, gc, gr, rL), im = new Uint8ClampedArray(n * 4);
    const mo = [P[mode * 3], P[mode * 3 + 1], P[mode * 3 + 2]];
    for (let c = 0; c < 3; c++) {
      const ch0 = Float32Array.from({ length: n }, (_, k) => P[k * 3 + c] * mk[k]), nS = blur3(ch0, gc, gr, 1), nL = blur3(ch0, gc, gr, rL);
      for (let k = 0; k < n; k++) {
        const far2 = dL[k] > 1e-4 ? nL[k] / dL[k] : mo[c], w = smooth(0.05, 0.5, dS[k]);
        im[k * 4 + c] = dS[k] > 0.05 ? (nS[k] / dS[k]) * w + far2 * (1 - w) : far2;
      }
    }
    for (let k = 0; k < n; k++) im[k * 4 + 3] = 255;
    backdrop = new Uint8Array(im.buffer);
  }
  return { Dm, X: Float64Array.from(X), Y: Float64Array.from(Y), prev: Int32Array.from(prev), backdrop, cols: gc, rows: gr, W, H, pixels, near };
}

/**
 * His drawSequin's colours for a layout: the picture's colours quantised cell by cell, each sequin taking the colour
 * at its hole, then a majority among its neighbours (Simplify); then the finish.
 */
export function colouredOf(laid: Laid, s: Pick<SequinLook, "colours" | "simplify" | "finish">): Sewn {
  const { Dm, X, Y, W, H, near } = laid, N = X.length, A = 0.66 * Dm;
  const Q = quantise(laid.pixels, Math.round(s.colours)), K = Q.cols.length, lab = new Uint8Array(N);
  for (let i = 0; i < N; i++) lab[i] = near[i] >= 0 ? Q.lab[near[i]] : 0;
  let labS = lab;
  if (s.simplify > 0.02) {
    const bs = Dm, bw = Math.ceil(W / bs) + 1, bh = Math.ceil(H / bs) + 1, head = new Int32Array(bw * bh).fill(-1), nxt = new Int32Array(N);
    for (let i = 0; i < N; i++) {
      const b = Math.min(bh - 1, Math.max(0, (Y[i] / bs) | 0)) * bw + Math.min(bw - 1, Math.max(0, (X[i] / bs) | 0));
      nxt[i] = head[b];
      head[b] = i;
    }
    const Rs = A * (0.6 + 4 * s.simplify), Rr = Math.ceil(Rs / bs), o = new Uint8Array(N), vote = new Float32Array(K);
    for (let i = 0; i < N; i++) {
      vote.fill(0);
      vote[lab[i]] += 1.2;
      const bi = (X[i] / bs) | 0, bj = (Y[i] / bs) | 0;
      for (let j = Math.max(0, bj - Rr); j <= Math.min(bh - 1, bj + Rr); j++)
        for (let ii = Math.max(0, bi - Rr); ii <= Math.min(bw - 1, bi + Rr); ii++)
          for (let t = head[j * bw + ii]; t >= 0; t = nxt[t])
            if (t !== i) {
              const d2 = (X[t] - X[i]) ** 2 + (Y[t] - Y[i]) ** 2;
              if (d2 < Rs * Rs) vote[lab[t]] += 1;
            }
      let b = lab[i];
      for (let c = 0; c < K; c++) if (vote[c] > vote[b]) b = c;
      o[i] = b;
    }
    labS = o;
  }
  // the sequins' colours. Classic: each picture colour snapped to the nearest on the card, the pale ones iridescent (AB).
  // Picture: the picture's own colours, a touch richer, as dyed plastic. Silver, Gold: every sequin one metal, by its
  // tone. Aurora: the picture's colours, all iridescent.
  const iri: number[] = [];
  const base = Q.cols.map((c) => {
    const L0 = (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255, [L, a, b] = labOfRgb(c);
    if (s.finish === "gold" || s.finish === "silver") {
      iri.push(0);
      return ramp(s.finish === "gold" ? GOLD : SILVER, L0);
    }
    if (s.finish === "card") {
      // pale warm tones (pith, cream, skin lights) take gold, tan or ivory; pink and peach only for a strong one. A
      // near-grey stays grey (gunmetal, silver), a colour is pushed richer
      const C = Math.hypot(a, b), cb = 1 + (0.6 - 0.6 * smooth(0.6, 0.82, L)) * smooth(0.02, 0.06, C), Lt = L + 0.06 * smooth(0.3, 0.45, L) - 0.16 * smooth(0.7, 0.9, L);
      let best = CARD[0], bd = 1e9;
      for (const e of CARD) {
        const d = 0.5 * (e[1][0] - Lt) ** 2 + 2 * ((e[1][1] - a * cb) ** 2 + (e[1][2] - b * cb) ** 2) + (e[3] ? 0.03 * (1 - smooth(0.07, 0.12, C)) : 0);
        if (d < bd) {
          bd = d;
          best = e;
        }
      }
      iri.push(best[2]);
      return [...best[0]] as [number, number, number];
    }
    iri.push(s.finish === "aurora" ? 1 : 0.45 * smooth(0.8, 0.93, L) * (1 - smooth(0.02, 0.06, Math.hypot(a, b))));
    return unlab(L, a * 1.35, b * 1.35);
  });
  return { Dm, X: Float32Array.from(X), Y: Float32Array.from(Y), prev: laid.prev, lab: labS, base, iri, backdrop: laid.backdrop, cols: laid.cols, rows: laid.rows };
}

/** The sequin's turns: V of them, each its own turn and tilt and glitter, from the seed. */
const V = 16;

/**
 * His sequins on a 2D canvas, every colour in V turns, in an atlas `per` cells to a row: eight sloping facets round a
 * flat centre, the one turned most to the light near white and the next a little, a glitter of fine flakes, a rim lit
 * along the edges facing the light, and a soft shadow under it on the sequins beneath. Each cell S × S texels, drawn
 * at `scale` of the sequin's size in pixels (1 unless the atlas would outgrow the GPU). RGBA bytes.
 */
export function drawSequins(sewn: Pick<Sewn, "Dm" | "base" | "iri">, shine: number, seed: number, S: number, per: number, scale: number): { pixels: Uint8Array; width: number; height: number; cell: number } {
  const { Dm, base, iri } = sewn, K = base.length, cell = Math.max(2, Math.ceil(S * scale)), rowsOf = Math.ceil((K * V) / per);
  const width = per * cell, height = rowsOf * cell, pixels = new Uint8Array(width * height * 4);
  const R = Dm / 2, c0 = S / 2 - 0.06 * Dm, Lx = -0.62, Ly = -0.52, Lz = 0.6, ln = Math.hypot(Lx, Ly, Lz), lx = Lx / ln, ly = Ly / ln, lz = Lz / ln;
  const hx = lx, hy = ly, hz = lz + 1, hn = Math.hypot(hx, hy, hz), al = 0.5, vr = mulberry32(seed * 31 + 5);
  const vars = Array.from({ length: V }, () => ({ th: vr() * (Math.PI / 4), tx: (vr() - 0.5) * 0.42, ty: (vr() - 0.5) * 0.42, g: (vr() * 1e6) | 0 }));
  const facetCol = (c: readonly number[], nx: number, ny: number, nz: number, hl: number, ir: number) => {
    // a flat facet: the dye lit by its slope to the light, hl of the way to the highlight
    const m = Math.hypot(nx, ny, nz), d = (nx * lx + ny * ly + nz * lz) / m;
    let col: [number, number, number] = [0, 1, 2].map((q) => Math.min(255, c[q] * (0.6 + 0.58 * Math.max(0, d)) + 14 * Math.max(0, d - 0.75))) as [number, number, number];
    if (ir > 0) {
      // AB coating: a pastel that turns with the facet
      const t = Math.atan2(ny, nx) * 2 + 2.4, irc = [205 + 50 * Math.cos(t), 205 + 50 * Math.cos(t - 2.094), 205 + 50 * Math.cos(t + 2.094)];
      col = mix(col, irc.map((u) => u * (0.62 + 0.5 * Math.max(0, d))), 0.36 * ir);
    }
    const [L, a, b] = labOfRgb(c), t = 0.4 + 0.4 * smooth(0.3, 0.8, Math.max(c[0], c[1], c[2]) / 255);
    return mix(col, unlab(L + (1 - L) * t, a * 0.75, b * 0.75), hl); // the shine keeps a tint of the dye: pale pink on red, a dusky rose on maroon, a grey on black
  };
  const canvas = new OffscreenCanvas(cell, cell), g = canvas.getContext("2d", { willReadFrequently: true });
  if (!g) throw new Error("No 2D canvas to draw the sequins on.");
  for (let ci = 0; ci < K; ci++) {
    const c = base[ci];
    for (let vi = 0; vi < V; vi++) {
      const va = vars[vi];
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalCompositeOperation = "source-over";
      g.clearRect(0, 0, cell, cell);
      g.setTransform(scale, 0, 0, scale, 0, 0);
      const pt = (rr: number, k: number, dx = 0, dy = 0): [number, number] => [c0 + dx + rr * Math.cos(va.th + (k * Math.PI) / 4), c0 + dy + rr * Math.sin(va.th + (k * Math.PI) / 4)];
      const oct = (rr: number, dx = 0, dy = 0) => {
        g.beginPath();
        for (let k = 0; k < 8; k++) {
          const [x, y] = pt(rr, k, dx, dy);
          if (k) g.lineTo(x, y);
          else g.moveTo(x, y);
        }
        g.closePath();
      };
      const ri = 0.55 * R;
      const NV = Array.from({ length: 8 }, (_, k) => {
        const ph = va.th + ((k + 0.5) * Math.PI) / 4, nx = Math.cos(ph) * Math.sin(al) + va.tx, ny = Math.sin(ph) * Math.sin(al) + va.ty, nz = Math.cos(al);
        return [nx, ny, nz, (nx * hx + ny * hy + nz * hz) / (Math.hypot(nx, ny, nz) * hn)];
      });
      const hvs = NV.map((v) => v[3]), top = Math.max(...hvs), k1 = hvs.indexOf(top), sec = Math.max(...hvs.filter((_, k) => k !== k1)), k2 = hvs.indexOf(sec), hk = 0.3 + 1.15 * shine;
      for (let k = 0; k < 8; k++) {
        // the eight sloping facets: the one turned most to the light near white, the next a little
        const [nx, ny, nz] = NV[k], hl = k === k1 ? Math.min(1, hk) : k === k2 ? Math.min(1, hk) * (0.6 + 0.35 * smooth(0.06, 0.0, top - sec)) : 0;
        const [ax, ay] = pt(R, k), [bx, by] = pt(R, k + 1), [cx, cy] = pt(ri, k + 1), [dx, dy] = pt(ri, k);
        g.fillStyle = css(facetCol(c, nx, ny, nz, hl, iri[ci]));
        g.beginPath();
        g.moveTo(ax, ay);
        g.lineTo(bx, by);
        g.lineTo(cx, cy);
        g.lineTo(dx, dy);
        g.closePath();
        g.fill();
        g.strokeStyle = g.fillStyle; // no hairline seams between facets
        g.lineWidth = 0.6;
        g.stroke();
      }
      g.fillStyle = css(facetCol(c, va.tx * 0.6, va.ty * 0.6, 1, 0, iri[ci] * 0.6).map((u) => u * 0.9));
      oct(ri);
      g.fill();
      // glitter: fine flakes, brighter than the dye, clearest on the dark ones
      const im = g.getImageData(0, 0, cell, cell), d = im.data, fs = Math.max(1, Math.round(Dm / 48)), gl = (0.01 + 0.24 * shine) * smooth(8, 30, Dm / fs);
      for (let yy = 0; yy < cell; yy++)
        for (let xx = 0; xx < cell; xx++) {
          const o = (yy * cell + xx) * 4;
          if (!d[o + 3]) continue;
          const hh = ghash((xx / scale / fs) | 0, (yy / scale / fs) | 0, va.g + ci * 7);
          if (hh < gl) {
            const t = 0.15 + 0.5 * (hh / gl) ** 2;
            for (let q = 0; q < 3; q++) d[o + q] += (Math.min(255, d[o + q] * 1.4 + 70) - d[o + q]) * t;
          } else if (hh > 1 - gl * 0.6) for (let q = 0; q < 3; q++) d[o + q] *= 0.88;
        }
      g.putImageData(im, 0, 0);
      const lw = Math.max(0.7, 0.04 * Dm), rimc = bytes(mix(c, [255, 255, 255], 0.8)).join(",");
      g.lineWidth = lw;
      g.lineJoin = "round";
      for (let k = 0; k < 8; k++) {
        // the rim: lit along the edges that face the light, dark along the far ones
        const ph = va.th + ((k + 0.5) * Math.PI) / 4, f2 = Math.cos(ph) * lx + Math.sin(ph) * ly, [ax, ay] = pt(R - lw / 2, k), [bx, by] = pt(R - lw / 2, k + 1);
        g.strokeStyle = f2 > 0 ? `rgba(${rimc},${Math.min(1, 0.55 + 0.6 * f2)})` : `rgba(0,0,0,${0.22 * -f2 + 0.06})`;
        g.beginPath();
        g.moveTo(ax, ay);
        g.lineTo(bx, by);
        g.stroke();
      }
      // the shadow it throws on the sequins beneath, under it: a blurred octagon, as a canvas shadow (σ half its blur)
      // thrown from one drawn off the canvas, since not every browser's offscreen canvas has filters
      const off = 4 * S;
      g.globalCompositeOperation = "destination-over";
      g.shadowColor = "rgba(0,0,0,0.45)";
      g.shadowBlur = 2 * 0.08 * Dm * scale;
      g.shadowOffsetX = (off + 0.05 * Dm) * scale;
      g.shadowOffsetY = 0.1 * Dm * scale;
      g.fillStyle = "#000";
      oct(R * 0.98, -off, 0);
      g.fill();
      g.shadowColor = "transparent";
      g.shadowBlur = 0;
      g.shadowOffsetX = g.shadowOffsetY = 0;
      const cellAt = ci * V + vi, x0 = (cellAt % per) * cell, y0 = Math.floor(cellAt / per) * cell, done = g.getImageData(0, 0, cell, cell).data;
      for (let y = 0; y < cell; y++) pixels.set(done.subarray(y * cell * 4, (y + 1) * cell * 4), ((y0 + y) * width + x0) * 4);
    }
  }
  return { pixels, width, height, cell };
}

/** The sequins as marks (engine Gpu.marks, mixed): each sequin's sprite, then its thread and the hole it goes through. */
export function stitchesOf(sewn: Sewn, S: number, seed: number): { marks: Float32Array; kinds: Uint8Array; cloth: Float32Array } {
  const { Dm, X, Y, prev, lab, base } = sewn, N = X.length, A = 0.66 * Dm, c0 = S / 2 - 0.06 * Dm;
  // sewn on: top to bottom, so each sequin's lit upper side shows and laps the lower part of those before it
  const ord = Array.from({ length: N }, (_, i) => i).sort((a, b) => Y[a] + 0.3 * X[a] - (Y[b] + 0.3 * X[b])), rank = new Int32Array(N);
  ord.forEach((i, q) => {
    rank[i] = q;
  });
  const tw = Math.max(0.8, 0.038 * Dm), hr = Math.max(0.9, 0.062 * Dm), hl0 = Math.max(0.5, 0.012 * Dm), vi = mulberry32(seed * 7 + 1);
  const nextOf = new Int32Array(N).fill(-1);
  for (let i = 0; i < N; i++) if (prev[i] >= 0) nextOf[prev[i]] = i;
  const vpick = new Uint8Array(N);
  for (let i = 0; i < N; i++) vpick[i] = (vi() * V) | 0;
  // the cloth they are sewn to, in their shade: a chink between sequins reads as shadow, never as bare paper
  const cloth = new Float32Array(N * 9);
  let k = 0;
  for (let c = 0; c < base.length; c++) {
    const shade = bytes(base[c].map((u) => u * 0.42));
    for (let i = 0; i < N; i++) if (lab[i] === c) cloth.set([X[i], Y[i], X[i], Y[i], 0.88 * Dm, 1, shade[0], shade[1], shade[2]], k++ * 9);
  }
  const marks = new Float32Array(N * 7 * 9), kinds = new Uint8Array(N * 7);
  let m = 0;
  const put = (kind: number, a: number, b: number, c: number, d: number, e: number, op: number, rgb: number) => {
    marks.set([a, b, c, d, e, op, rgb, rgb, rgb], m * 9);
    kinds[m++] = kind;
  };
  const disc = (x: number, y: number, rad: number, op: number, grey: number) => put(MARK_KINDS.strokes, x, y, x, y, 2 * rad, op, grey);
  for (const i of ord) {
    marks.set([X[i] - c0 + S / 2, Y[i] - c0 + S / 2, S, S, lab[i] * V + vpick[i], 1, 255, 255, 255], m * 9);
    kinds[m++] = MARK_KINDS.sprites;
    // the thread: from the hole toward its neighbour in the row that is sewn on later, and only as far as that one's
    // edge, where it goes under; along the row's own bend (aimed between the two neighbours' line and this one)
    let j = -1;
    for (const t of [nextOf[i], prev[i]])
      if (t >= 0 && rank[t] > rank[i] && (X[t] - X[i]) ** 2 + (Y[t] - Y[i]) ** 2 < (1.3 * A) ** 2) {
        j = t;
        break;
      }
    if (j >= 0) {
      const dx = X[j] - X[i], dy = Y[j] - Y[i], dl = Math.hypot(dx, dy) || 1, o = j === nextOf[i] ? prev[i] : nextOf[i];
      let ux = dx / dl, uy = dy / dl;
      if (o >= 0) {
        const ox = X[i] - X[o], oy = Y[i] - Y[o], ol = Math.hypot(ox, oy) || 1;
        ux = ux * 0.75 + (ox / ol) * 0.25;
        uy = uy * 0.75 + (oy / ol) * 0.25;
        const ul = Math.hypot(ux, uy) || 1;
        ux /= ul;
        uy /= ul;
      }
      const len = Math.max(hr * 1.5, dl - 0.43 * Dm), ex = X[i] + ux * len, ey = Y[i] + uy * len;
      put(MARK_KINDS.strokes, X[i], Y[i], ex, ey, tw + Math.max(0.6, 0.02 * Dm), 0.45, 70);
      put(MARK_KINDS.strokes, X[i], Y[i], ex, ey, tw, 1, 203);
    }
    // the hole, its rim and the thread's loop through it: his filled circle with a stroke round it, as three discs
    disc(X[i], Y[i], hr + hl0 / 2, 0.4, 40);
    disc(X[i], Y[i], hr, 1, 141);
    disc(X[i], Y[i], hr - hl0 / 2, 1, 208);
    disc(X[i] + 0.15 * hr, Y[i] + 0.15 * hr, hr * 0.42, 1, 162);
  }
  return { marks: marks.subarray(0, m * 9), kinds: kinds.subarray(0, m), cloth: cloth.subarray(0, k * 9) };
}

const GROUND = `
uniform sampler2D u_back;
uniform bool u_hasBack;
uniform vec3 u_paper;
uniform vec2 u_full;
void main() {
  vec3 c = u_paper;
  if (u_hasBack) c = bilin(u_back, gl_FragCoord.xy * vec2(textureSize(u_back, 0)) / u_full).rgb;
  o_col = vec4(c, 1.0);
}`;

const laidKept: Kept<Laid> = new WeakMap();
const sewnKept: Kept<Sewn> = new WeakMap();
const marksKept: Kept<ReturnType<typeof stitchesOf>> = new WeakMap();

const sequin: Effect = {
  shaders: [GROUND, ...PASSES],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values, colours } = input, tone = steadyTone(input.tone);
    const look: SequinLook = { size: num(values, "size"), colours: num(values, "colours"), simplify: num(values, "simplify"), backdrop: choice(values, "backdrop"), finish: choice(values, "finish"), seed: input.seed };
    const shine = num(values, "shine"), Dm = Math.max(5, look.size * 0.0037 * H);
    const gr = Math.min(720, Math.max(40, Math.round(H / Math.max(2, Dm / 4)))), gc = Math.max(8, Math.round((gr * W) / H));
    const grid = readGrid(gpu, input.source, gc, gr);
    // kept a step at a time: the layout (tone, Size, Simplify, Backdrop, the seed), then its colours (Colours, the finish)
    const k1 = `${tone.contrast}|${tone.light}|${tone.invert}|${W}x${H}|${look.size}|${look.simplify}|${look.backdrop}|${look.seed}`, key = `${k1}|${look.colours}|${look.finish}`;
    const layout = keptFor(laidKept, grid, k1, () => laidOf(grid, gc, gr, W, H, tunedColours(grid, tone), look), 2);
    const sewn = keptFor(sewnKept, grid, key, () => colouredOf(layout, look));
    const S = Math.ceil(Dm * 1.4) + 2, cells = sewn.base.length * V, per = Math.ceil(Math.sqrt(cells)), scale = Math.min(1, Math.floor(gpu.facts.maxTexture / per) / S);
    const atlas = gpu.kept(sewn, `${shine}|${scale}`, () => {
      const a = drawSequins(sewn, shine, look.seed, S, per, scale);
      return gpu.upload(a.width, a.height, "rgba8", a.pixels);
    });
    const cell = Math.max(2, Math.ceil(S * scale)), laid = keptFor(marksKept, grid, `${key}|${S}`, () => stitchesOf(sewn, S, look.seed));
    // laid at the full size even for a draft, then made smaller: the marks cost little beside the layout
    const full = gpu.target(W, H), paper = colours.paper, back = sewn.backdrop ? gpu.uploadKept(sewn.cols, sewn.rows, "rgba8", sewn.backdrop) : null;
    gpu.draw(GROUND, full, { u_back: back ?? atlas, u_hasBack: Boolean(back), u_paper: [paper[0] / 255, paper[1] / 255, paper[2] / 255], u_full: [W, H] });
    gpu.marks(full, "strokes", laid.cloth);
    gpu.marks(full, laid.kinds, laid.marks, "over", { surface: atlas, cell: [cell, cell], per });
    gpu.release(atlas, back);
    if (input.size.width === W && input.size.height === H) return full;
    const out = resize(gpu, full, input.size.width, input.size.height);
    gpu.release(full);
    return out;
  },
};

export default sequin;
