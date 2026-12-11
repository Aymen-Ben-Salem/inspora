import { choice, type Effect, num } from "../engine/effect";
import { smooth } from "../engine/grid";
import { averagedMain } from "../engine/helpers/averaged";
import { subjectOf } from "../engine/helpers/subject";
import { TONED_SHADERS, tonedPicture } from "../engine/helpers/toned";
import { mulberry32 } from "../engine/random";

// Pixel stretch: the picture as it is up to a line, and past it Stretch pulls the line's last row out to the edge
// (bent sideways by Bend), Slit-scan slides each row along a smooth random curve, and Wave along a sine. Every move is
// along the row, so the rows themselves stay whole. Line › Auto puts the line across the subject, seven tenths of the
// way from its middle to its far edge along the run, so the subject's own far part streams; on a busy photo, with no
// clear subject, it eases back to Position. Ported from his `drawStretch` with its Nov 29 fix (effects.js at dd71277).
// The CPU works out each row's slide from his random sequence, in his order; the GPU moves the pixels.

const ROW_WRAP = 256;

/** Where the line crosses the run, 0..1 of it: Position, or with Auto the subject's far part as far as it is clear. */
export function lineAt(at: number, auto: boolean, dir: string, subject: { cx: number; cy: number; x0: number; x1: number; y0: number; y1: number; conf: number }): number {
  if (!auto) return at;
  const S = subject;
  const t = dir === "down" ? S.cy + 0.7 * (S.y1 - S.cy) : dir === "up" ? 1 - (S.cy - 0.7 * (S.cy - S.y0)) : dir === "right" ? S.cx + 0.7 * (S.x1 - S.cx) : 1 - (S.cx - 0.7 * (S.cx - S.x0));
  return at + (Math.min(0.85, Math.max(0.3, t)) - at) * S.conf;
}

/**
 * Each row's slide along the run past the line, in pixels: `along` rows, `across` pixels wide, the line at row
 * `line`. From his random sequence: the wave's phase, then Slit-scan's two curves' points.
 */
export function rowSlides(mode: string, bands: number, amount: number, seed: number, line: number, along: number, across: number): Float32Array {
  const random = mulberry32(seed * 13 + 1), ph = random() * Math.PI * 2, out = new Float32Array(along);
  if (mode === "slit") {
    // a smooth random curve through 2 × Bands + 3 points (Catmull-Rom), and a finer one at a quarter of the size
    const curve = (k: number) => {
      const p = Float32Array.from({ length: k + 3 }, () => random() * 2 - 1);
      return (t: number) => {
        const q = t * k, i = Math.min(k - 1, q | 0), u = q - i, a = p[i], b = p[i + 1], c = p[i + 2], d = p[i + 3];
        return b + 0.5 * u * (c - a + u * (2 * a - 5 * b + 4 * c - d + u * (3 * (b - c) + d - a)));
      };
    };
    const n1 = curve(2 * bands + 3), n2 = curve(8 * bands + 9);
    for (let y = line; y < along; y++) out[y] = (n1(y / along) + 0.25 * n2(y / along)) * across * 0.22 * amount * smooth(line, line + along * 0.2, y);
    return out;
  }
  for (let y = line; y < along; y++) {
    const t = (y - line) / along, wave = mode === "wave";
    // stretched streaks bend more the further they run
    out[y] = Math.sin(2 * Math.PI * bands * (wave ? y / along : t) + ph) * across * (wave ? 0.12 * smooth(line, line + along * 0.2, y) : 0.1 * Math.min(1, t * 3)) * amount;
  }
  return out;
}

// One pixel of the full render, in the run's own frame (down as it is; right turned; up and left mirrored along it)
const SHADE = `
uniform sampler2D u_pic;
uniform sampler2D u_slide;
uniform vec2 u_full;
uniform int u_line;
uniform bool u_down;    // the run goes down or up the picture, not across it
uniform bool u_back;    // up or left
uniform bool u_pull;    // Stretch: rows past the line are the line's last row
vec3 shade(vec2 at) {
  vec2 p = at + 0.5, w = u_down ? p : p.yx;
  float along = u_down ? u_full.y : u_full.x;
  if (u_back) w.y = along - w.y;
  int row = int(floor(w.y));
  if (row >= u_line) {
    w.x -= texelFetch(u_slide, ivec2(row % ${ROW_WRAP}, row / ${ROW_WRAP}), 0).r;
    if (u_pull) w.y = float(u_line) - 0.5;
  }
  if (u_back) w.y = along - w.y;
  return bilin(u_pic, u_down ? w : w.yx).rgb;
}
${averagedMain("shade")}`;

/** No subject: Position as it is. */
const NO_SUBJECT = { cx: 0.5, cy: 0.5, x0: 0.3, x1: 0.7, y0: 0.3, y1: 0.7, conf: 0 };

const stretchEffect: Effect = {
  shaders: [SHADE, ...TONED_SHADERS],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values } = input, mode = choice(values, "mode"), dir = choice(values, "dir");
    const down = dir === "down" || dir === "up", along = down ? H : W, across = down ? W : H;
    const auto = choice(values, "aim") !== "point", at = lineAt(num(values, "at"), auto, dir, auto ? subjectOf(gpu, input.source, input.full) : NO_SUBJECT);
    const line = Math.max(1, Math.min(along, Math.round(at * along)));
    const slides = rowSlides(mode, num(values, "bands"), mode === "stretch" ? num(values, "bend") : num(values, "warp"), input.seed, line, along, across);
    const wrapped = new Float32Array(ROW_WRAP * Math.ceil(along / ROW_WRAP));
    wrapped.set(slides);
    const slide = gpu.upload(ROW_WRAP, wrapped.length / ROW_WRAP, "r32f", wrapped), pic = tonedPicture(gpu, input, W, H);
    const out = gpu.target(input.size.width, input.size.height);
    gpu.draw(SHADE, out, { u_pic: pic, u_slide: slide, u_full: [W, H], u_line: line, u_down: down, u_back: dir === "up" || dir === "left", u_pull: mode === "stretch" });
    gpu.release(pic, slide);
    return out;
  },
};

export default stretchEffect;
