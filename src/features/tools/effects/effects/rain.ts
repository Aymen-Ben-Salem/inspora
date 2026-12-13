import { choice, type Effect, num } from "../engine/effect";
import { averagedMain } from "../engine/helpers/averaged";
import { monoFamily } from "../engine/helpers/fonts";
import { groundModel } from "../engine/helpers/ground";
import { type Kept, keptFor } from "../engine/helpers/kept";
import { readGrid } from "../engine/helpers/read";
import { bilinear, blur, clamp01, smooth, steadyTone, tunedColours } from "../engine/grid";
import type { Gpu, Surface } from "../engine/gpu/gpu";
import { boxBlur, resize } from "../engine/gpu/passes";
import { ghash, mulberry32 } from "../engine/random";

// Digital rain: the picture rewritten as falling code. The picture is graded to one dark hue and dimmed, mottled like
// thinned-out points of light; over it fall columns of glyphs, only where the picture has light. Every column carries
// drops: a drop's lowest glyph is its head (near white, haloed), the glyphs above it fade back into the tint, and the
// column below a head stays dark until the next drop. Three glyph sizes interleave, as if some stood nearer. All of it
// is light added into one buffer, softened a little, and the sum of picture and glyph light runs through one ramp:
// paper, tint, heads. Ported from his `drawRain` with its Nov 29 fix (effects.js at dd71277). The katakana are drawn
// from his strokes, so no font on the device has to hold them; digits and letters are set in DM Mono. The CPU plays his
// seeded sequences out into the glyphs, the specks and the sparkles; the GPU lays them on as sprites and grades.
//
// For speed, what a step of a drag does not change is kept: the glyph atlases and the round lights stay on the GPU,
// the specks and sparkles (which hang on the light and the seed, not on the glyphs) stay on the CPU. A draft
// reads its glyphs from an atlas of the next size up a ladder, so a drag of Glyph size draws an atlas a few times,
// not three on every step.

/** Katakana as strokes on a 10 × 10 box, y down: polylines of [x, y] points. */
const KANA: readonly (readonly (readonly [number, number])[])[][] = [
  [[[1, 1.5], [9, 1.5], [8, 3.5], [6, 5]], [[5.5, 3.5], [5.5, 6.5], [3, 9.5]]],
  [[[8.5, 1], [5, 4.5], [1.5, 6.5]], [[6, 3.5], [6, 9.5]]],
  [[[5, 0.3], [5, 2]], [[1.5, 2], [1.5, 4]], [[1.5, 2], [8.5, 2], [8.5, 4.5], [6, 8], [3, 9.5]]],
  [[[2, 2], [8, 2]], [[5, 2], [5, 8.5]], [[1, 8.5], [9, 8.5]]],
  [[[1, 3.5], [9, 3.5]], [[6, 1], [6, 9], [4.5, 8.5]], [[6, 4], [3, 7.5], [1, 8.5]]],
  [[[1.5, 3], [8.5, 3], [8.5, 7], [7.5, 9], [6, 8.5]], [[5, 1], [4.5, 5.5], [1.5, 9]]],
  [[[1.5, 3], [8.5, 2.5]], [[1, 6], [9, 5.5]], [[4.5, 0.8], [5.5, 9.5]]],
  [[[4, 0.8], [1.5, 4]], [[3, 2.5], [8.5, 2.5], [7, 6], [3, 9.5]]],
  [[[3.5, 0.8], [1, 4.5]], [[2.5, 3], [9, 3]], [[6.5, 3], [6, 6.5], [3.5, 9.5]]],
  [[[1.5, 2], [8.5, 2], [8.5, 8.5], [1.5, 8.5]]],
  [[[1, 3.5], [9, 3.5]], [[3, 1], [3, 6]], [[7, 1], [7, 6.5], [4.5, 9.5]]],
  [[[1.5, 1.5], [3, 2.5]], [[1, 4.5], [2.5, 5.5]], [[1.5, 9], [5.5, 7], [8.5, 2.5]]],
  [[[2, 1.5], [8, 1.5], [5, 6], [1.5, 9.5]], [[5.5, 6], [8.5, 9]]],
  [[[1, 4.5], [9, 3.5], [7, 6]], [[3.5, 1], [3.5, 8.5], [4.5, 9], [8.5, 9]]],
  [[[1.5, 2.5], [3, 5]], [[8.5, 1.5], [7, 6], [3.5, 9.5]]],
  [[[4, 0.8], [1.5, 4]], [[3, 2.5], [8.5, 2.5], [7, 6], [3, 9.5]], [[3.5, 5], [7, 6.5]]],
  [[[8, 1], [2, 2.5]], [[1, 5], [9, 5]], [[5, 2.2], [5, 7], [3, 9.5]]],
  [[[1, 2], [2, 4]], [[4, 1.5], [5, 3.5]], [[8.5, 1.5], [7, 6], [3.5, 9.5]]],
  [[[2, 1.5], [8, 1.5]], [[1, 4.5], [9, 4.5]], [[5, 4.5], [5, 7], [3, 9.5]]],
  [[[3.5, 0.8], [3.5, 9.5]], [[3.5, 4.5], [8, 6.5]]],
  [[[1, 3.5], [9, 3.5]], [[5.5, 1], [5.5, 6], [3, 9.5]]],
  [[[2, 2.5], [8, 2.5]], [[1, 8], [9, 8]]],
  [[[1.5, 1.5], [8, 1.5], [6, 6], [1.5, 9.5]], [[3, 4.5], [8, 8.5]]],
  [[[5, 0.3], [5, 2]], [[1.5, 2], [8, 2], [1.5, 7]], [[5, 4.5], [5, 9.5]], [[6.5, 5.5], [8.5, 7.5]]],
  [[[3.5, 2], [1, 8]], [[6, 2], [9, 8.5]]],
  [[[2, 1], [2, 8.5], [8.5, 8.5]], [[2, 5], [7.5, 3.5]]],
  [[[1.5, 2], [8.5, 2], [7, 6], [3, 9.5]]],
  [[[1, 6], [3.5, 3], [9, 8]]],
  [[[1, 3.5], [9, 3.5]], [[5, 1], [5, 9], [4, 8.5]], [[3, 5.5], [1, 8]], [[7, 5.5], [9, 8]]],
  [[[1, 2], [9, 2], [5.5, 6.5]], [[3.5, 5], [6.5, 9]]],
  [[[2.5, 1.5], [7.5, 2.5]], [[2.5, 4.5], [7, 5.5]], [[1.5, 7.5], [8, 9]]],
  [[[4.5, 1], [1.5, 8.5], [8, 7.5]], [[6.5, 5.5], [8.5, 9]]],
  [[[7.5, 1], [6, 5.5], [2, 9]], [[2.5, 3.5], [8, 8]]],
  [[[2, 2], [8, 2]], [[1, 5], [9, 5]], [[4.5, 2], [4.5, 8.5], [5.5, 9], [8.5, 9]]],
  [[[1, 4], [9, 3], [7, 5.5]], [[3, 1], [5, 9.5]]],
  [[[2, 3], [7.5, 3], [7, 8.5]], [[1, 8.5], [9, 8.5]]],
  [[[1.5, 1.5], [8.5, 1.5], [8.5, 9], [1.5, 9]], [[2, 5], [8.5, 5]]],
  [[[2, 1.5], [8, 1.5]], [[1.5, 4], [8.5, 4], [7, 7], [3.5, 9.5]]],
  [[[2.5, 1.5], [2.5, 6]], [[7.5, 1], [7.5, 6], [5, 9.5]]],
  [[[3.5, 1.5], [3, 6], [1, 9]], [[6, 1], [6, 9], [9, 6.5]]],
  [[[2.5, 1], [2.5, 9], [9, 5]]],
  [[[1.5, 2], [8.5, 2], [8.5, 8.5], [1.5, 8.5], [1.5, 2]]],
  [[[1.5, 1.5], [1.5, 4]], [[1.5, 2], [8.5, 2], [8, 5.5], [4, 9.5]]],
  [[[1.5, 2], [3.5, 3.5]], [[1.5, 9], [5.5, 7], [8.5, 2.5]]],
];

/** The characters set in DM Mono for each choice of Glyphs. */
const TYPE: Record<string, string> = { matrix: "0123456789ZTEXNA:=*+<", latin: "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789", digits: "0123456789" };

/** A glyph of the atlas: a kana (by index, maybe mirrored) or a character. */
type Glyph = { kana: number; mirrored: boolean } | { char: string };

/** The glyphs a choice of Glyphs draws from, in his order: with Code, each kana twice and once mirrored, then the type. */
export function glyphsOf(set: string): Glyph[] {
  const out: Glyph[] = [];
  if (set === "matrix") for (let i = 0; i < KANA.length; i++) out.push({ kana: i, mirrored: false }, { kana: i, mirrored: false }, { kana: i, mirrored: true });
  for (const char of TYPE[set] ?? TYPE.matrix) out.push({ char });
  return out;
}

export type RainLayer = {
  /** The glyphs' size, full-render pixels. */
  gpx: number;
  /** Four numbers a glyph: its centre, its index among the glyphs, its opacity. */
  glyphs: number[];
};

export type Rain = {
  layers: RainLayer[];
  /** Four numbers a light: its centre, radius and opacity, full-render pixels. Dots have a solid core; halos are soft. */
  dots: number[];
  halos: number[];
};

type Settings = { size: number; density: number; tail: number; depth: number };

/**
 * The rain on a W × H render: which glyph falls where and how bright, and the specks and sparkles, from the seed and
 * the light at a point (0..1). His sequences, played out in his order, so a seed gives his rain.
 */
export function rainOf(seed: number, s: Settings, count: number, W: number, H: number, lightAt: (x: number, y: number) => number): Rain {
  const glyphs = rainGlyphs(seed, s, count, W, H, lightAt), lights = lightsAt(allLights(seed, Math.max(1, s.density), W, H, lightAt), s.density, W, H);
  return { layers: glyphs.layers, dots: lights.dots, halos: glyphs.halos.concat(lights.halos) };
}

/** The falling glyphs, layer by layer, and the halos of their heads. */
function rainGlyphs(seed: number, s: Settings, count: number, W: number, H: number, lightAt: (x: number, y: number) => number): Pick<Rain, "layers" | "halos"> {
  const dep = s.depth, dens = s.density, layers: RainLayer[] = [], halos: number[] = [];
  const LAYERS = [
    { k: 0.3, on: dep, a: 0.75, id: 1 }, // far dots
    { k: 0.55, on: 0.95 * dep, a: 0.85, id: 2 },
    { k: 1, on: 0.85 + 0.15 * (1 - dep), a: 1, id: 3 }, // near
  ];
  for (const Ly of LAYERS) {
    if (Ly.on <= 0.001) continue;
    const gpx = Math.max(3, s.size * H * Ly.k), pitch = gpx * (Ly.k < 0.5 ? 0.95 : 0.85), rp = gpx * (Ly.k < 0.5 ? 0.95 : 1.08), cols = Math.ceil(W / pitch) + 1, R = Math.ceil(H / rp) + 2;
    const T = Math.max(2, (s.tail * H * (0.45 + 0.55 * Ly.k)) / rp), random = mulberry32(seed * 977 + Ly.id * 31), far = Ly.id === 1;
    const B = new Float32Array(R), head = new Uint8Array(R), glyphs: number[] = [];
    for (let i = 0; i < cols; i++) {
      const cr = random(), ph = random(), jit = random();
      if (cr >= Ly.on) continue;
      const cx0 = (i + 0.5 + (jit - 0.5) * 0.35) * pitch, y0 = -ph * rp;
      // drops down this column: a head, its tail above, a dark gap below, the next drop
      B.fill(0.08);
      head.fill(0);
      for (let j = -Math.floor(random() * T * 1.5); j < R; ) {
        const len = Math.max(2, T * (0.45 + 1.1 * random())), h = Math.round(j + len);
        for (let q = Math.max(0, Math.ceil(j)); q <= h && q < R; q++) B[q] = Math.max(B[q], 0.12 + 0.88 * ((q - j) / len) ** 1.1);
        if (h >= 0 && h < R) head[h] = 1;
        const gap = Math.max(1, len * (0.1 + 0.85 * random()));
        for (let q = h + 1; q <= h + gap && q < R; q++) if (q >= 0) B[q] = Math.min(B[q], 0.02);
        j = h + 1 + gap;
      }
      for (let q = 0; q < R; q++) {
        const py = y0 + q * rp;
        if (py < -rp || py > H + rp) continue;
        // a glyph falls where its draw is under the light's share of the column's own: the share is 1 at most, so
        // most of the glyphs that don't fall are known before the light is read
        const b = B[q], most = Math.min(1, dens * (0.55 + 3 * b)), draw = ghash(i * 7 + Ly.id, q, seed);
        if (draw >= most) continue;
        const l = lightAt(cx0, py), dark = far && b > 0.3 ? 0.3 : 0; // the far columns keep a sparse, dim streak in the dark
        const pres = Math.max(smooth(0.06, 0.55, l), dark);
        if (draw >= pres * most) continue;
        const lit = far ? Math.max(dark, 0.22 + 0.78 * smooth(0.04, 0.6, l)) : 0.06 + 0.94 * smooth(0.06, 0.9, l) ** 1.5; // far dots stay bright points on dim surfaces
        const a = Math.min(1, head[q] ? 0.2 + 1.1 * lit : (0.3 + 0.7 * b) * lit * Ly.a);
        if (a < 0.02) continue;
        glyphs.push(cx0, py, Math.floor(ghash(i, q * 3 + Ly.id, seed + 5) * count), a);
        if (head[q]) halos.push(cx0, py, gpx * (0.7 + 0.3 * Ly.k), Math.min(1, 0.55 * lit));
      }
    }
    layers.push({ gpx, glyphs });
  }
  return { layers, halos };
}

/**
 * The specks and the sparkles at a Density, the most a draw asks for, each with the turn of its sequence it came on.
 * A lower Density plays the same sequences for fewer turns, so its lights are the first of these.
 */
type Lights = { specks: number[]; speckTurn: number[]; sparkles: number[]; halos: number[]; sparkleTurn: number[] };

/** How many specks and sparkles his sequences run to at a Density. */
const speckTurns = (dens: number, W: number, H: number) => Math.round((W / H) * 14000 * (0.3 + dens));
const sparkleTurns = (dens: number, W: number, H: number) => Math.round((W / H) * 60 * (0.3 + dens));

function allLights(seed: number, dens: number, W: number, H: number, lightAt: (x: number, y: number) => number): Lights {
  const specks: number[] = [], speckTurn: number[] = [], sparkles: number[] = [], halos: number[] = [], sparkleTurn: number[] = [];
  {
    // specks: the points of light that did not become glyphs, more of them where the picture is lit
    const random = mulberry32(seed * 59 + 3), m = speckTurns(dens, W, H), sp = Math.max(0.3, H * 0.0016);
    for (let q = 0; q < m; q++) {
      const px = random() * W, py = random() * H, l = lightAt(px, py), t = random();
      if (random() > 0.03 + l ** 1.5) continue;
      const z = sp * (0.6 + 1.4 * t * t), a = Math.min(1, (0.3 + 0.9 * random() ** 4) * (0.3 + 0.7 * l));
      specks.push(px, py, z * 1.7, a);
      speckTurn.push(q);
    }
  }
  {
    // sparkles: a few big bright points, only on the lit parts
    const random = mulberry32(seed * 83 + 11), m = sparkleTurns(dens, W, H);
    for (let q = 0; q < m; q++) {
      const px = random() * W, py = random() * H, l = lightAt(px, py), t = random();
      if (random() > smooth(0.25, 0.8, l)) continue;
      const z = H * (0.004 + 0.008 * t * t);
      sparkles.push(px, py, z, 0.6 + 0.4 * l);
      halos.push(px, py, z * 3, 0.35);
      sparkleTurn.push(q);
    }
  }
  return { specks, speckTurn, sparkles, halos, sparkleTurn };
}

/** The lights of a draw at a Density no higher than `all` was played to: the dots (specks, then sparkles) and the sparkles' halos. */
function lightsAt(all: Lights, dens: number, W: number, H: number): Pick<Rain, "dots" | "halos"> {
  const before = (turns: number[], m: number) => {
    let a = 0, b = turns.length;
    while (a < b) {
      const mid = (a + b) >> 1;
      if (turns[mid] < m) a = mid + 1;
      else b = mid;
    }
    return a * 4;
  };
  const specks = before(all.speckTurn, speckTurns(dens, W, H)), sparkles = before(all.sparkleTurn, sparkleTurns(dens, W, H));
  return { dots: all.specks.slice(0, specks).concat(all.sparkles.slice(0, sparkles)), halos: all.halos.slice(0, sparkles) };
}

/**
 * The light under the rain, a grid about 420 rows tall: the toned picture's luma stretched between its 1st and 99th
 * percentiles, and on a plain ground (unless inverted) turned into the distance from the ground, so the subject rains
 * and the ground goes dark.
 */
export function rainLight(grid: ArrayLike<number>, cols: number, rows: number, tone: { contrast: number; light: number; invert: boolean }): Float32Array {
  // grid.ts `tunedColours` a byte at a time: a channel's tuned value depends on its byte alone
  const n = cols * rows, tuned = new Float32Array(256), L = new Float32Array(n), hist = new Uint32Array(256);
  for (let v = 0; v < 256; v++) tuned[v] = tunedColours([v, 0, 0, 0], tone)[0];
  for (let i = 0; i < n; i++) {
    const l = (0.2126 * tuned[grid[i * 4]] + 0.7152 * tuned[grid[i * 4 + 1]] + 0.0722 * tuned[grid[i * 4 + 2]]) / 255;
    L[i] = l;
    hist[Math.min(255, (l * 255) | 0)]++;
  }
  let lo = 0, hi = 255;
  for (let k = 0; lo < 255 && (k += hist[lo]) < n * 0.01; ) lo++;
  for (let k = 0; hi > 0 && (k += hist[hi]) < n * 0.01; ) hi--;
  const span = Math.max(0.2, (hi - lo) / 255), a0 = Math.min(lo / 255, 1 - span);
  for (let i = 0; i < n; i++) L[i] = clamp01((L[i] - a0) / span);
  if (tone.invert) return L;
  const { k, distance } = groundModel(L, cols, rows);
  if (distance) for (let i = 0; i < n; i++) L[i] += (distance[i] - L[i]) * k;
  return L;
}

/** A glyph atlas on the GPU: its cells' size and count to a row, and the glyph size it was drawn at. */
type Atlas = { surface: Surface; cw: number; ch: number; per: number; gpx: number };

/** An atlas cell's size at `gpx` pixels, and the cells to a row. */
const atlasCells = (gpx: number) => ({ cw: Math.ceil(gpx * 0.78) + 4, ch: Math.ceil(gpx * 1.05) + 4, per: 16 });

/** What the kept atlases hang on (gpu.kept): nothing but their set, size and family. */
const ATLASES = {};

/** The glyph sizes a draft's atlases are drawn at: half an octave apart. */
const ladder = (gpx: number) => 2 ** (Math.ceil(Math.log2(gpx) * 2) / 2);

/**
 * The atlas of a glyph set at `gpx` pixels, on the GPU with its mip levels, kept between draws by set, size and
 * family while it is spare (gpu.kept): a drag of anything but Glyph size or Glyphs reads the same ones.
 */
function glyphAtlas(gpu: Gpu, set: string, gpx: number, family: string): Atlas {
  const surface = gpu.kept(ATLASES, `${set}|${gpx}|${family}`, () => {
    const drawn = drawAtlas(glyphsOf(set), gpx, family);
    return gpu.upload(drawn.width, drawn.height, "rgba8", drawn.data);
  });
  gpu.mipmaps(surface); // a draft reads it averaged down
  return { surface, ...atlasCells(gpx), gpx };
}

/** Every glyph once at `gpx` pixels, white on clear, in cells 16 to a row: bytes with white in every texel, coverage in alpha. */
function drawAtlas(glyphs: readonly Glyph[], gpx: number, family: string) {
  const { cw, ch, per } = atlasCells(gpx), width = cw * per, height = ch * Math.ceil(glyphs.length / per);
  const canvas = new OffscreenCanvas(width, height), g = canvas.getContext("2d", { willReadFrequently: true });
  if (!g) throw new Error("No 2D canvas to draw the glyphs on.");
  g.fillStyle = "#fff";
  g.lineCap = "round";
  g.lineJoin = "round";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.font = `500 ${(gpx * 1.08).toFixed(2)}px ${family}`;
  const bw = gpx * 0.6, bh = gpx * 0.8, lw = gpx * 0.095;
  g.lineWidth = Math.max(0.8, lw);
  g.strokeStyle = lw < 0.8 ? `rgba(255,255,255,${(lw / 0.8).toFixed(3)})` : "#fff"; // a hairline keeps its ink by alpha, not width: a small preview is no brighter than a large export
  glyphs.forEach((glyph, q) => {
    g.save();
    g.translate((q % per) * cw + cw / 2, Math.floor(q / per) * ch + ch / 2);
    if ("kana" in glyph) {
      if (glyph.mirrored) g.scale(-1, 1);
      g.beginPath();
      for (const stroke of KANA[glyph.kana])
        stroke.forEach(([px, py], k) => {
          const X = (px / 10 - 0.5) * bw, Y = (py / 10 - 0.5) * bh;
          if (k) g.lineTo(X, Y);
          else g.moveTo(X, Y);
        });
      g.stroke();
    } else g.fillText(glyph.char, 0, gpx * 0.02);
    g.restore();
  });
  const data = g.getImageData(0, 0, width, height).data;
  for (let i = 0; i < data.length; i += 4) data[i] = data[i + 1] = data[i + 2] = 255;
  return { data, width, height };
}

/** Two round lights, 128 texels across, in one atlas: the dot (a solid core, a soft edge), then the halo. */
let lightsKept: Uint8Array | null = null;
function lightsAtlas(): Uint8Array {
  if (lightsKept) return lightsKept;
  const S = 128, out = (lightsKept = new Uint8Array(S * 2 * S * 4));
  const stops = [
    [[0, 1], [0.35, 0.9], [0.6, 0.25], [1, 0]],
    [[0, 1], [0.15, 0.55], [0.45, 0.12], [1, 0]],
  ];
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S * 2; x++) {
      const st = stops[x < S ? 0 : 1], r = Math.hypot((x % S) + 0.5 - S / 2, y + 0.5 - S / 2) / (S / 2);
      let a = 0;
      for (let k = 1; k < st.length; k++)
        if (r <= st[k][0]) {
          a = st[k - 1][1] + ((st[k][1] - st[k - 1][1]) * (r - st[k - 1][0])) / (st[k][0] - st[k - 1][0]);
          break;
        }
      const o = (y * S * 2 + x) * 4;
      out[o] = out[o + 1] = out[o + 2] = 255;
      out[o + 3] = Math.round(a * 255);
    }
  return out;
}

/** A white sprite's record for gpu.marks: its centre, size, atlas cell and opacity. */
function mark(marks: Float32Array, i: number, x: number, y: number, w: number, h: number, cell: number, alpha: number) {
  const o = i * 9;
  marks[o] = x;
  marks[o + 1] = y;
  marks[o + 2] = w;
  marks[o + 3] = h;
  marks[o + 4] = cell;
  marks[o + 5] = alpha;
  marks[o + 6] = marks[o + 7] = marks[o + 8] = 255;
}

/** The round lights' atlas on the GPU, with its mip levels: a light 128 texels across is often drawn a few pixels across. */
function lightsSurface(gpu: Gpu): Surface {
  const surface = gpu.uploadKept(256, 128, "rgba8", lightsAtlas());
  gpu.mipmaps(surface);
  return surface;
}

/** v ** 0.8 for v in 0..1, read between 4096 steps: a draw lifts the light tens of thousands of times. */
const LIFT = Float64Array.from({ length: 4098 }, (_, i) => (i / 4096) ** 0.8);

const lightsOf: Kept<{ G: Float32Array; LG: Float32Array }> = new WeakMap(), dotsOf: Kept<Lights> = new WeakMap();

const BLACK = `
void main() { o_col = vec4(0.0, 0.0, 0.0, 1.0); }`;

const GRADE = `
uniform vec2 u_full;
uniform sampler2D u_light;   // the light grid, a cell u_gq pixels
uniform float u_gq;
uniform sampler2D u_speck;   // the mottle's noise, a cell u_sq pixels; the coarse mottle reads a part of it enlarged
uniform float u_sq;
uniform vec4 u_coarse;
uniform sampler2D u_glyphs;  // the glyphs' light, at the size drawn
uniform sampler2D u_soft;    // and softened, at half that
uniform float u_pic;
uniform vec3 u_paper;
uniform vec3 u_tint;
uniform vec3 u_heads;
vec3 ramp(float v) {
  vec3 a = mix(u_paper, u_tint, clamp(v / 0.5, 0.0, 1.0));
  vec3 b = mix(u_tint, u_heads, pow(clamp((v - 0.5) / 0.5, 0.0, 1.0), 1.15));
  vec3 c = mix(u_heads, vec3(255.0), clamp((v - 1.0) / 0.25, 0.0, 1.0) * 0.25);
  return (v < 0.5 ? a : v < 1.0 ? b : c) / 255.0;
}
vec3 shade(vec2 at) {
  vec2 P = at + 0.5, d = P * u_size / u_full;
  float lb = max(bilin(u_light, P / u_gq).r, 0.0);
  float nv = mix(bilin(u_speck, P / u_sq).r, bilin(u_speck, u_coarse.xy + P * u_coarse.zw).r, 0.55);
  float gd = texelFetch(u_glyphs, ivec2(min(floor(d), u_size - 1.0)), 0).r;
  float sg = bilin(u_soft, P * vec2(textureSize(u_soft, 0)) / u_full).r;
  return ramp(min(1.25, u_pic * 0.7 * pow(lb, 1.7) * (0.3 + 1.2 * nv) + gd * 0.85 + 0.9 * sg));
}
${averagedMain("shade")}`;

/** The mottle's seeded noise, nw × nh bytes, kept for the last seed and size. */
let mottleKept: { key: string; noise: Uint8Array } | null = null;
function mottle(seed: number, nw: number, nh: number): Uint8Array {
  const key = `${seed}|${nw}|${nh}`;
  if (mottleKept?.key === key) return mottleKept.noise;
  const random = mulberry32(seed * 131 + 17), noise = new Uint8Array(nw * nh);
  for (let i = 0; i < noise.length; i++) noise[i] = Math.round(random() ** 1.3 * 255);
  mottleKept = { key, noise };
  return noise;
}

const rainEffect: Effect = {
  shaders: [BLACK, GRADE],
  async render(gpu, input) {
    const { width: W, height: H } = input.full, { values, colours } = input, w = input.size.width, h = input.size.height, kx = w / W, ky = h / H;
    // the light, on a grid about 420 rows tall
    const gq = Math.max(1, H / 420), gw = Math.max(2, Math.round(W / gq)), gh = Math.max(2, Math.round(H / gq));
    const family = await monoFamily(); // before any surface: a font that fails leaves none behind
    const lightGrid = readGrid(gpu, input.source, gw, gh), tone = steadyTone(input.tone), toned = `${tone.contrast}|${tone.light}|${tone.invert}`; // a redraw a hair apart keeps the light
    const { G, LG } = keptFor(lightsOf, lightGrid, toned, () => {
      const G = rainLight(lightGrid, gw, gh, tone);
      return { G, LG: blur(G, gw, gh, 1) };
    });
    // a little lift, v ** 0.8: a face in mid tone still rains
    const lightAt = (x: number, y: number) => {
      const f = Math.min(1, Math.max(0, bilinear(LG, gw, gh, x / gq, y / gq))) * 4096, i = f | 0;
      return LIFT[i] + (LIFT[i + 1] - LIFT[i]) * (f - i);
    };
    const set = choice(values, "glyphs"), settings = { size: num(values, "size"), density: num(values, "density"), tail: num(values, "tail"), depth: num(values, "depth") };
    const rain = rainGlyphs(input.seed, settings, glyphsOf(set).length, W, H, lightAt);
    // the specks and sparkles of the highest Density, kept: a lower one's are the first of them
    const most = Math.max(1, settings.density), all = keptFor(dotsOf, lightGrid, `${toned}|${input.seed}|${W}x${H}|${most}`, () => allLights(input.seed, most, W, H, lightAt), 2);
    const points = lightsAt(all, settings.density, W, H);

    // the glyphs' light: white sprites added on black
    const light = gpu.target(w, h);
    gpu.draw(BLACK, light, {});
    const draft = kx < 1 || ky < 1;
    for (const layer of rain.layers) {
      if (!layer.glyphs.length) continue;
      // set at the full size, and read averaged down by a draft (the atlas's mip levels), so a draft's glyphs are the
      // full ones made smaller; a draft's are set a little larger still, on the ladder
      const atlas = glyphAtlas(gpu, set, draft ? ladder(layer.gpx) : layer.gpx, family), k = layer.gpx / atlas.gpx, n = layer.glyphs.length / 4, marks = new Float32Array(n * 9);
      for (let i = 0; i < n; i++) mark(marks, i, layer.glyphs[i * 4] * kx, layer.glyphs[i * 4 + 1] * ky, atlas.cw * k * kx, atlas.ch * k * ky, layer.glyphs[i * 4 + 2], layer.glyphs[i * 4 + 3]);
      gpu.marks(light, "sprites", marks, "add", { surface: atlas.surface, cell: [atlas.cw, atlas.ch], per: atlas.per });
      gpu.release(atlas.surface);
    }
    const lights = lightsSurface(gpu), round = (list: number[], cell: number) => {
      const n = list.length / 4, marks = new Float32Array(n * 9);
      for (let i = 0; i < n; i++) {
        const r = list[i * 4 + 2];
        mark(marks, i, list[i * 4] * kx, list[i * 4 + 1] * ky, 2 * r * kx, 2 * r * ky, cell, list[i * 4 + 3]);
      }
      gpu.marks(light, "sprites", marks, "add", { surface: lights, cell: [128, 128], per: 2 });
    };
    round(points.dots, 0);
    round(rain.halos, 1);
    round(points.halos, 1);
    gpu.release(lights);

    // their own soft light, from half the full size (a draft's own size), so they read lit, not printed
    const half = resize(gpu, light, Math.ceil(W / 2), Math.ceil(H / 2)), soft = boxBlur(gpu, half, Math.max(1, Math.round(H * 0.0016)), 3);
    gpu.release(half);

    // the mottle: a seeded noise a cell about 0.5% of the height across, and a coarser read of it over it
    const sq = Math.max(1.5, H * 0.005), nw = Math.ceil(W / sq) + 2, nh = Math.ceil(H / sq) + 2, noise = mottle(input.seed, nw, nh);
    const speck = gpu.upload(nw, nh, "r8", noise), grid = gpu.upload(gw, gh, "r32f", G), out = gpu.target(w, h);
    gpu.draw(GRADE, out, {
      u_full: [W, H],
      u_light: grid,
      u_gq: gq,
      u_speck: speck,
      u_sq: sq,
      u_coarse: [nw * 0.37, nh * 0.21, nw / 3 / (W * 1.02), nh / 3 / (H * 1.02)],
      u_glyphs: light,
      u_soft: soft,
      u_pic: num(values, "picture"),
      u_paper: [...colours.paper],
      u_tint: [...colours.ink],
      u_heads: [...colours.ink2],
    });
    gpu.release(light, soft, speck, grid);
    return out;
  },
};

export default rainEffect;
