import { choice, type Effect, num } from "../engine/effect";
import { blur, toned } from "../engine/grid";
import { averagedMain } from "../engine/helpers/averaged";
import { monoFamily } from "../engine/helpers/fonts";
import { readGrid } from "../engine/helpers/read";
import { fieldEAOf } from "../engine/helpers/tone-ea";
import { ghash, mulberry32 } from "../engine/random";

// Typewriter: the picture typed out on a sheet, one mark a cell, each mark letters struck over one another in
// ribbon ink. Ported from his effects.js (drawTypewriter as its Nov 29 fix left it) on a sheet of our own: his grid,
// glyph boxes and ladder of marks were measured from one artist's typed portrait. Ours is a typewriter's fifteen
// characters an inch at half-line spacing (columns 0.8 of a row apart), DM Mono at its own proportions on one
// baseline, and a ladder that hatches: a full stop, a field of slashes that run into long diagonals, then X for a
// cross-hatch and letters struck over it until the cell is near black.
//
// From his: the tone per cell (edge-aware local contrast at 1.2, lightly evened); the field, the tones round the
// ground tone at the frame's edge typed as one mark, lighter tones as a lighter one and darker ones up the ladder,
// the shadows shared out half by count and half by tone; flat patches from a majority vote that keeps a feature
// three or more marks off its patch; and the typing: each strike a touch apart, uneven pressure across a letter,
// the ribbon's grain, ink spreading into the paper, its ink fading in and out across the sheet, a little carriage
// drift a line, everything multiplied onto the paper so overstrikes darken as ribbon ink does.
//
// The marks are drawn once a sheet into an atlas (the worker's 2D canvas, in DM Mono), six variants a mark, on
// whole pixels; the GPU then types the sheet, each pixel multiplying in the marks of the cells round it.

/** Columns to a row: fifteen characters an inch at twelve lines an inch. */
export const PITCH = 0.8;
/** Variants of each mark: strikes land differently each time a key is struck. */
export const VARIANTS = 6;
/** One strike's ink on white. */
const INK = 0.5;
/**
 * How far a line drifts along the carriage, and a key lands off its place across and down, at full Strike: the most,
 * end to end, as shares of the pitch. A cell's marks reach half that past their sprite's half (u_reach).
 */
const DRIFT = 0.08, OFF_X = 0.09, OFF_Y = 0.05;

/**
 * The ladder of marks, lightest first: [glyph, strikes]. The first is lighter than the field, the second is the
 * field, the rest the shadows. In DM Mono 500 on this sheet each puts down about .03 .10 .17 .25 .34 .49 .64 .79
 * of its cell.
 */
export const MARKS: readonly (readonly (readonly [string, number])[])[] = [
  [[".", 1]],
  [["/", 1]],
  [["X", 1]],
  [["X", 1], ["+", 1]],
  [["X", 1], ["#", 1]],
  [["M", 1], ["W", 1], ["X", 1]],
  [["M", 1], ["W", 1], ["#", 1], ["@", 1]],
  [["M", 2], ["W", 2], ["#", 2], ["@", 2]],
];

export type Sheet = {
  readonly rows: number;
  /** The row and column pitches, in full pixels. */
  readonly ph: number;
  readonly pc: number;
  /** Typed columns, one past the frame's width so its edges are typed too, and the first one's centre. */
  readonly cols: number;
  readonly ox: number;
  /** Columns of the tone grid. */
  readonly sc: number;
};

/** The sheet for a frame W × H with this many rows: the columns centred across it. */
export function sheetOf(W: number, H: number, rows: number): Sheet {
  const r = Math.max(4, Math.round(rows)), ph = H / r, pc = ph * PITCH, cols = Math.ceil(W / pc) + 1;
  return { rows: r, ph, pc, cols, ox: (W - cols * pc) / 2 + pc / 2, sc: Math.max(2, Math.round(W / pc)) };
}

/**
 * Each cell's mark (an index into MARKS) from its darkness V (0 paper .. 1 black), sc × rows: the ground tone at the
 * frame's edge and the tones round it (more of them as Field grows) take the field mark, lighter ones the light mark,
 * darker ones `tones` − 2 marks spread up the ladder; then a majority vote flattens the cells into patches.
 */
export function typedMarks(V: Float32Array, sc: number, rows: number, tones: number, field: number): Uint8Array {
  const n = V.length, edge: number[] = [], bw = Math.max(1, Math.round(sc * 0.08)), bh = Math.max(1, Math.round(rows * 0.08));
  for (let j = 0; j < rows; j++) for (let i = 0; i < sc; i++) if (i < bw || i >= sc - bw || j < bh || j >= rows - bh) edge.push(V[j * sc + i]);
  edge.sort((a, b) => a - b);
  const all = Float32Array.from(V).sort(), g = Math.min(0.72, Math.max(0.1, edge[edge.length >> 1])), vHi = all[Math.floor(n * 0.995)];
  const lightCut = g - (0.06 + 0.24 * field), darkCut = g + (0.03 + 0.16 * field), span = Math.max(0.12, vHi - darkCut);
  const last = MARKS.length - 1, nd = Math.max(1, Math.round(tones) - 2), DARK: number[] = [], CUT: number[] = [];
  for (let k = 0; k < nd; k++) DARK.push(nd === 1 ? 5 : 2 + Math.round((k * (last - 2)) / (nd - 1)));
  // the dark marks share the shadows out half by count, half by tone, so a portrait reads in many marks, not one black mass
  const dk = all.filter((v) => v > darkCut);
  for (let k = 1; k < nd; k++) CUT.push(0.5 * (darkCut + (span * k) / nd) + 0.5 * (dk.length ? dk[Math.floor((dk.length * k) / nd)] : darkCut + (span * k) / nd));
  const first = new Uint8Array(n), out = new Uint8Array(n), cnt = new Uint8Array(MARKS.length);
  for (let i = 0; i < n; i++) {
    const v = V[i];
    if (v < lightCut && lightCut > 0.02) first[i] = 0;
    else if (v <= darkCut) first[i] = 1;
    else {
      let k = 0;
      while (k < nd - 1 && v > CUT[k]) k++;
      first[i] = DARK[k];
    }
  }
  // flat patches with stair-step edges, not a dither; a feature (an eye, a nostril) three marks off its patch is kept
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < sc; i++) {
      cnt.fill(0);
      for (let b = -1; b <= 1; b++)
        for (let a = -1; a <= 1; a++) cnt[first[Math.min(rows - 1, Math.max(0, j + b)) * sc + Math.min(sc - 1, Math.max(0, i + a))]]++;
      const own = first[j * sc + i];
      let best = own;
      for (let l = 0; l < cnt.length; l++) if (cnt[l] >= 5) best = l;
      out[j * sc + i] = Math.abs(best - own) >= 3 && cnt[own] >= 2 ? own : best;
    }
  return out;
}

/**
 * Where each typed cell's mark lands, cols × rows, four floats a cell: its sprite's left and top in full pixels
 * (whole ones: no resampling blur), its sprite (mark × VARIANTS + variant, plus 64 for the second ink) and its ink.
 * Strike (0..1) is how unevenly the typist strikes: carriage drift, jitter and ink fading in and out.
 */
export function cellsOf(marks: Uint8Array, sheet: Sheet, W: number, sprite: { readonly width: number; readonly height: number }, seed: number, strike: number, two: boolean): Float32Array {
  const { rows, ph, pc, cols, ox, sc } = sheet, st = strike, out = new Float32Array(cols * rows * 4);
  const sm = (t: number) => t * t * (3 - 2 * t);
  const fadeAt = (X: number, Y: number) => {
    const u = X / (pc * 9), w = Y / (ph * 6), i = Math.floor(u), j = Math.floor(w), su = sm(u - i), sw = sm(w - j);
    const a = ghash(i, j, seed), b = ghash(i + 1, j, seed), c = ghash(i, j + 1, seed), e = ghash(i + 1, j + 1, seed);
    return a + (b - a) * su + (c - a) * sw + (a - b - c + e) * su * sw;
  };
  for (let j = 0; j < rows; j++) {
    const cy = (j + 0.5) * ph, line = (ghash(j, 3, seed) - 0.5) * DRIFT * pc * st;
    for (let i = 0; i < cols; i++) {
      const cx = ox + i * pc, mark = marks[j * sc + Math.min(sc - 1, Math.max(0, Math.floor((cx / W) * sc)))];
      const h1 = ghash(i, j, seed + 1), h2 = ghash(i, j, seed + 2), h3 = ghash(i, j, seed + 3), k = (j * cols + i) * 4;
      out[k] = Math.round(cx - sprite.width / 2 + line + (h3 - 0.5) * OFF_X * pc * st);
      out[k + 1] = Math.round(cy - sprite.height / 2 + (h2 - 0.5) * OFF_Y * ph * st);
      out[k + 2] = mark * VARIANTS + ((h1 * VARIANTS) | 0) + (two && mark <= 1 ? 64 : 0); // two-colour ribbon: the field in red
      out[k + 3] = Math.min(1, (0.86 + 0.14 * h2) * (1 - 0.18 * st * fadeAt(cx, cy)) + 0.1 * (1 - st));
    }
  }
  return out;
}

type Atlas = { readonly bytes: Uint8Array; readonly width: number; readonly height: number; readonly sprite: { readonly width: number; readonly height: number } };

/** The marks drawn for a sheet: VARIANTS sprites across, one row of them a mark, each sprite's ink as alpha bytes. */
function drawAtlas(sheet: Sheet, strike: number, seed: number, family: string): Atlas {
  const { pc, ph } = sheet, st = strike, SW = Math.ceil(pc * 1.5) + 4, SH = Math.ceil(ph * 1.6) + 4;
  const x = new OffscreenCanvas(SW, SH).getContext("2d", { willReadFrequently: true });
  if (!x) throw new Error("No 2D canvas to type on.");
  x.font = `500 100px ${family}`;
  const em = pc / (x.measureText("M").width / 100 || 0.6); // the font's advance fills a column, as type is cut for its pitch
  x.font = `500 ${em}px ${family}`;
  x.textAlign = "left";
  x.textBaseline = "alphabetic";
  const adv = x.measureText("M").width, cap = x.measureText("H").actualBoundingBoxAscent; // capitals centred on the row
  const R = mulberry32(seed * 7919 + 17), sig = 0.035 * ph, passes = sig < 0.45 ? 0 : Math.max(1, Math.round(2 * sig * sig)); // small sheets stay crisp
  const width = SW * VARIANTS, height = SH * MARKS.length, bytes = new Uint8Array(width * height);
  MARKS.forEach((recipe, m) => {
    for (let v = 0; v < VARIANTS; v++) {
      x.globalCompositeOperation = "source-over";
      x.fillStyle = "#fff";
      x.fillRect(0, 0, SW, SH);
      x.globalCompositeOperation = "multiply";
      for (const [glyph, strikes] of recipe)
        for (let t = 0; t < strikes; t++) {
          const jx = (R() - 0.5) * (t ? 0.012 : 0.03) * pc * (0.3 + st), jy = (R() - 0.5) * (t ? 0.01 : 0.025) * ph * (0.3 + st); // each strike lands a touch apart
          x.fillStyle = `rgba(0,0,0,${INK * (1 - 0.32 * st * R())})`;
          x.fillText(glyph, SW / 2 - adv / 2 + jx, SH / 2 + cap / 2 + jy);
        }
      // ink: how dark the strikes left the white; uneven typebar pressure across the letter; the ribbon's grain; spread
      const d = x.getImageData(0, 0, SW, SH).data, A = new Float32Array(SW * SH);
      const ang = R() * Math.PI * 2, gx = Math.cos(ang), gy = Math.sin(ang), tilt = 0.35 * st * R();
      for (let y = 0, i = 0; y < SH; y++)
        for (let X = 0; X < SW; X++, i++) {
          const fade = 1 - tilt * (0.5 + (gx * (X - SW / 2)) / pc + (gy * (y - SH / 2)) / ph);
          A[i] = (1 - d[i * 4] / 255) * Math.max(0, fade) * (1 - 0.3 * st * ghash(X, y, v * 31 + seed));
        }
      let F: Float32Array = A;
      for (let p = 0; p < passes; p++) {
        const B = blur(F, SW, SH, 1);
        for (let i = 0; i < B.length; i++) B[i] = 0.3 * B[i] + 0.7 * F[i];
        F = B;
      }
      for (let y = 0; y < SH; y++) for (let X = 0; X < SW; X++) bytes[(m * SH + y) * width + v * SW + X] = Math.min(255, Math.round(F[y * SW + X] * 255 * 1.08));
    }
  });
  return { bytes, width, height, sprite: { width: SW, height: SH } };
}

const atlases = new Map<string, Atlas>();

/** The atlas for a sheet, kept for the last few sheets: a drag of anything but Rows, Strike or the seed reuses it. */
function atlasOf(sheet: Sheet, strike: number, seed: number, family: string): Atlas {
  const key = `${sheet.ph}|${sheet.pc}|${strike}|${seed}|${family}`;
  let atlas = atlases.get(key);
  if (atlas) atlases.delete(key);
  else atlas = drawAtlas(sheet, strike, seed, family);
  atlases.set(key, atlas);
  if (atlases.size > 4) atlases.delete(atlases.keys().next().value!);
  return atlas;
}

/** How many cells either way a pixel's marks can come from: a sprite reaches past its own cell. */
const reachOf = (half: number, drift: number, pitch: number) => Math.min(2, Math.max(1, Math.ceil((half + drift + 1) / pitch + 0.5) - 1));

const SHEET = `
uniform vec2 u_full; // the layout's size, in the pixels at counts
uniform vec2 u_pitch; // a column and a row, in those pixels
uniform float u_ox; // the first column's centre
uniform ivec2 u_sprite, u_reach;
uniform sampler2D u_cells; // cols × rows: a sprite's left and top, its sprite (+64 for the second ink), its ink
uniform sampler2D u_marks; // the atlas: ${VARIANTS} sprites across, a row of them a mark
uniform vec3 u_paper, u_ink, u_ink2;
vec3 typed(vec2 at) {
  ivec2 p = ivec2(floor(at + 0.5)), grid = textureSize(u_cells, 0);
  int i0 = int(floor((float(p.x) + 0.5 - u_ox) / u_pitch.x + 0.5)), j0 = int(floor((float(p.y) + 0.5) / u_pitch.y));
  vec3 col = u_paper;
  for (int dj = -2; dj <= 2; dj++) {
    if (abs(dj) > u_reach.y) continue;
    for (int di = -2; di <= 2; di++) {
      if (abs(di) > u_reach.x) continue;
      ivec2 c = ivec2(i0 + di, j0 + dj);
      if (c.x < 0 || c.y < 0 || c.x >= grid.x || c.y >= grid.y) continue;
      vec4 cell = texelFetch(u_cells, c, 0);
      ivec2 q = p - ivec2(cell.xy);
      if (q.x < 0 || q.y < 0 || q.x >= u_sprite.x || q.y >= u_sprite.y) continue;
      int s = int(cell.z + 0.5), second = s / 64, m = s - second * 64;
      float a = texelFetch(u_marks, ivec2((m % ${VARIANTS}) * u_sprite.x + q.x, (m / ${VARIANTS}) * u_sprite.y + q.y), 0).r * cell.w;
      col *= 1.0 - a * (1.0 - (second == 1 ? u_ink2 : u_ink));
    }
  }
  return col;
}
${averagedMain("typed")}`;

const typewriter: Effect = {
  shaders: [SHEET],
  async render(gpu, input) {
    const { width: W, height: H } = input.full, { values, tone, colours, size } = input;
    const sheet = sheetOf(W, H, num(values, "detail")), st = num(values, "strike"), ribbon = choice(values, "ribbon");
    const T = toned(fieldEAOf(readGrid(gpu, input.source, sheet.sc, sheet.rows), sheet.sc, sheet.rows, 1.2), tone.contrast, tone.light);
    const V = new Float32Array(T.length);
    for (let i = 0; i < T.length; i++) V[i] = tone.invert ? T[i] : 1 - T[i];
    const B = blur(V, sheet.sc, sheet.rows, 1);
    for (let i = 0; i < V.length; i++) V[i] = 0.55 * V[i] + 0.45 * B[i]; // lightly evened into patches
    const marks = typedMarks(V, sheet.sc, sheet.rows, num(values, "tones"), num(values, "field"));
    const atlas = atlasOf(sheet, st, input.seed, await monoFamily()), { sprite } = atlas;
    const cells = gpu.upload(sheet.cols, sheet.rows, "rgba32f", cellsOf(marks, sheet, W, sprite, input.seed, st, ribbon === "two"));
    const ink = (ribbon === "red" ? colours.ink2 : colours.ink).map((v) => v / 255), ink2 = (ribbon === "black" ? colours.ink : colours.ink2).map((v) => v / 255);
    const marked = gpu.upload(atlas.width, atlas.height, "r8", atlas.bytes), out = gpu.target(size.width, size.height);
    gpu.draw(SHEET, out, {
      u_full: [W, H],
      u_pitch: [sheet.pc, sheet.ph],
      u_ox: sheet.ox,
      u_sprite: [sprite.width, sprite.height],
      u_reach: [reachOf(sprite.width / 2, ((DRIFT + OFF_X) / 2) * sheet.pc, sheet.pc), reachOf(sprite.height / 2, (OFF_Y / 2) * sheet.ph, sheet.ph)],
      u_cells: cells,
      u_marks: marked,
      u_paper: colours.paper.map((v) => v / 255),
      u_ink: ink,
      u_ink2: ink2,
    });
    gpu.release(cells);
    gpu.release(marked);
    return out;
  },
};

export default typewriter;
