import { choice, type Effect, num } from "../engine/effect";
import type { FrameRect } from "../engine/framing";
import { windowOf } from "../engine/gpu/passes";
import { blur, clamp01, smooth, toned } from "../engine/grid";
import { averagedMain } from "../engine/helpers/averaged";
import { dither } from "../engine/helpers/cells";
import { softNoise } from "../engine/helpers/fields";
import { monoFamily } from "../engine/helpers/fonts";
import { fieldOf, readGrid } from "../engine/helpers/read";
import { SHADOW_GLSL, sheetShadow } from "../engine/helpers/shadow";
import { subjectOf } from "../engine/helpers/subject";
import { ghash, mulberry32 } from "../engine/random";

// Receipt: the picture printed on a till roll lying on the backdrop. Thermal: one-bit dots through a strong unsharp
// and an Atkinson dither, the roll's banding and fade, a dead dot column or two, torn ends with a cutter's teeth.
// Dot matrix: nine pins a pass, each pass a little off, on green-bar paper with tractor holes. With text, a header,
// an item, a total and a barcode, in DM Mono. Ported from his drawReceipt (as his Nov 29 fix left it: the roll as
// wide as the frame's height allows, the picture's window cropped round the subject and the dead columns kept off
// it), with our own words.
//
// The roll is drawn on the GPU, every part of it worked out where it falls (the paper, the bars, the dots, the
// torn ends, the curl), and its shadow from its shape drawn small and blurred; only the type is drawn on a 2D canvas,
// once a layout, and laid on as a texture.

/** The roll's layout on a frame W × H: its size and place, its margins and the picture's room, in full pixels. */
export type Roll = {
  readonly matrix: boolean;
  readonly text: boolean;
  /** The roll's width and length, and its top left on the frame. */
  readonly sw: number;
  readonly sh: number;
  readonly x0: number;
  readonly y0: number;
  /** Dot matrix: each tractor margin, with its holes. */
  readonly side: number;
  /** The width between the margins, the picture's inset in it, and a hundredth of it. */
  readonly bw: number;
  readonly pad: number;
  readonly u: number;
  /** The type's size and line height. */
  readonly fs: number;
  readonly lh: number;
  /** The header's and the footer's length, and the picture's room between them. */
  readonly hh: number;
  readonly hf: number;
  readonly pw: number;
  readonly ph: number;
};

/** The roll for a frame: Width (0.3..1) sets it against the frame's height; type sized so the picture keeps over half. */
export function rollOf(W: number, H: number, matrix: boolean, strip: number, text: boolean): Roll {
  const sw = Math.min(W * 0.94, H * (0.3 + 0.6 * strip) * (matrix ? 1.4 : 1)), side = matrix ? sw * 0.085 : 0, bw = sw - 2 * side;
  const y0 = matrix ? -2 : H * 0.045, sh = (matrix ? H + 2 : H * 0.955) - y0, pad = bw * 0.08, u = bw / 100;
  const fs = Math.min(u * 3.5, sh / 62), lh = fs * 1.5;
  const hh = text ? (matrix ? lh * 4.6 : lh * 7) : pad * (matrix ? 1 : 1.6), hf = text ? (matrix ? lh * 4.4 : lh * 8.6) : pad * (matrix ? 1 : 1.6);
  const pw = bw - 2 * pad, ph = Math.max(u * 10, sh - hh - hf - (matrix ? H * 0.04 : 0));
  return { matrix, text, sw, sh, x0: W / 2 - sw / 2, y0, side, bw, pad, u, fs, lh, hh, hf, pw, ph };
}

/** The part of the frame printed: the picture's shape on the roll, moved to the subject as far as the estimate is sure of it. */
export function windowFor(roll: Roll, W: number, H: number, subject: { readonly cx: number; readonly cy: number; readonly conf: number }): FrameRect {
  const af = W / H, a = roll.pw / roll.ph, fx = 0.5 + (subject.cx - 0.5) * subject.conf, fy = 0.5 + (subject.cy - 0.5) * subject.conf;
  if (a < af) {
    const w = a / af;
    return { x: Math.max(0, Math.min(1 - w, fx - w / 2)), y: 0, w, h: 1 };
  }
  const h = af / a;
  return { x: 0, y: Math.max(0, Math.min(1 - h, fy - h / 2)), w: 1, h };
}

/** His edgeNoise: 1D noise along one end of the roll, three octaves, 0..1. */
function edgeNoise(n: number, r: () => number): Float32Array {
  const out = new Float32Array(n);
  for (const [f, amp] of [[6, 0.5], [23, 0.3], [97, 0.2]]) {
    const pts = Array.from({ length: f + 2 }, () => r());
    for (let i = 0; i < n; i++) {
      const t = (i / n) * f, i0 = t | 0, u = t - i0, w = u * u * (3 - 2 * u);
      out[i] += amp * (pts[i0] + (pts[i0 + 1] - pts[i0]) * w);
    }
  }
  return out;
}

/** What the seed decides on a roll, drawn in his order from one stream. */
export type RollStream = {
  /** Dot matrix: the first green bar's top and the first tractor hole's centre. */
  readonly bars: number;
  readonly holes: number;
  /** The roll's fade per dot, 0..1, evenly spread. */
  readonly fade: Float32Array;
  /** Dot columns that print nothing (thermal). */
  readonly dead: Uint8Array;
  /** Each dot row's ink (thermal banding). */
  readonly band: Float32Array;
  /** Dot matrix: each pass of nine rows, four floats: offset across, drop, ink, 0. */
  readonly passes: Float32Array;
  /** The barcode's bars and gaps, in units, a bar first. */
  readonly barcode: number[];
  /** The torn ends' noise, a point a tooth. */
  readonly top: Float32Array;
  readonly bottom: Float32Array;
};

/**
 * The seed's roll for a picture of cols × rows dots: `subjectAcross` is how much of the picture's subject lies down
 * each column of its own grid, 0..1, so the dead columns fall in its ground.
 */
export function rollStream(seed: number, roll: Roll, cols: number, rows: number, fadeAmount: number, bandAmount: number, subjectAcross: Float32Array): RollStream {
  const r = mulberry32(seed * 61 + 11), { matrix, lh, side } = roll, pitch = roll.pw / cols;
  let bars = 0, holes = 0;
  if (matrix) {
    bars = (r() * 2 - 1) * lh * 3;
    holes = side * 1.06 * (0.5 + r());
  }
  const fade = softNoise(cols, rows, Math.round(rows * 0.18), r), dead = new Uint8Array(cols), n = subjectAcross.length;
  for (let i = 0; i < r() * 2.2; i++) {
    // a dead dot or two, a single dot wide: in the picture's ground, not through the subject
    const t0 = 0.15 + 0.7 * r();
    let bt = t0, be = 1e9;
    for (let t = 0.06; t <= 0.94; t += 0.01) {
      const e = subjectAcross[Math.min(n - 1, (t * n) | 0)] * 4 + Math.abs(t - t0);
      if (e < be) {
        be = e;
        bt = t;
      }
    }
    dead[(bt * cols) | 0] = 1;
  }
  const band = Float32Array.from({ length: rows }, (_, j) => 1 - bandAmount * (0.22 * (0.5 + 0.5 * Math.sin(j * 0.21 + r() * 0.3)) + 0.12 * r()));
  const passes = new Float32Array(Math.ceil(rows / 9) * 4);
  if (matrix)
    for (let p = 0, q = 0; p < rows; p += 9, q += 4) {
      passes[q] = (r() - 0.5) * pitch * 0.35;
      passes[q + 1] = r() < 0.3 ? pitch * 0.08 : 0;
      passes[q + 2] = 0.85 * (1 - bandAmount * 0.25 * r()) * (1 - fadeAmount * 0.4 * smooth(0.3, 1, fade[p * cols]));
    }
  const barcode: number[] = [];
  if (roll.text && !matrix)
    for (let sum = 0; sum < 150; ) {
      const w = 1 + ((r() ** 1.8 * 4) | 0); // mostly thin bars and gaps, as a real code
      barcode.push(w);
      sum += w;
    }
  const tw = roll.sw / 46, nt = Math.ceil(roll.sw / tw), top = edgeNoise(nt + 1, r), bottom = edgeNoise(nt + 1, r);
  return { bars, holes, fade, dead, band, passes, barcode, top, bottom };
}

const two = (v: number) => String(v).padStart(2, "0");

/** The receipt's date, time and number: the seed's own, a day of 2026, so each design's receipt is its own. */
export function ticketOf(seed: number): { date: string; time: string; no: number } {
  const h = (k: number) => ghash(seed, k, 4099);
  const day = 1 + Math.floor(h(1) * 28), month = 1 + Math.floor(h(2) * 12), hour = 8 + Math.floor(h(3) * 13), minute = Math.floor(h(4) * 60);
  return { date: `${two(day)}/${two(month)}/2026`, time: `${two(hour)}:${two(minute)}`, no: 1000 + Math.floor(h(5) * 9000) };
}

/**
 * The roll's type, white on clear, on a canvas as wide as the roll: the header's band on top, the footer's under it
 * (from y = ceil(hh)), each drawn where it sits on the roll.
 */
function drawType(roll: Roll, cols: number, barcode: readonly number[], seed: number, family: string): ImageBitmap {
  const { sw, hh, ph, fs, lh, side, pad, bw, matrix } = roll, head = Math.ceil(hh), foot = Math.ceil(roll.sh - hh - ph);
  const canvas = new OffscreenCanvas(Math.ceil(sw), head + foot), g = canvas.getContext("2d");
  if (!g) throw new Error("No 2D canvas to print on.");
  g.fillStyle = "#fff";
  g.textBaseline = "alphabetic";
  const L0 = side + pad, R0 = sw - side - pad, mid = sw / 2, { date, time, no } = ticketOf(seed);
  const line = (t: string, y: number, align: CanvasTextAlign = "left", weight = 400, z = 1) => {
    g.font = `${weight} ${fs * z}px ${family}`;
    g.textAlign = align;
    g.fillText(t, align === "center" ? mid : align === "right" ? R0 : L0, y);
  };
  const rule = (y: number) => {
    g.font = `400 ${fs}px ${family}`;
    g.textAlign = "left";
    let t = "";
    while (g.measureText(t + "- ").width < R0 - L0) t += "- ";
    g.fillText(t, L0, y);
  };
  const footer = () => g.translate(0, head - (hh + ph)); // from here on, footer lines at their place on the roll
  if (matrix) {
    line("INSPORA IMAGE EFFECTS", fs * 2.2, "left", 500);
    line("SHEET 001", fs * 2.2, "right");
    line(`RUN ${date.replaceAll("/", ".")}  ${time}   JOB ${no}`, fs * 2.2 + lh);
    rule(fs * 2.2 + lh * 2);
    footer();
    rule(hh + ph + lh);
    line(`1 PICTURE   ${cols} DOTS   9 PINS`, hh + ph + lh * 2);
    line("END OF JOB", hh + ph + lh * 3, "left", 500);
  } else {
    line("INSPORA", lh * 2.3, "center", 500, 1.9);
    line("IMAGE EFFECTS", lh * 3.4, "center");
    line(`${date} ${time}`, lh * 5.1);
    line(`No ${no}`, lh * 5.1, "right");
    rule(lh * 6.1);
    footer();
    let y = hh + ph + lh * 1.1;
    rule(y);
    y += lh;
    line("1 x PICTURE", y);
    line(`${cols} DOTS`, y, "right");
    y += lh * 1.25;
    line("TOTAL", y, "left", 500, 1.25);
    line("1 PRINT", y, "right", 500, 1.25);
    y += lh * 0.8;
    const bh = lh * 1.9, sum = barcode.reduce((a, b) => a + b, 0), uw = (bw * 0.6) / sum;
    let bx = mid - (bw * 0.6) / 2;
    barcode.forEach((w, i) => {
      if (!(i & 1)) g.fillRect(bx, y, w * uw, bh);
      bx += w * uw;
    });
    line("KEEP THIS RECEIPT", y + bh + lh, "center");
  }
  return canvas.transferToImageBitmap();
}

const types = new Map<string, ImageBitmap>();

/** The type for a roll, kept for the last few layouts: a drag of Fade, Banding or the tone redraws none of it. */
function typeOf(roll: Roll, cols: number, barcode: readonly number[], seed: number, family: string): ImageBitmap {
  const key = `${roll.sw}|${roll.sh}|${roll.hh}|${roll.ph}|${roll.matrix}|${cols}|${seed}|${barcode.join("")}|${family}`;
  let bitmap = types.get(key);
  if (bitmap) types.delete(key);
  else bitmap = drawType(roll, cols, barcode, seed, family);
  types.set(key, bitmap);
  if (types.size > 4) {
    const [oldest, old] = types.entries().next().value!;
    old.close();
    types.delete(oldest);
  }
  return bitmap;
}

// The roll's outline, shared by its shadow and its drawing.
const SHAPE = `
uniform vec2 u_strip; // the roll's width and length
uniform vec2 u_at; // its top left on the frame
uniform bool u_matrix;
uniform float u_side; // dot matrix: a tractor margin
uniform sampler2D u_edges; // thermal: the torn ends' noise, a point a tooth, the top end's row then the bottom's
uniform float u_tooth;
uniform vec3 u_holes; // dot matrix: the first hole's centre, the step between holes, a hole's radius
// a torn end's depth into the roll at x, and its slope: teeth 0.9 of a tooth deep, each point moved by the noise
vec2 tornEnd(int row, float x) {
  int n = textureSize(u_edges, 0).x - 1;
  float t = clamp(x / u_tooth, 0.0, float(n)), i = min(floor(t), float(n - 1)), f = t - i;
  int k = int(i);
  float a = (k % 2 == 1 ? 0.0 : 0.9 * u_tooth) + texelFetch(u_edges, ivec2(k, row), 0).r * u_tooth * 0.6;
  float b = ((k + 1) % 2 == 1 ? 0.0 : 0.9 * u_tooth) + texelFetch(u_edges, ivec2(k + 1, row), 0).r * u_tooth * 0.6;
  return vec2(mix(a, b, f), (b - a) / u_tooth);
}
// how much of a pixel centred on s (in the roll's own pixels) the roll covers
float rollCover(vec2 s) {
  float c = clamp(min(s.x, u_strip.x - s.x) + 0.5, 0.0, 1.0) * clamp(min(s.y, u_strip.y - s.y) + 0.5, 0.0, 1.0);
  if (c <= 0.0) return 0.0;
  if (!u_matrix) {
    vec2 top = tornEnd(0, s.x), bottom = tornEnd(1, s.x);
    c *= clamp((s.y - top.x) * inversesqrt(1.0 + top.y * top.y) + 0.5, 0.0, 1.0);
    c *= clamp((u_strip.y - bottom.x - s.y) * inversesqrt(1.0 + bottom.y * bottom.y) + 0.5, 0.0, 1.0);
  } else {
    float k = max(0.0, floor((s.y - u_holes.x) / u_holes.y + 0.5)), y = u_holes.x + k * u_holes.y;
    float d = min(length(s - vec2(u_side * 0.5, y)), length(s - vec2(u_strip.x - u_side * 0.5, y)));
    c *= clamp(d - u_holes.z + 0.5, 0.0, 1.0);
  }
  return c;
}`;

const ROLL_SHAPE = `
${SHAPE}
uniform float u_shadowScale;
void main() { o_col = vec4(rollCover(gl_FragCoord.xy * u_shadowScale - u_at), 0.0, 0.0, 1.0); }`;

const ROLL = `
uniform vec2 u_full; // the layout's size, in the pixels at counts
${SHAPE}
${SHADOW_GLSL}
uniform float u_shadowY;
uniform vec3 u_back, u_paper, u_ink;
uniform sampler2D u_dots; // thermal: each dot's ink; dot matrix: 1 where a pin strikes
uniform sampler2D u_passes; // dot matrix: each pass of nine rows: its offset across, its drop, its ink
uniform vec4 u_pic; // the picture's top left on the roll, a dot's pitch, 1 to blend dots under a few pixels
uniform ivec2 u_dotGrid;
uniform sampler2D u_text; // the header's band, the footer's under it
uniform vec4 u_bands; // the header's end, the footer's start, the footer's top in u_text, 1 with text
uniform vec3 u_bars; // dot matrix: the first green bar's top, a bar's height, a hundredth of the printable width
const vec3 GREEN = vec3(215.0, 232.0, 210.0) / 255.0, HOLES = vec3(201.0, 198.0, 189.0) / 255.0;
float rectCover(vec2 s, vec2 a, vec2 b) { vec2 c = clamp(min(s - a, b - s) + 0.5, 0.0, 1.0); return c.x * c.y; }
vec3 roll(vec2 at) {
  vec2 p = at + 0.5, s = p - u_at;
  vec3 col = u_back * (1.0 - 0.22 * shadowAt(p - vec2(0.0, u_shadowY)));
  float cover = rollCover(s);
  if (cover <= 0.0) return col;
  vec3 c = u_paper;
  vec2 q = (s - u_pic.xy) / u_pic.z; // in dots
  if (u_matrix) {
    // green bars three lines of type deep, the margins plain, a perforation down each
    float bar = u_bars.y, top = u_bars.x + max(0.0, floor((s.y - u_bars.x) / (2.0 * bar))) * 2.0 * bar;
    c = mix(c, GREEN, rectCover(s, vec2(u_side, top), vec2(u_strip.x - u_side, top + bar)));
    float u = u_bars.z, y = 0.6 * u + max(0.0, floor((s.y - 0.6 * u) / (1.4 * u))) * 1.4 * u;
    c = mix(c, HOLES, rectCover(s, vec2(u_side - 0.15 * u, y), vec2(u_side + 0.15 * u, y + 0.7 * u)));
    c = mix(c, HOLES, rectCover(s, vec2(u_strip.x - u_side - 0.15 * u, y), vec2(u_strip.x - u_side + 0.15 * u, y + 0.7 * u)));
    // nine pins a pass, each pass a little off: the dots of one pass merge, passes lay their ink one over another.
    // Neighbouring pins overlap by a tenth of a dot, less than a pixel, so their soft edges are added, as a canvas adds
    // the edges of one path's circles: the larger of the two would leave a pale seam, and the rows would read as beads.
    int j0 = int(floor(q.y)), lo = max(j0 - 1, 0) / 9;
    float inkLo = 0.0, inkHi = 0.0; // each pass's pins
    for (int dj = -1; dj <= 1; dj++) {
      int j = clamp(j0 + dj, 0, u_dotGrid.y - 1);
      float rowIn = float(j0 + dj >= 0 && j0 + dj < u_dotGrid.y), later = float(j / 9 != lo);
      vec4 pass = texelFetch(u_passes, ivec2(j / 9, 0), 0);
      vec2 d = q - pass.xy / u_pic.z;
      int i0 = int(floor(d.x));
      for (int di = -1; di <= 1; di++) {
        int i = clamp(i0 + di, 0, u_dotGrid.x - 1);
        float on = rowIn * float(i0 + di >= 0 && i0 + di < u_dotGrid.x) * step(0.5, texelFetch(u_dots, ivec2(i, j), 0).r);
        float pin = on * clamp((0.55 - length(d - vec2(float(i), float(j)) - 0.5)) * u_pic.z + 0.5, 0.0, 1.0);
        inkLo += pin * (1.0 - later);
        inkHi += pin * later;
      }
    }
    c = mix(c, u_ink, texelFetch(u_passes, ivec2(lo, 0), 0).z * min(inkLo, 1.0));
    c = mix(c, u_ink, texelFetch(u_passes, ivec2(min(lo + 1, (u_dotGrid.y - 1) / 9), 0), 0).z * min(inkHi, 1.0));
  } else if (q.x >= 0.0 && q.y >= 0.0 && q.x < float(u_dotGrid.x) && q.y < float(u_dotGrid.y)) {
    // big dots stay square and crisp; ones under a few pixels blend, as a printed roll does from afar
    float a = u_pic.w > 0.5 ? texture(u_dots, q / vec2(u_dotGrid)).r : texelFetch(u_dots, ivec2(q), 0).r;
    c = mix(c, u_ink, a);
  }
  if (u_bands.w > 0.5) {
    float ty = s.y < u_bands.x ? s.y : s.y >= u_bands.y ? s.y - u_bands.y + u_bands.z : -1.0;
    if (ty >= 0.0) c = mix(c, u_ink, texture(u_text, vec2(s.x, ty) / vec2(textureSize(u_text, 0))).a);
  }
  // the roll's curl: a soft shade along both long edges, more on the right
  float x = s.x / u_strip.x;
  c *= 1.0 - (x < 0.08 ? 0.07 * (1.0 - x / 0.08) : x > 0.85 ? 0.12 * (x - 0.85) / 0.15 : 0.0);
  return mix(col, c, cover);
}
${averagedMain("roll")}`;

const THERMAL_PAPER = [247, 246, 242].map((v) => v / 255), MATRIX_PAPER = [246, 246, 240].map((v) => v / 255);

const receipt: Effect = {
  shaders: [ROLL_SHAPE, ROLL],
  async render(gpu, input) {
    const { width: W, height: H } = input.full, { values, colours, tone, size } = input;
    const matrix = choice(values, "kind") === "matrix", text = choice(values, "text") !== "none", roll = rollOf(W, H, matrix, num(values, "strip"), text);
    const cols = Math.max(16, Math.round(matrix ? num(values, "detail") * 0.36 : num(values, "detail"))), pitch = roll.pw / cols, rows = Math.max(8, Math.round(roll.ph / pitch)), n = cols * rows;
    // the picture: its window round the subject, through a strong unsharp and a one-bit Atkinson dither
    const view = windowOf(input.source, windowFor(roll, W, H, subjectOf(gpu, input.source, input.full)));
    const L = toned(fieldOf(readGrid(gpu, view, cols, rows), cols, rows), tone.contrast, tone.light), B = blur(L, cols, rows, Math.max(1, Math.round(cols / 90)));
    const cov = new Float32Array(n);
    for (let i = 0; i < n; i++) cov[i] = clamp01(1 - (L[i] + (L[i] - B[i]) * 1.3) * 1.04 + 0.02);
    const D = dither(cov, "atkinson", cols, rows, 2);
    const inView = subjectOf(gpu, view, { width: roll.pw, height: roll.ph }), across = new Float32Array(inView.cols);
    for (let k = 0; k < inView.mask.length; k++) across[k % inView.cols] += inView.mask[k] * inView.conf;
    const most = Math.max(1e-6, ...across);
    for (let i = 0; i < across.length; i++) across[i] /= most;
    const fadeAmount = num(values, "fade"), stream = rollStream(input.seed, roll, cols, rows, fadeAmount, num(values, "band"), across);
    const dots = new Uint8Array(n);
    for (let k = 0; k < n; k++) {
      if (!D[k]) continue;
      if (matrix) dots[k] = 255;
      else if (!stream.dead[k % cols]) dots[k] = Math.round(255 * 0.9 * stream.band[(k / cols) | 0] * (1 - fadeAmount * 0.75 * smooth(0.35, 1, stream.fade[k])));
    }
    const edges = new Float32Array(stream.top.length * 2);
    edges.set(stream.top);
    edges.set(stream.bottom, stream.top.length);
    const shape = {
      u_strip: [roll.sw, roll.sh],
      u_at: [roll.x0, roll.y0],
      u_matrix: matrix,
      u_side: roll.side,
      u_edges: gpu.upload(stream.top.length, 2, "r32f", edges),
      u_tooth: roll.sw / 46,
      u_holes: [stream.holes, roll.side * 1.06, roll.side * 0.24],
    };
    const shadow = sheetShadow(gpu, input.full, H * 0.025, ROLL_SHAPE, shape); // the shadow follows the cut, holes and teeth too
    const dotGrid = gpu.upload(cols, rows, "r8", dots), passes = gpu.upload(stream.passes.length / 4, 1, "rgba32f", stream.passes);
    const type = text ? gpu.uploadImage(typeOf(roll, cols, stream.barcode, input.seed, await monoFamily())) : gpu.upload(1, 1, "rgba8", new Uint8Array(4));
    const out = gpu.target(size.width, size.height);
    gpu.draw(ROLL, out, {
      ...shape,
      u_full: [W, H],
      u_shadow: shadow.surface,
      u_shadowScale: shadow.scale,
      u_shadowY: H * 0.01,
      u_back: colours.paper.map((v) => v / 255),
      u_paper: matrix ? MATRIX_PAPER : THERMAL_PAPER,
      u_ink: colours.ink.map((v) => v / 255),
      u_dots: dotGrid,
      u_passes: passes,
      u_pic: [roll.side + roll.pad, roll.hh, pitch, pitch < 2.5 ? 1 : 0],
      u_dotGrid: [cols, rows],
      u_text: type,
      u_bands: [roll.hh, roll.hh + roll.ph, Math.ceil(roll.hh), text ? 1 : 0],
      u_bars: [stream.bars, roll.lh * 3, roll.u],
    });
    for (const s of [shape.u_edges, shadow.surface, dotGrid, passes, type]) gpu.release(s);
    return out;
  },
};

export default receipt;
