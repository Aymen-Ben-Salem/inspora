import { choice, type Effect, num } from "../engine/effect";
import type { FrameRect } from "../engine/framing";
import type { Surface } from "../engine/gpu/gpu";
import { windowOf } from "../engine/gpu/passes";
import { smooth } from "../engine/grid";
import { averagedMain } from "../engine/helpers/averaged";
import { keptCanvas } from "../engine/helpers/canvas";
import { monoFamily } from "../engine/helpers/fonts";
import { readGrid } from "../engine/helpers/read";
import { SHADOW_GLSL, sheetShadow } from "../engine/helpers/shadow";
import { type Subject, subjectIn, subjectOf } from "../engine/helpers/subject";
import { TONED_SHADERS, tonedPicture } from "../engine/helpers/toned";
import { ghash } from "../engine/random";

// Stamp: the picture set as a postage stamp lying on the backdrop, tilted, with a soft shadow: the middle of the
// picture in a cream margin, the edge perforated (circles cut along each side, spaced to fit whole), a value under the
// picture, and a postmark (two rings, a place and a date, wavy cancel lines running off the stamp) struck over a
// corner. Ported from his drawStamp as his Nov 29 fix left it: the postmark goes to the corner where it and its lines
// cover least of the subject and where its ink shows, and on a dark picture a dark ink is struck pale. The words, the
// value and the date are ours, in DM Mono.
//
// The stamp is drawn on the GPU, worked out at each point (its outline and holes, the picture, the margin), and its
// shadow from its outline drawn small and blurred; only the value and the postmark are drawn on 2D canvases, each at
// its own size, and laid on as textures.

export type Value = "price" | "name" | "none";

/** The stamp's layout on a frame W × H, in full pixels. Its centre is the frame's; it turns about it by Tilt. */
export type StampLayout = {
  /** The frame's shorter side, which every size here follows. */
  readonly m: number;
  readonly sw: number;
  readonly sh: number;
  /** The margin round the picture, and the picture's size in it (the value's line under it, unless None). */
  readonly mg: number;
  readonly iw: number;
  readonly ih: number;
  /** The perforation: a hole's radius, the holes along the top and down a side (one more each, a hole at each corner), and the step between them. */
  readonly hole: number;
  readonly across: number;
  readonly down: number;
  readonly stepAcross: number;
  readonly stepDown: number;
  /** The postmark's outer ring. */
  readonly R: number;
};

/** The stamp for a frame: Margin 0..1, Perforation 0..1. */
export function stampOf(W: number, H: number, margin: number, perf: number, value: Value): StampLayout {
  const m = Math.min(W, H), pad = m * 0.09, sw = W - 2 * pad, sh = H - 2 * pad, mg = m * (0.025 + 0.06 * margin), hole = m * (0.006 + 0.012 * perf);
  const iw = sw - 2 * mg, ih = sh - 2 * mg - (value === "none" ? 0 : m * 0.035);
  const holes = (len: number) => Math.max(2, Math.round(len / (hole * 2.7))), across = holes(sw), down = holes(sh);
  return { m, sw, sh, mg, iw, ih, hole, across, down, stepAcross: sw / across, stepDown: sh / down, R: m * 0.13 };
}

/** The part of the frame on the stamp: its middle, cut to the picture's shape there. */
export function windowFor(stamp: StampLayout, W: number, H: number): FrameRect {
  const af = W / H, a = stamp.iw / stamp.ih;
  if (a < af) return { x: (1 - a / af) / 2, y: 0, w: a / af, h: 1 };
  return { x: 0, y: (1 - af / a) / 2, w: 1, h: af / a };
}

const lightOf = (rgb: ArrayLike<number>, at = 0) => (0.2126 * rgb[at] + 0.7152 * rgb[at + 1] + 0.0722 * rgb[at + 2]) / 255;

/** Where the postmark is struck: the corner (sx right +1 or left −1, sy down +1 or up −1) and the picture's light under it. */
export type Corner = { readonly sx: 1 | -1; readonly sy: 1 | -1; readonly light: number };

/** The corners in the order tried, each with its small cost: top right first, as a postmark usually falls. */
const CORNERS: readonly (readonly [1 | -1, 1 | -1, number])[] = [
  [1, -1, 0],
  [-1, -1, 0.04],
  [1, 1, 0.08],
  [-1, 1, 0.1],
];

/**
 * The corner whose postmark, and the cancel lines running off the stamp from it, cover least of the subject and where
 * its ink shows against the picture. `grid` is the frame's colours, RGBA bytes on the subject's grid; `inkLight` the
 * ink's light, 0..1. Positions ignore Tilt, as the postmark's own place does.
 */
export function cornerFor(stamp: StampLayout, W: number, H: number, part: FrameRect, subject: Subject, grid: ArrayLike<number>, inkLight: number): Corner {
  const { sw, sh, mg, iw, ih, R } = stamp, { cols, rows } = subject, aspect = W / H;
  // the picture's mean light inside a disc of radius r (in frame heights) round a point of the frame
  const lightIn = (fx: number, fy: number, r: number) => {
    let sum = 0, count = 0;
    for (let j = 0, k = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++, k++) {
        const dx = ((i + 0.5) / cols - fx) * aspect, dy = (j + 0.5) / rows - fy;
        if (dx * dx + dy * dy < r * r) {
          sum += lightOf(grid, k * 4);
          count++;
        }
      }
    }
    return count ? sum / count : 0.5;
  };
  let best: Corner = { sx: 1, sy: -1, light: 0.5 }, least = Infinity;
  for (const [qx, qy, cost] of CORNERS) {
    const u = (qx * sw * 0.3 + sw / 2 - mg) / iw, v = (qy * sh * 0.28 + sh / 2 - mg) / ih;
    const fx = part.x + u * part.w, fy = part.y + v * part.h, r = (R / ih) * part.h, light = lightIn(fx, fy, r);
    const covered = subjectIn(subject, fx, fy, r * 1.1, aspect) + 0.5 * subjectIn(subject, fx + qx * r * 1.6 / aspect, fy, r, aspect);
    const e = covered * subject.conf * 10 + cost + Math.max(0, 0.35 - Math.abs(light - inkLight)) * 3;
    if (e < least) {
      least = e;
      best = { sx: qx, sy: qy, light };
    }
  }
  return best;
}

/** The ink the postmark is struck in: a dark ink on a dark part of the picture goes most of the way to the paper's cream. */
export function strikeInk(ink: readonly number[], light: number): number[] {
  if (lightOf(ink) >= 0.35 || light >= 0.3) return [...ink];
  const t = smooth(0.3, 0.12, light) * 0.85;
  return [244, 240, 230].map((p, i) => Math.round(ink[i] + (p - ink[i]) * t));
}

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const two = (v: number) => String(v).padStart(2, "0");

/** The postmark's words: a place and the seed's own day of 2026, so each design's stamp is posted on its own day. */
export function postmarkOf(seed: number): { place: string; date: string } {
  const day = 1 + Math.floor(ghash(seed, 1, 7907) * 28), month = Math.floor(ghash(seed, 2, 7907) * 12);
  return { place: "POST OFFICE", date: `${two(day)} ${MONTHS[month]} 26` };
}

const DENOMINATIONS = ["10", "25", "40", "55", "70", "85", "1.00", "1.20", "1.50", "2.00"];

/** The stamp's value for Price: one of our denominations, the seed's own. */
export const denominationOf = (seed: number) => DENOMINATIONS[Math.floor(ghash(seed, 3, 7907) * DENOMINATIONS.length)];

/** The word a stamp carries under the picture, where a real one names its issuer. */
const ISSUER = "POSTAGE";

/** Where a canvas's drawing lies: its top left in the frame it is laid out in, and the canvas's size. */
type Box = { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
const boxOf = (x: number, y: number, width: number, height: number): Box => ({ x, y, w: Math.max(1, Math.ceil(width)), h: Math.max(1, Math.ceil(height)) });

function canvas2d(box: Box) {
  const canvas = new OffscreenCanvas(box.w, box.h), g = canvas.getContext("2d");
  if (!g) throw new Error("No 2D canvas to draw the stamp's type on.");
  return { canvas, g };
}

/** The value's line's band: as wide as the stamp, round the line under the picture. */
function valueBox({ sw, sh, mg, m }: StampLayout): Box {
  const fs = m * 0.032, base = sh - mg * 0.55, top = Math.floor(base - fs * 1.2), bottom = Math.ceil(base + fs * 0.4);
  return boxOf(0, top, sw, bottom - top);
}

/** The value's line under the picture, white on clear, on its band (valueBox). */
function drawValue(stamp: StampLayout, value: Value, seed: number, family: string): OffscreenCanvas {
  const { sw, sh, mg, m } = stamp, fs = m * 0.032, base = sh - mg * 0.55, box = valueBox(stamp);
  const { canvas, g } = canvas2d(box);
  g.translate(0, -box.y);
  g.fillStyle = "#fff";
  g.textBaseline = "alphabetic";
  g.textAlign = "right";
  g.font = `500 ${fs}px ${family}`;
  g.fillText(value === "price" ? denominationOf(seed) : ISSUER, sw - mg, base);
  if (value === "price") {
    g.textAlign = "left";
    g.font = `400 ${fs * 0.7}px ${family}`;
    g.fillText(ISSUER, mg, base);
  }
  return canvas;
}

/** The postmark's canvas in its own frame: round the rings, and the cancel lines off to the side `sx`. */
function postmarkBox(R: number, line: number, sx: 1 | -1): Box {
  const edge = line + 2, x0 = sx > 0 ? -R - edge : -R * 3.75 - edge, x1 = sx > 0 ? R * 3.75 + edge : R + edge;
  return boxOf(x0, -R - edge, x1 - x0, 2 * (R + edge));
}

/**
 * The postmark, white on clear, in its own frame before it is turned (postmarkBox): centred on the rings, the cancel
 * lines running off to the side `sx`. Two rings, the place and date inside, five wavy lines.
 */
function drawPostmark(R: number, line: number, sx: 1 | -1, seed: number, family: string): OffscreenCanvas {
  const box = postmarkBox(R, line, sx), { canvas, g } = canvas2d(box);
  g.translate(-box.x, -box.y);
  g.strokeStyle = g.fillStyle = "#fff";
  g.lineWidth = line;
  for (const r of [R, R * 0.72]) {
    g.beginPath();
    g.arc(0, 0, r, 0, Math.PI * 2);
    g.stroke();
  }
  const { place, date } = postmarkOf(seed);
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.font = `400 ${R * 0.13}px ${family}`;
  g.fillText(place, 0, -R * 0.17);
  g.font = `500 ${R * 0.21}px ${family}`;
  g.fillText(date, 0, R * 0.13);
  for (let i = 0; i < 5; i++) {
    const y = (i - 2) * R * 0.22;
    g.beginPath();
    for (let u = 0; u <= 60; u++) {
      const px = sx * (R * 1.15 + (u / 60) * R * 2.6), py = y + Math.sin(u / 4.5) * R * 0.07;
      if (u) g.lineTo(px, py);
      else g.moveTo(px, py);
    }
    g.stroke();
  }
  return canvas;
}

/** What the kept drawings hang on (keptCanvas): a drag of the tone, Tilt or Postmark draws neither again. */
const DRAWINGS = {};

// The stamp's outline, shared by its shadow and its drawing: a rectangle turned by Tilt about the frame's centre,
// with a circle cut round each hole's centre along its edges.
const SHAPE = `
uniform vec2 u_centre; // the frame's centre, the stamp's
uniform vec2 u_sheet; // the stamp's width and height
uniform vec2 u_turn; // Tilt's cosine and sine
uniform vec3 u_perf; // the step between holes across and down, a hole's radius
uniform ivec2 u_holes; // the steps across and down (a hole at each end)
// the stamp's own point (from its top left, unturned) for a point of the frame
vec2 sheetAt(vec2 p) {
  vec2 d = p - u_centre;
  return vec2(u_turn.x * d.x + u_turn.y * d.y, -u_turn.y * d.x + u_turn.x * d.y) + 0.5 * u_sheet;
}
// how far a point along an edge is from its nearest hole's centre
float fromHole(float along, float step, int n) { return along - clamp(floor(along / step + 0.5), 0.0, float(n)) * step; }
// how much of a pixel centred on s (in the stamp's own pixels) the stamp covers
float stampCover(vec2 s) {
  float c = clamp(min(s.x, u_sheet.x - s.x) + 0.5, 0.0, 1.0) * clamp(min(s.y, u_sheet.y - s.y) + 0.5, 0.0, 1.0);
  float ax = fromHole(s.x, u_perf.x, u_holes.x), ay = fromHole(s.y, u_perf.y, u_holes.y);
  float d = min(min(length(vec2(ax, s.y)), length(vec2(ax, s.y - u_sheet.y))), min(length(vec2(s.x, ay)), length(vec2(s.x - u_sheet.x, ay))));
  return c * clamp(d - u_perf.z + 0.5, 0.0, 1.0);
}`;

const STAMP_SHAPE = `
${SHAPE}
uniform float u_shadowScale;
void main() { o_col = vec4(stampCover(sheetAt(gl_FragCoord.xy * u_shadowScale)), 0.0, 0.0, 1.0); }`;

const STAMP = `
uniform vec2 u_full; // the layout's size, in the pixels at counts
${SHAPE}
${SHADOW_GLSL}
uniform float u_shadowY;
uniform vec3 u_back, u_ink;
uniform sampler2D u_pic; // the picture through its window, toned
uniform vec4 u_window; // the picture's top left and size on the stamp
uniform sampler2D u_value; // the value's line: white on clear
uniform vec4 u_valueAt; // its top left and size on the stamp
uniform sampler2D u_mark; // the postmark, white on clear, in its own frame
uniform vec4 u_markAt; // its canvas's top left and size in that frame
uniform vec3 u_markCentre; // the postmark's centre on the frame, its turn
uniform float u_strike; // the postmark's ink, 0 for none
const vec3 SHEET = vec3(251.0, 248.0, 241.0) / 255.0, TYPE = vec3(29.0, 29.0, 31.0) / 255.0;
float rectCover(vec2 s, vec2 a, vec2 b) { vec2 c = clamp(min(s - a, b - s) + 0.5, 0.0, 1.0); return c.x * c.y; }
// a white-on-clear drawing's cover at a point of its own frame, nothing outside it
float drawn(sampler2D t, vec4 at, vec2 q) {
  vec2 uv = (q - at.xy) / at.zw;
  return uv.x >= 0.0 && uv.y >= 0.0 && uv.x <= 1.0 && uv.y <= 1.0 ? texture(t, uv).a : 0.0;
}
vec3 stamp(vec2 at) {
  vec2 p = at + 0.5;
  vec3 col = u_back * (1.0 - 0.28 * shadowAt(p - vec2(0.0, u_shadowY)));
  vec2 s = sheetAt(p);
  float cover = stampCover(s);
  if (cover > 0.0) {
    vec3 c = SHEET;
    float inPicture = rectCover(s, u_window.xy, u_window.xy + u_window.zw);
    if (inPicture > 0.0) c = mix(c, texture(u_pic, (s - u_window.xy) / u_window.zw).rgb, inPicture);
    c = mix(c, TYPE, drawn(u_value, u_valueAt, s));
    col = mix(col, c, cover);
  }
  if (u_strike > 0.0) {
    vec2 d = p - u_markCentre.xy, turn = vec2(cos(u_markCentre.z), sin(u_markCentre.z));
    col = mix(col, u_ink, u_strike * drawn(u_mark, u_markAt, vec2(turn.x * d.x + turn.y * d.y, -turn.y * d.x + turn.x * d.y)));
  }
  return col;
}
${averagedMain("stamp")}`;

const stamp: Effect = {
  shaders: [STAMP_SHAPE, STAMP, ...TONED_SHADERS],
  async render(gpu, input) {
    const { width: W, height: H } = input.full, { values, colours, size, seed } = input;
    const value = choice(values, "value") as Value, layout = stampOf(W, H, num(values, "margin"), num(values, "perf"), value);
    const { m, sw, sh, mg, iw, ih, R } = layout, part = windowFor(layout, W, H), tilt = (num(values, "tilt") * Math.PI) / 180;
    const family = await monoFamily(); // before any surface: a font that fails leaves none behind
    const picture = tonedPicture(gpu, { ...input, source: windowOf(input.source, part) }, Math.max(1, Math.round(iw)), Math.max(1, Math.round(ih)));
    const shape = {
      u_centre: [W / 2, H / 2],
      u_sheet: [sw, sh],
      u_turn: [Math.cos(tilt), Math.sin(tilt)],
      u_perf: [layout.stepAcross, layout.stepDown, layout.hole],
      u_holes: [layout.across, layout.down],
    };
    const shadow = sheetShadow(gpu, input.full, m * 0.03, STAMP_SHAPE, shape); // the shadow follows the holes too
    const blank = () => gpu.upload(1, 1, "rgba8", new Uint8Array(4));
    const valueLine = value === "none" ? null : valueBox(layout);
    const valueTexture = valueLine ? keptCanvas(gpu, DRAWINGS, `value|${sw}|${sh}|${mg}|${m}|${value}|${value === "price" ? denominationOf(seed) : ""}|${family}`, () => drawValue(layout, value, seed, family)) : blank();
    // the postmark: its corner, its ink, its drawing
    const strike = num(values, "post");
    let mark: Box | null = null, markTexture: Surface | null = null, centre = [0, 0, 0], ink: readonly number[] = colours.ink;
    if (strike > 0) {
      const subject = subjectOf(gpu, input.source, input.full), grid = readGrid(gpu, input.source, subject.cols, subject.rows);
      const corner = cornerFor(layout, W, H, part, subject, grid, lightOf(colours.ink)), line = m * 0.0045;
      ink = strikeInk(colours.ink, corner.light);
      centre = [W / 2 + corner.sx * sw * 0.3, H / 2 + corner.sy * sh * 0.28, 0.25 * corner.sx * corner.sy];
      mark = postmarkBox(R, line, corner.sx);
      markTexture = keptCanvas(gpu, DRAWINGS, `mark|${R}|${line}|${corner.sx}|${postmarkOf(seed).date}|${family}`, () => drawPostmark(R, line, corner.sx, seed, family));
    }
    markTexture ??= blank();
    const out = gpu.target(size.width, size.height);
    gpu.draw(STAMP, out, {
      ...shape,
      u_full: [W, H],
      u_shadow: shadow.surface,
      u_shadowScale: shadow.scale,
      u_shadowY: m * 0.012,
      u_back: colours.paper.map((v) => v / 255),
      u_ink: ink.map((v) => v / 255),
      u_pic: picture,
      u_window: [mg, mg, iw, ih],
      u_value: valueTexture,
      u_valueAt: valueLine ? [valueLine.x, valueLine.y, valueLine.w, valueLine.h] : [0, 0, 1, 1],
      u_mark: markTexture,
      u_markAt: mark ? [mark.x, mark.y, mark.w, mark.h] : [0, 0, 1, 1],
      u_markCentre: centre,
      u_strike: mark ? 0.25 + 0.5 * strike : 0,
    });
    for (const s of [picture, shadow.surface, valueTexture, markTexture]) gpu.release(s);
    return out;
  },
};

export default stamp;
