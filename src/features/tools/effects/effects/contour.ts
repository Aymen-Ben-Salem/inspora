import { vectorArt } from "../engine/helpers/vector";
import { lightMarks, lum, markColour, type Rgb } from "../engine/colour";
import { type Effect, type EffectInput, num } from "../engine/effect";
import type { Gpu } from "../engine/gpu/gpu";
import { bilinear, blur, blur3, smooth, steadyTone } from "../engine/grid";
import { type Kept, keptFor } from "../engine/helpers/kept";
import { offGround } from "../engine/helpers/off-ground";
import { PAPER } from "../engine/helpers/paper";
import { readGrid } from "../engine/helpers/read";
import { Strokes } from "../engine/helpers/strokes";
import { fieldEAOf, guided } from "../engine/helpers/tone-ea";

// Contour: the tones traced as a survey map's lines. Ported from his `march`, `chaikin` and final `contour` (the Nov
// 29 fix, effects.js at dd71277): the tone read edge-aware, texture averaged away and the forms kept (a self-guided
// filter, a wide blur where the picture is busy), the levels half equal steps and half the picture's own quantiles so
// dark and light areas both get lines, a steep edge thinned to every 2nd, 4th or 8th level drawn a touch heavier, and
// on a plain ground one bold outline round the subject. Every fifth line is heavier, like a map's index contours.

/**
 * The iso-lines at level t of a cols × rows field, by marching squares, joined into polylines (x, y, x, y… in pixels,
 * sx × sy a cell) and rounded once. link, px, py are scratch the size of the field's edges, left as found; tiny closed
 * loops are dropped as noise.
 */
function march(T: ArrayLike<number>, cols: number, rows: number, t: number, sx: number, sy: number, link: Int32Array, px: Float32Array, py: Float32Array): number[][] {
  const used: number[] = [];
  const put = (id: number, other: number) => {
    if (link[id * 2] < 0) {
      link[id * 2] = other;
      used.push(id);
    } else link[id * 2 + 1] = other;
  };
  const at = (id: number) => { // the crossing point on an edge, found once
    if (!Number.isNaN(px[id])) return;
    const c = id >> 1, i = c % cols, j = (c / cols) | 0, a = T[c], b = id & 1 ? T[c + cols] : T[c + 1], f = (t - a) / (b - a);
    px[id] = (id & 1 ? i : i + f) * sx;
    py[id] = (id & 1 ? j + f : j) * sy;
  };
  for (let j = 0; j < rows - 1; j++)
    for (let i = 0; i < cols - 1; i++) {
      const c = j * cols + i, A = T[c], B = T[c + 1], C = T[c + cols + 1], D = T[c + cols];
      const m = (A > t ? 8 : 0) | (B > t ? 4 : 0) | (C > t ? 2 : 0) | (D > t ? 1 : 0);
      if (m === 0 || m === 15) continue;
      const e = [c * 2, (c + 1) * 2 + 1, (c + cols) * 2, c * 2 + 1]; // top, right, bottom, left
      const seg = (p: number, q: number) => {
        at(e[p]);
        at(e[q]);
        put(e[p], e[q]);
        put(e[q], e[p]);
      };
      const mid = (A + B + C + D) / 4 > t;
      if (m === 1 || m === 14) seg(3, 2);
      else if (m === 2 || m === 13) seg(2, 1);
      else if (m === 3 || m === 12) seg(3, 1);
      else if (m === 4 || m === 11) seg(0, 1);
      else if (m === 6 || m === 9) seg(0, 2);
      else if (m === 7 || m === 8) seg(3, 0);
      else if ((m === 5) === mid) { // a saddle: joined by the cell's mean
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
    const closed = pts[0] === pts[pts.length - 2] && pts[1] === pts[pts.length - 1];
    if (pts.length >= 4 && !(closed && pts.length < 18)) out.push(chaikin(pts));
  };
  for (const id of used) if (link[id * 2 + 1] < 0 && !seen.has(id)) walk(id); // open lines first, from an end
  for (const id of used) if (!seen.has(id)) walk(id);
  for (const id of used) link[id * 2] = link[id * 2 + 1] = -1;
  for (const id of seen) px[id] = Number.NaN;
  return out;
}

/** One corner-cutting pass: closed lines stay closed, open ones keep their ends. */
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

const lengthOf = (p: ArrayLike<number>) => {
  let l = 0;
  for (let i = 2; i < p.length; i += 2) l += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
  return l;
};

/** Contour's lines in one colour and width: polylines x, y, x, y… in the full render's pixels (also what its SVG draws). */
export type ContourGroup = { readonly rgb: Rgb; readonly width: number; readonly lines: number[][] };

type Look = { detail: number; levels: number; size: number; contrast: number; light: number; invert: boolean; marksLight: boolean; image: boolean; darkPaper: boolean; W: number; H: number };

/** A group as laid out: its colour, or null for the ink, given when drawn so a change of ink doesn't trace the lines again. */
type Laid = { readonly rgb: Rgb | null; readonly width: number; readonly lines: number[][] };

function layOut(grid: Uint8Array, cols: number, rows: number, look: Look): Laid[] {
  const { W, H } = look, n = cols * rows, base = fieldEAOf(grid, cols, rows, 0.35);
  let T: Float32Array = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const v = Math.min(1, Math.max(0, (base[i] - 0.5) * look.contrast + 0.5 + look.light));
    T[i] = look.invert ? 1 - v : v;
  }
  // texture averaged away, the forms kept: a self-guided filter everywhere, and where the picture is busy (foliage, a
  // cluttered room: fine detail filling a wide window, not one clean edge) a plain wide blur instead, so no blobs or specks
  const B0 = blur(T, cols, rows, 1), HP = new Float32Array(n);
  for (let i = 0; i < n; i++) HP[i] = Math.abs(T[i] - B0[i]);
  const BZ = blur(HP, cols, rows, Math.max(2, Math.round(rows * 0.05))), TG = guided(T, T, cols, rows, Math.max(1, Math.round(rows * 0.02)), 0.003), TB = blur3(T, cols, rows, Math.max(1, Math.round(rows * 0.012)));
  for (let i = 0; i < n; i++) T[i] = TG[i] + (TB[i] - TG[i]) * 0.7 * smooth(0.02, 0.05, BZ[i]);
  T = blur3(T, cols, rows, Math.max(1, Math.round(rows / 110))); // wide enough that the lines fan out across an edge instead of piling up
  const sorted = T.slice().sort(), N = sorted.length, nl = Math.round(look.levels), lo = sorted[Math.floor(N * 0.005)], hi = sorted[Math.floor(N * 0.995)];
  const levels = Array.from({ length: nl }, (_, i) => {
    const t = (i + 1) / (nl + 1);
    return [t, 0.5 * sorted[Math.min(N - 1, Math.floor(N * t))] + 0.5 * (lo + (hi - lo) * t)] as const;
  });
  // the field's slope a pixel, smoothed: where a level's neighbours come closer than minSp, only every m-th level stays there
  const sx = W / (cols - 1), sy = H / (rows - 1), slope = new Float32Array(n);
  for (let y = 0, k = 0; y < rows; y++)
    for (let x = 0; x < cols; x++, k++) {
      const gx = (T[k + (x < cols - 1 ? 1 : 0)] - T[k - (x > 0 ? 1 : 0)]) / (2 * sx), gy = (T[k + (y < rows - 1 ? cols : 0)] - T[k - (y > 0 ? cols : 0)]) / (2 * sy);
      slope[k] = Math.hypot(gx, gy);
    }
  const G = blur(slope, cols, rows, 1), dt = (hi - lo) / (nl + 1) || 0.05, minSp = H * 0.0075, gAt = (X: number, Y: number) => bilinear(G, cols, rows, X / sx + 0.5, Y / sy + 0.5);
  const link = new Int32Array(n * 4).fill(-1), px = new Float32Array(n * 2).fill(Number.NaN), py = new Float32Array(n * 2);
  const width0 = (look.size * H) / 900, minOpen = H * 0.04, minLoop = H * 0.08, groups = new Map<string, { rgb: Rgb | null; width: number; lines: number[][] }>();
  const put = (rgb: Rgb | null, width: number, line: number[]) => {
    const key = `${rgb?.join(",") ?? "ink"}|${width.toFixed(2)}`;
    let group = groups.get(key);
    if (!group) groups.set(key, (group = { rgb, width, lines: [] }));
    group.lines.push(line);
  };
  const emit = (line: number[], width: number) => {
    if (!look.image) return put(null, width, line);
    let run = [line[0], line[1]], last: Rgb | null = null, lastKey = ""; // in the picture's colours: the line split into runs of one colour
    for (let q = 0; q < line.length; q += 2) {
      const i = Math.min(cols - 1, Math.max(0, Math.round(line[q] / sx))), j = Math.min(rows - 1, Math.max(0, Math.round(line[q + 1] / sy))), k = (j * cols + i) * 4;
      const rgb = markColour(grid[k], grid[k + 1], grid[k + 2], look.darkPaper), key = rgb.join(",");
      if (last && key !== lastKey) {
        put(last, width, run);
        run = [line[q - 2], line[q - 1]];
      }
      run.push(line[q], line[q + 1]);
      last = rgb;
      lastKey = key;
    }
    put(last!, width, run);
  };
  levels.forEach(([t, level], i) => {
    const li = i + 1, width = width0 * (0.55 + 0.9 * (look.marksLight ? t : 1 - t)) * (li % 5 === 0 ? 1.8 : 1);
    const keepM = li % 8 === 0 ? 8 : li % 4 === 0 ? 4 : li % 2 === 0 ? 2 : 1; // the largest m (1, 2, 4, 8) this level survives
    for (const line of march(T, cols, rows, level, sx, sy, link, px, py)) {
      const closed = line[0] === line[line.length - 2] && line[1] === line[line.length - 1];
      if (lengthOf(line) < (closed ? minLoop : minOpen)) continue; // specks and tiny loops read as dirt
      // split where the slope is too steep for this level; a run that survives on a steep edge is drawn a touch heavier
      let run: number[] = [], heavy = 0;
      const flush = () => {
        if (run.length >= 4 && lengthOf(run) > minOpen * 0.5) emit(run, width * (heavy > 1 ? 1.35 : 1));
        run = [];
        heavy = 0;
      };
      for (let q = 0; q < line.length; q += 2) {
        const sp = dt / Math.max(1e-6, gAt(line[q], line[q + 1])), m = sp >= minSp ? 1 : sp * 2 >= minSp ? 2 : sp * 4 >= minSp ? 4 : 8;
        if (m > keepM) {
          flush();
          continue;
        }
        run.push(line[q], line[q + 1]);
        if (m > 1) heavy++;
      }
      flush();
    }
  });
  // the subject's outline on a plain ground: one bold line at the colour step from the modelled ground
  const D0 = offGround(grid, cols, rows);
  if (D0) {
    const D = blur3(D0, cols, rows, Math.max(1, Math.round(rows / 140))), ds = D.slice().sort(), thr = Math.max(0.05, 0.3 * ds[Math.floor(N * 0.97)]);
    // only where the colour steps sharply: a slow drift of the ground (a floor's horizon the surface can't model) gets no outline
    const GD = new Float32Array(n);
    for (let y = 0, k = 0; y < rows; y++)
      for (let x = 0; x < cols; x++, k++) GD[k] = Math.hypot(D[k + (x < cols - 1 ? 1 : 0)] - D[k - (x > 0 ? 1 : 0)], D[k + (y < rows - 1 ? cols : 0)] - D[k - (y > 0 ? cols : 0)]) * 0.5 * (rows / 140);
    for (const line of march(D, cols, rows, thr, sx, sy, link, px, py)) {
      let run: number[] = [];
      const flush = () => {
        if (run.length >= 4 && lengthOf(run) > H * 0.06) emit(run, width0 * 2.1);
        run = [];
      };
      for (let q = 0; q < line.length; q += 2) {
        if (bilinear(GD, cols, rows, line[q] / sx + 0.5, line[q + 1] / sy + 0.5) < thr * 0.12) {
          flush();
          continue;
        }
        run.push(line[q], line[q + 1]);
      }
      flush();
    }
  }
  return [...groups.values()];
}

const kept: Kept<Laid[]> = new WeakMap();

/** The contours for a layer, by colour and width, over the full render's frame. */
export function contours(gpu: Gpu, input: Pick<EffectInput, "source" | "full" | "tone" | "colours" | "values">): ContourGroup[] {
  const { width: W, height: H } = input.full, { values, colours } = input, tone = steadyTone(input.tone);
  const rows = Math.max(16, Math.round(num(values, "detail"))), cols = Math.max(16, Math.round(W / (H / rows))), grid = readGrid(gpu, input.source, cols, rows);
  const look: Look = {
    detail: rows, levels: num(values, "levels"), size: num(values, "size"), contrast: tone.contrast, light: tone.light, invert: tone.invert,
    marksLight: lightMarks(colours, tone.invert), image: colours.original, darkPaper: lum(colours.paper) < 0.4, W, H,
  };
  return keptFor(kept, grid, JSON.stringify(look), () => layOut(grid, cols, rows, look)).map((g) => ({ ...g, rgb: g.rgb ?? colours.ink }));
}

const contour: Effect = {
  shaders: [PAPER],
  render(gpu, input) {
    const { size, full, colours } = input, pen = new Strokes(size, full);
    for (const group of contours(gpu, input)) for (const line of group.lines) pen.line(line, group.width, 1, group.rgb);
    const out = gpu.target(size.width, size.height);
    gpu.draw(PAPER, out, { u_paper: colours.paper.map((v) => v / 255) });
    gpu.marks(out, "strokes", pen.marks);
    return out;
  },
  vector: (gpu, input) => vectorArt(input.full, input.colours.paper, contours(gpu, input).map((group) => ({ kind: "strokes", stroke: group.rgb, width: group.width, lines: group.lines }))),
};

export default contour;
