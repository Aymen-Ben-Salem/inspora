import type { VectorPart } from "../export/svg";
import type { Rgb } from "../engine/colour";
import { choice, type Effect, type EffectInput, num } from "../engine/effect";
import type { Gpu } from "../engine/gpu/gpu";
import { vectorArt } from "../engine/helpers/vector";
import { bilinear, blur, blur3, clamp01, smooth, steadyTone } from "../engine/grid";
import { flowField, streams } from "../engine/helpers/flow";
import { type Kept, keptFor } from "../engine/helpers/kept";
import { type Levels, nudgeOffGround, ownColours } from "../engine/helpers/material";
import { quantise } from "../engine/helpers/quantise";
import { readGrid } from "../engine/helpers/read";
import { mulberry32 } from "../engine/random";

// Mosaic: the picture laid in tiles set in grout. Cells and Squares lay their tiles in rows that follow the picture's
// forms (andamento), smaller where its edges are; Penny lays round tiles on a hex sheet; Triangles split a jittered grid
// along its smaller colour steps. Ported from his `mosaic` as his Nov 29 fix left it (effects.js at dd71277): the
// tiles take the picture's own colours, levelled with a clamped local contrast, then quantised to Colours (or the
// palette given); the grout takes the picture's own colour, deepened, with a fifth of the Grout colour in it; Relief
// lifts each tile with a lit and a shaded rim and a soft shadow on the grout. The tiles are convex polygons worked out
// on the CPU and kept (the SVG export draws the same ones, ticket 15); the GPU paints them and lays the grout, shadow
// and rims in one pass.

/** The tiles' colours: levelled less than threads are, with a gentler local contrast (his `mosaicPrep`). */
const TILES: Levels = { pull: 0.4, step: 0.06 };

/** The part of polygon p (x, y, x, y…) where nx·x + ny·y ≤ d (his `clipPoly`). */
export function clipPoly(p: readonly number[], nx: number, ny: number, d: number): number[] {
  const o: number[] = [], n = p.length / 2;
  for (let i = 0; i < n; i++) {
    const ax = p[i * 2], ay = p[i * 2 + 1], bx = p[((i + 1) % n) * 2], by = p[((i + 1) % n) * 2 + 1], da = nx * ax + ny * ay - d, db = nx * bx + ny * by - d;
    if (da <= 0) o.push(ax, ay);
    if (da <= 0 !== db <= 0) {
      const t = da / (da - db);
      o.push(ax + (bx - ax) * t, ay + (by - ay) * t);
    }
  }
  return o;
}

/** What the tiles are laid from: the settings that shape them, in the full render's pixels. */
export type Laying = { readonly detail: number; readonly shape: string; readonly gap: number; readonly colours: number; readonly palette: readonly Rgb[]; readonly seed: number };

/**
 * The laid tiles: each a convex polygon, clockwise on screen, in the full render's pixels (null where a tile came to
 * nothing), its colour as three bytes; the grout's width `g` and the rim's reach, full pixels. With a Gap under 0.02
 * there is no grout: the tiles meet edge to edge (his canvas strokes each tile a hairline wider to close the seams), and
 * `seam` says so. The SVG export draws these (ticket 15).
 */
export type Tiles = { readonly polys: (number[] | null)[]; readonly rgb: Uint8Array; readonly g: number; readonly rim: number; readonly seam: boolean };

// The tiles over a W × H frame (his Nov 29 `mosaicFx`) are laid in three steps, each kept while what it hangs on
// stays: the sites of Cells and Squares (sitesOf), the tiles cut with the Gap and the colour under each (laidOf), and
// their colours (colouredOf).

/** A run of the layout's random numbers (his sequence for the seed), counted, so a later step can go on from where it stopped. */
function drawn(seed: number, skip = 0) {
  const next = mulberry32(seed * 101 + 7);
  for (let i = 0; i < skip; i++) next();
  const run = { draws: skip, r: () => (run.draws++, next()) };
  return run;
}

/** Where the tiles of Cells and Squares sit, four numbers each (x, y, size, angle), and the random numbers drawn so far. */
export type Sites = { readonly S: readonly number[]; readonly draws: number };

/** The tiles' outlines (null where a tile came to nothing) and the picture's mean colour under each, before Colours. */
export type Laid = { readonly polys: (number[] | null)[]; readonly mean: Float32Array; readonly g: number; readonly rim: number; readonly seam: boolean; readonly draws: number };

/**
 * Cells and Squares: the tiles' sites along rows that follow the picture's contours (andamento), closer where its edges
 * are, from `fine`, the picture's levelled colours at two a cell. Gap, Colours and the palette leave them as they are.
 */
export function sitesOf(fine: Float32Array, W: number, H: number, lay: Pick<Laying, "detail" | "shape" | "seed">): Sites {
  const rows = Math.max(4, Math.round(lay.detail)), cols = Math.max(4, Math.round((rows * W) / H)), cw = W / cols, ch = H / rows, run = drawn(lay.seed), r = run.r;
  const gc = cols * 2, gr = rows * 2, d0 = Math.min(cw, ch), T = new Float32Array(gc * gr), E = new Float32Array(gc * gr), F = fine;
  for (let i = 0; i < gc * gr; i++) T[i] = (0.2126 * F[i * 3] + 0.7152 * F[i * 3 + 1] + 0.0722 * F[i * 3 + 2]) / 255;
  for (let y = 0, k = 0; y < gr; y++)
    for (let x = 0; x < gc; x++, k++) {
      // colour edges, so a red on a green of one lightness still counts
      const a = (k + (x < gc - 1 ? 1 : 0)) * 3, b = (k - (x > 0 ? 1 : 0)) * 3, c = (k + (y < gr - 1 ? gc : 0)) * 3, d = (k - (y > 0 ? gc : 0)) * 3;
      E[k] = smooth(30, 120, Math.abs(F[a] - F[b]) + Math.abs(F[a + 1] - F[b + 1]) + Math.abs(F[a + 2] - F[b + 2]) + Math.abs(F[c] - F[d]) + Math.abs(F[c + 1] - F[d + 1]) + Math.abs(F[c + 2] - F[d + 2]));
    }
  const Eb = blur(E, gc, gr, 1), sq = lay.shape === "square";
  const sp = (x: number, y: number) => d0 * (1 - 0.42 * clamp01(1.6 * bilinear(Eb, gc, gr, x / (cw / 2), y / (ch / 2))));
  const D = flowField(blur3(T, gc, gr, 1), gc, gr, 2, 0.35), S: number[] = []; // a tile's site: x, y, size, angle
  for (const p of streams(D, gc, gr, W, H, sp, d0 * 0.58, 0.72)) {
    const n = p.length / 2;
    let at = r() * sp(p[0], p[1]), next = 0;
    for (let i = 1; i < n; i++) {
      const ax = p[i * 2 - 2], ay = p[i * 2 - 1], bx = p[i * 2], by = p[i * 2 + 1], L = Math.hypot(bx - ax, by - ay);
      for (next += L; next >= at; ) {
        // the next tile along the row
        const t = 1 - (next - at) / L, x = ax + (bx - ax) * t, y = ay + (by - ay) * t, z = sp(x, y), a = Math.atan2(by - ay, bx - ax), j = sq ? 0.04 : 0.16;
        S.push(x + z * j * (r() - 0.5) * 2, y + z * j * (r() - 0.5) * 2, z, a);
        at += z * (0.94 + 0.12 * r());
      }
    }
  }
  return { S, draws: run.draws };
}

/** The tiles laid with the Gap: from `sites` for Cells and Squares, else laid here; `sub` is the picture's levelled colours SS × SS a cell. */
export function laidOf(sub: Float32Array, sites: Sites | null, W: number, H: number, lay: Laying): Laid {
  const rows = Math.max(4, Math.round(lay.detail)), cols = Math.max(4, Math.round((rows * W) / H)), cw = W / cols, ch = H / rows, run = drawn(lay.seed, sites?.draws ?? 0), r = run.r;
  const SS = rows > 90 ? 2 : 4, sc = cols * SS, sr = rows * SS, g = lay.gap < 0.02 ? 0 : lay.gap * Math.min(cw, ch), polys: (number[] | null)[] = [];
  const subAt = (x: number, y: number) => (Math.min(sr - 1, Math.max(0, ((y / ch) * SS) | 0)) * sc + Math.min(sc - 1, Math.max(0, ((x / cw) * SS) | 0))) * 3;
  let acc: Float64Array | null = null;
  if (lay.shape === "tri") {
    const V = new Float32Array((cols + 1) * (rows + 1) * 2);
    for (let j = 0; j <= rows; j++)
      for (let i = 0; i <= cols; i++) {
        const k = (j * (cols + 1) + i) * 2;
        V[k] = (i + (i > 0 && i < cols ? (r() - 0.5) * 0.7 : 0)) * cw;
        V[k + 1] = (j + (j > 0 && j < rows ? (r() - 0.5) * 0.7 : 0)) * ch;
      }
    const P = (i: number, j: number) => (j * (cols + 1) + i) * 2;
    const cd = (a: number, b: number) => {
      const p = subAt(V[a], V[a + 1]), q = subAt(V[b], V[b + 1]);
      return Math.abs(sub[p] - sub[q]) + Math.abs(sub[p + 1] - sub[q + 1]) + Math.abs(sub[p + 2] - sub[q + 2]);
    };
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        const a = P(i, j), b = P(i + 1, j), c = P(i + 1, j + 1), d = P(i, j + 1), main = cd(a, c) + r() * 20 < cd(b, d) + 10; // the diagonal across the smaller colour step
        for (const t of main ? [[a, b, c], [a, c, d]] : [[a, b, d], [b, c, d]]) polys.push(t.flatMap((q) => [V[q], V[q + 1]]));
      }
    acc = new Float64Array(polys.length * 4);
    const side = (p: number[], x: number, y: number, i: number) => (p[((i + 1) % 3) * 2] - p[i * 2]) * (y - p[i * 2 + 1]) - (p[((i + 1) % 3) * 2 + 1] - p[i * 2 + 1]) * (x - p[i * 2]);
    for (let y = 0; y < sr; y++)
      for (let x = 0; x < sc; x++) {
        // each sub-sample to the triangle of its quad it falls in
        const qx = (x / SS) | 0, qy = (y / SS) | 0, px = ((x + 0.5) / SS) * cw, py = ((y + 0.5) / SS) * ch, t0 = (qy * cols + qx) * 2, A = polys[t0]!;
        const t = side(A, px, py, 0) >= 0 && side(A, px, py, 1) >= 0 && side(A, px, py, 2) >= 0 ? t0 : t0 + 1, k = (y * sc + x) * 3;
        acc[t * 4] += sub[k];
        acc[t * 4 + 1] += sub[k + 1];
        acc[t * 4 + 2] += sub[k + 2];
        acc[t * 4 + 3]++;
      }
    for (let q = 0; q < polys.length; q++) {
      // grout: each triangle shrunk about its incentre by half the gap
      const p = polys[q]!, la = Math.hypot(p[2] - p[4], p[3] - p[5]), lb = Math.hypot(p[0] - p[4], p[1] - p[5]), lc = Math.hypot(p[0] - p[2], p[1] - p[3]), per = la + lb + lc;
      const ix = (la * p[0] + lb * p[2] + lc * p[4]) / per, iy = (la * p[1] + lb * p[3] + lc * p[5]) / per;
      const area = Math.abs((p[2] - p[0]) * (p[5] - p[1]) - (p[4] - p[0]) * (p[3] - p[1])) / 2, inr = (2 * area) / per, f = (inr - g / 2) / inr;
      polys[q] = f > 0.05 ? p.map((v, e) => (e & 1 ? iy + (v - iy) * f : ix + (v - ix) * f)) : null;
    }
  } else if (lay.shape === "penny") {
    // round tiles on a hex lattice, as penny tiles come on their sheets
    const rad = Math.max(0.5, ch / 2 - g / 2), nv = Math.max(12, Math.min(32, Math.round(rad * 0.9)));
    const frame = (p: number[]) => clipPoly(clipPoly(clipPoly(clipPoly(p, -1, 0, 0), 1, 0, W), 0, -1, 0), 0, 1, H);
    for (let j = 0, y = ch / 2; y - rad < H; j++, y += ch * 0.866)
      for (let x = j & 1 ? 0 : ch / 2; x - rad < W; x += ch) {
        const p: number[] = [];
        for (let q = 0; q < nv; q++) p.push(x + rad * Math.cos((q / nv) * 6.2832), y + rad * Math.sin((q / nv) * 6.2832));
        const f = frame(p);
        polys.push(f.length >= 6 ? f : null);
      }
  } else {
    // Cells and Squares: each site's tile, a Voronoi cell cut back by the grout (and squared for Squares)
    const S = sites!.S, d0 = Math.min(cw, ch), sq = lay.shape === "square";
    const n = S.length / 4, bs = d0, bw = Math.ceil(W / bs) + 2, bh = Math.ceil(H / bs) + 2, head = new Int32Array(bw * bh).fill(-1), nx = new Int32Array(n);
    const cellOf = (x: number, y: number) => Math.min(bh - 1, Math.max(0, ((y / bs) | 0) + 1)) * bw + Math.min(bw - 1, Math.max(0, ((x / bs) | 0) + 1));
    for (let i = 0; i < n; i++) {
      const c = cellOf(S[i * 4], S[i * 4 + 1]);
      nx[i] = head[c];
      head[c] = i;
    }
    for (let i = 0; i < n; i++) {
      // a Voronoi cell, each bisector moved in by half the grout, so the gap is even everywhere
      const sx = S[i * 4], sy = S[i * 4 + 1], z = S[i * 4 + 2], R = 1.6 * d0; // no point lies more than ~1.5 d0 from a site, so this square holds the cell
      if (sx < -R || sy < -R || sx > W + R || sy > H + R) continue; // a site just off the frame still tiles the strip along its edge
      let p = [Math.max(0, sx - R), Math.max(0, sy - R), Math.min(W, sx + R), Math.max(0, sy - R), Math.min(W, sx + R), Math.min(H, sy + R), Math.max(0, sx - R), Math.min(H, sy + R)], far = R * 1.5;
      const ci = ((sx / bs) | 0) + 1, cj = ((sy / bs) | 0) + 1;
      // buckets in rings outward: once a ring is too far to cut the cell, all past it are
      for (let ring = 0; ring <= 6 && p.length >= 6 && ((ring - 1) * bs) / 2 - g / 2 <= far; ring++)
        for (let j = cj - ring; j <= cj + ring; j++)
          for (let k = ci - ring; k <= ci + ring; k += j === cj - ring || j === cj + ring ? 1 : 2 * ring || 1) {
            if (j < 0 || k < 0 || j >= bh || k >= bw) continue;
            for (let o = head[j * bw + k]; o >= 0 && p.length >= 6; o = nx[o]) {
              const d = Math.hypot(S[o * 4] - sx, S[o * 4 + 1] - sy);
              if (o === i || d / 2 - g / 2 > far || !d) continue;
              const ux = (S[o * 4] - sx) / d, uy = (S[o * 4 + 1] - sy) / d, cut = ux * sx + uy * sy + d / 2 - g / 2;
              let out = false;
              for (let v = 0; v < p.length && !out; v += 2) out = ux * p[v] + uy * p[v + 1] > cut; // the bisector misses the cell: nothing to do
              if (!out) continue;
              p = clipPoly(p, ux, uy, cut);
              far = 0;
              for (let v = 0; v < p.length; v += 2) far = Math.max(far, Math.hypot(p[v] - sx, p[v + 1] - sy));
            }
          }
      if (sq && p.length >= 6) {
        // cut square along the row; across it a wider gap between rows takes a longer piece, as a mosaicist cuts one
        const ca = Math.cos(S[i * 4 + 3]), sa = Math.sin(S[i * 4 + 3]), h = Math.max(0.5, 0.6 * z - g / 2), v = Math.max(0.5, 0.95 * z - g / 2);
        for (const [ux, uy, e] of [
          [ca, sa, h],
          [-ca, -sa, h],
          [-sa, ca, v],
          [sa, -ca, v],
        ])
          p = clipPoly(p, ux, uy, ux * sx + uy * sy + e);
      }
      polys.push(p.length >= 6 ? p : null);
    }
  }
  if (!acc) {
    // the mean colour of the sub-samples inside each tile (convex, clockwise on screen)
    acc = new Float64Array(polys.length * 4);
    for (let ti = 0; ti < polys.length; ti++) {
      const p = polys[ti];
      if (!p) continue;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, cx = 0, cy = 0;
      for (let v = 0; v < p.length; v += 2) {
        x0 = Math.min(x0, p[v]);
        x1 = Math.max(x1, p[v]);
        y0 = Math.min(y0, p[v + 1]);
        y1 = Math.max(y1, p[v + 1]);
        cx += p[v];
        cy += p[v + 1];
      }
      for (let y = Math.max(0, Math.floor((y0 / ch) * SS)); y < Math.min(sr, Math.ceil((y1 / ch) * SS)); y++)
        for (let x = Math.max(0, Math.floor((x0 / cw) * SS)); x < Math.min(sc, Math.ceil((x1 / cw) * SS)); x++) {
          const px = ((x + 0.5) / SS) * cw, py = ((y + 0.5) / SS) * ch;
          let inside = true;
          for (let v = 0, m = p.length; v < m && inside; v += 2) {
            const w = (v + 2) % m;
            inside = (p[w] - p[v]) * (py - p[v + 1]) - (p[w + 1] - p[v + 1]) * (px - p[v]) >= 0;
          }
          if (inside) {
            const k = (y * sc + x) * 3;
            acc[ti * 4] += sub[k];
            acc[ti * 4 + 1] += sub[k + 1];
            acc[ti * 4 + 2] += sub[k + 2];
            acc[ti * 4 + 3]++;
          }
        }
      if (!acc[ti * 4 + 3]) {
        // a sliver between samples: the colour at its middle
        const k = subAt((cx * 2) / p.length, (cy * 2) / p.length);
        acc.set([sub[k], sub[k + 1], sub[k + 2], 1], ti * 4);
      }
    }
  }
  const mean = new Float32Array(polys.length * 3);
  for (let t = 0; t < polys.length; t++) {
    const m = acc[t * 4 + 3] || 1;
    for (let c = 0; c < 3; c++) mean[t * 3 + c] = acc[t * 4 + c] / m;
  }
  return { polys, mean, g, rim: Math.max(1, (lay.shape === "tri" ? 0.06 : 0.09) * Math.min(cw, ch)), seam: lay.gap < 0.02, draws: run.draws }; // triangles are half a cell: a finer rim
}

/** The tiles' colours: their mean colours quantised to Colours (or the palette given), each shaded a little. */
export function colouredOf(laid: Laid, lay: Pick<Laying, "colours" | "palette" | "seed">): Tiles {
  const { polys, mean } = laid, r = drawn(lay.seed, laid.draws).r;
  const Q = quantise(mean, Math.round(lay.colours), [], lay.palette.length ? lay.palette : null), rgb = new Uint8Array(polys.length * 3);
  for (let i = 0; i < polys.length; i++) {
    if (!polys[i]) continue;
    const shade = 0.955 + 0.0225 * ((r() * 5) | 0), c = Q.cols[Q.lab[i]]; // no two tiles quite alike
    for (let e = 0; e < 3; e++) rgb[i * 3 + e] = Math.round(Math.max(0, Math.min(255, c[e] * shade)));
  }
  return { polys, rgb, g: laid.g, rim: laid.rim, seam: laid.seam };
}

const SET = `
uniform sampler2D u_tiles; // the tiles painted, premultiplied: alpha is how much of a pixel they cover
uniform sampler2D u_grout; // the grout's colour, a coarse grid
uniform bool u_grouted;
uniform vec3 u_paper;
uniform vec4 u_shadow; // where the soft shadow is cast from (back toward the light), drawn pixels; how soft (a level); how dark
uniform vec4 u_rim; // the lit rim's reach, drawn pixels; how soft; Relief's strength
void main() {
  vec2 at = gl_FragCoord.xy, uv = at / u_size;
  vec3 bg = u_grouted ? bilin(u_grout, at * vec2(textureSize(u_grout, 0)) / u_size).rgb : u_paper;
  if (u_shadow.w > 0.0) bg *= 1.0 - u_shadow.w * textureLod(u_tiles, (at - u_shadow.xy) / u_size, u_shadow.z).a;
  vec4 t = texture(u_tiles, uv);
  vec3 c = t.rgb + bg * (1.0 - t.a);
  if (u_rim.w > 0.0) { // a tile's edge facing the light catches it; the edge away from it is shaded
    float m = textureLod(u_tiles, uv, u_rim.z).a;
    c = mix(c, vec3(1.0), 0.4 * u_rim.w * m * (1.0 - textureLod(u_tiles, (at - u_rim.xy) / u_size, u_rim.z).a));
    c = mix(c, vec3(0.0), 0.24 * u_rim.w * m * (1.0 - textureLod(u_tiles, (at + u_rim.xy) / u_size, u_rim.z).a));
  }
  o_col = vec4(c, 1.0);
}`;

const siteKept: Kept<Sites> = new WeakMap();
const subKept: Kept<Float32Array> = new WeakMap();
const laidKept: Kept<Laid> = new WeakMap();
const kept: Kept<Tiles> = new WeakMap();
const GROUT_ROWS = 24;

/** The layer's tiles, each step kept while what it hangs on stays. */
function tilesFor(gpu: Gpu, input: EffectInput): Tiles {
  const { width: W, height: H } = input.full, { values, colours } = input, tone = steadyTone(input.tone);
  const lay: Laying = { detail: num(values, "detail"), shape: choice(values, "shape"), gap: num(values, "gap"), colours: num(values, "colours"), palette: colours.palette, seed: input.seed };
  const rows = Math.max(4, Math.round(lay.detail)), cols = Math.max(4, Math.round((rows * W) / H)), SS = rows > 90 ? 2 : 4, grid = readGrid(gpu, input.source, cols * SS, rows * SS);
  // kept a step at a time: the sites (Detail, the seed, the tone), the tiles laid with the Gap, their colours (the rest)
  const k1 = `${W}x${H}|${rows}|${lay.shape}|${lay.seed}|${tone.contrast}|${tone.light}|${tone.invert}`, k2 = `${k1}|${lay.gap}`, key = `${k2}|${lay.colours}|${colours.palette.join(";")}`;
  const levelled = (g: Uint8Array, c: number, r: number) => nudgeOffGround(ownColours(g, c, r, tone, TILES), c, r);
  const sites = lay.shape === "cell" || lay.shape === "square" ? keptFor(siteKept, grid, k1, () => sitesOf(levelled(readGrid(gpu, input.source, cols * 2, rows * 2), cols * 2, rows * 2), W, H, lay), 2) : null;
  const laid = keptFor(laidKept, grid, k2, () => laidOf(keptFor(subKept, grid, `${tone.contrast}|${tone.light}|${tone.invert}`, () => levelled(grid, cols * SS, rows * SS), 2), sites, W, H, lay), 2);
  return keptFor(kept, grid, key, () => colouredOf(laid, lay));
}

/** The grout's colour, a coarse grid: the picture's own colour, deepened, with a fifth of the Grout colour in it. RGBA bytes. */
function groutOf(gpu: Gpu, input: EffectInput): { cols: number; bytes: Uint8Array } {
  const { width: W, height: H } = input.full, paper = input.colours.paper, gc = Math.max(4, Math.round((GROUT_ROWS * W) / H));
  const raw = readGrid(gpu, input.source, gc, GROUT_ROWS), bytes = new Uint8Array(gc * GROUT_ROWS * 4);
  for (let k = 0; k < gc * GROUT_ROWS; k++) {
    for (let c = 0; c < 3; c++) bytes[k * 4 + c] = Math.round(raw[k * 4 + c] * 0.46 + paper[c] * 0.2);
    bytes[k * 4 + 3] = 255;
  }
  return { cols: gc, bytes };
}

const mosaic: Effect = {
  shaders: [SET],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values, colours } = input, { width: w, height: h } = input.size;
    const tiles = tilesFor(gpu, input), gap = num(values, "gap");
    const kx = w / W, ky = h / H, a = Math.min(1, num(values, "relief") * 2);
    const scaled = tiles.polys.map((p) => (p ? p.map((v, i) => v * (i & 1 ? ky : kx)) : null));
    const painted = gpu.paint(w, h, scaled, Float32Array.from(tiles.rgb, (v) => v / 255));
    if (a > 0) gpu.mipmaps(painted);
    const grouted = gap >= 0.02, paper = colours.paper;
    let grout = null;
    if (grouted) {
      const { cols, bytes } = groutOf(gpu, input);
      grout = gpu.upload(cols, GROUT_ROWS, "rgba8", bytes);
    }
    const lod = (px: number) => Math.max(0, Math.log2(px));
    const out = gpu.target(w, h);
    gpu.draw(SET, out, {
      u_tiles: painted,
      u_grout: grout ?? painted,
      u_grouted: grouted,
      u_paper: paper.map((v) => v / 255),
      u_shadow: [tiles.g * 0.3 * kx, tiles.g * 0.45 * ky, lod((Math.max(1, tiles.g) / 1.6) * kx), tiles.seam ? 0 : 0.36 * a],
      u_rim: [tiles.rim * 0.8 * kx, tiles.rim * ky, lod(kx / (tiles.g < 6 ? 1 : 0.5)), a],
    });
    gpu.release(painted, grout);
    return out;
  },
  vector(gpu, input) {
    const { width: W, height: H } = input.full, { values, colours } = input, tiles = tilesFor(gpu, input), a = Math.min(1, num(values, "relief") * 2);
    const parts: VectorPart[] = [];
    // the grout: its coarse grid as cells under the tiles (the render smooths between them; only the gaps show it)
    if (num(values, "gap") >= 0.02) {
      const { cols, bytes } = groutOf(gpu, input), cw = W / cols, ch = H / GROUT_ROWS, cells: number[][] = [], rgb: number[] = [];
      for (let j = 0; j < GROUT_ROWS; j++)
        for (let i = 0; i < cols; i++) {
          const x = i * cw, y = j * ch, k = (j * cols + i) * 4;
          cells.push([x, y, x + cw, y, x + cw, y + ch, x, y + ch]);
          rgb.push(bytes[k], bytes[k + 1], bytes[k + 2]);
        }
      parts.push({ kind: "polygons", fill: colours.paper, polygons: cells, colours: rgb, seam: true });
    }
    const polygons: number[][] = [], rgb: number[] = [];
    tiles.polys.forEach((p, i) => {
      if (!p) return;
      polygons.push(p);
      rgb.push(tiles.rgb[i * 3], tiles.rgb[i * 3 + 1], tiles.rgb[i * 3 + 2]);
    });
    const relief = a > 0 ? { shadow: tiles.seam ? null : { dx: tiles.g * 0.3, dy: tiles.g * 0.45, blur: Math.max(0.5, tiles.g * 0.3), alpha: 0.36 * a }, rim: { dx: tiles.rim * 0.8, dy: tiles.rim, light: 0.4 * a, dark: 0.24 * a } } : undefined;
    parts.push({ kind: "polygons", fill: colours.paper, polygons, colours: rgb, seam: tiles.seam, relief });
    return vectorArt(input.full, colours.paper, parts);
  },
};

export default mosaic;
