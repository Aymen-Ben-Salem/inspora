import { choice, type Effect, num } from "../engine/effect";
import { smooth } from "../engine/grid";
import { averagedMain } from "../engine/helpers/averaged";
import { FIELDS_GLSL } from "../engine/helpers/fields";
import { readGrid } from "../engine/helpers/read";
import { softened } from "../engine/helpers/soft";
import { TONED_SHADERS } from "../engine/helpers/toned";

// Veil: the picture kept clear in the middle, gone soft and dreamy where the veil lies (the frame's edges, the lights,
// a fade down the frame, or everywhere), under a faint glow of its own soft copy, with a regular dot screen growing in
// over the veil. Dots shrink with the veil and thin out below a pixel, so the screen fades evenly into the clear
// picture. White dots screen, black ones multiply, image dots are the colour under them lifted toward white. Ported
// from his `drawVeil` as his Nov 29 fix left it (effects.js at dd71277), drawn pixel by pixel of the full render: the
// dots are worked out where they are drawn, so a draft is the full render made smaller.

const VEIL = `
uniform sampler2D u_core;
uniform sampler2D u_soft;
uniform sampler2D u_mask;
uniform vec2 u_full;
uniform float u_halo;
uniform float u_cell;
uniform ivec2 u_cells;
uniform float u_dot;
uniform float u_r0;
uniform float u_reach;
uniform int u_where;
uniform int u_dots;
uniform int u_seed;
${FIELDS_GLSL}
// how strongly the dot at p (full pixels) over light L shows: 1 in the veil, 0 in the clear picture
float veilAt(vec2 p, float L) {
  float R = u_reach;
  if (u_where == 3) return 1.0;
  if (u_where == 1) return smooth01(0.95 - 0.8 * R, 1.05 - 0.6 * R, L);
  if (u_where == 2) return smooth01(1.0 - R, 1.0 - R * 0.15, p.y / u_full.y);
  float e = min(min(p.x, u_full.x - p.x), min(p.y, u_full.y - p.y)) / (0.5 * min(u_full.x, u_full.y));
  return 1.0 - smooth01(0.0, 0.05 + R * 1.1, e);
}
vec3 veil(vec2 at) {
  vec2 uv = (at + 0.5) / u_full;
  vec3 c = texture(u_core, uv).rgb, s = texture(u_soft, uv).rgb;
  c += (1.0 - (1.0 - c) * (1.0 - s) - c) * u_halo; // a faint glow of the soft copy, screened
  c = mix(c, s, clamp(fieldsAt(u_mask, uv * vec2(textureSize(u_mask, 0))).x, 0.0, 1.0)); // soft where the veil is
  // the dots of the nine cells round this pixel: the most covering one shows (dots of one colour join, as one fill)
  ivec2 home = ivec2(floor((at + 0.5) / u_cell));
  float best = 0.0;
  vec3 tint = vec3(1.0);
  for (int dj = -1; dj <= 1; dj++) for (int di = -1; di <= 1; di++) {
    ivec2 q = home + ivec2(di, dj);
    if (q.x < 0 || q.y < 0 || q.x >= u_cells.x || q.y >= u_cells.y) continue;
    vec2 p = (vec2(q) + 0.5) * u_cell;
    vec3 under = texture(u_soft, (min(floor(p), u_full - 1.0) + 0.5) / u_full).rgb;
    float L = dot(under, LUMA), m = veilAt(p, L);
    if (m < 0.02) continue;
    float r = u_cell * 0.55 * u_dot * m * sqrt(0.35 + 0.65 * (u_dots == 1 ? 1.0 - L : u_dots == 2 ? 1.0 : L));
    if (r < u_r0) { // below a pixel the dots thin out instead of shrinking away
      float k = r / u_r0;
      if (r <= 0.0 || ghash(q.x, q.y, u_seed) > k * k) continue;
      r = u_r0;
    }
    float cover = clamp(r - length(at + 0.5 - p) + 0.5, 0.0, 1.0);
    if (cover > best) {
      best = cover;
      tint = roundEven((under * 255.0 + (255.0 - under * 255.0) * 0.35) / 8.0) * 8.0 / 255.0; // lifted toward white, in 32 steps
    }
  }
  if (u_dots == 1) c *= 1.0 - 0.85 * best * (1.0 - 12.0 / 255.0); // black dots multiply
  else if (u_dots == 2) c = mix(c, min(tint, vec3(1.0)), 0.92 * best);
  else c += (1.0 - c) * 0.92 * best; // white dots screen
  return c;
}
${averagedMain("veil")}`;

const WHERE: Readonly<Record<string, number>> = { edges: 0, light: 1, fade: 2, all: 3 };
const DOTS: Readonly<Record<string, number>> = { white: 0, black: 1, image: 2 };

/** Where the picture softens: the dots' veil a little wider and softer, on a grid 96 cells across. */
export function blurMask(grid: Uint8Array, mw: number, mh: number, W: number, H: number, where: string, R: number): Float32Array {
  const M = new Float32Array(mw * mh);
  for (let j = 0, k = 0; j < mh; j++) {
    for (let i = 0; i < mw; i++, k++) {
      const px = ((i + 0.5) / mw) * W, py = ((j + 0.5) / mh) * H, o = k * 4, L = (0.2126 * grid[o] + 0.7152 * grid[o + 1] + 0.0722 * grid[o + 2]) / 255;
      let m: number;
      if (where === "all") m = 0.75;
      else if (where === "light") m = smooth(0.8 - 0.8 * R, 1 - 0.5 * R, L);
      else if (where === "fade") m = smooth(1 - R * 1.4, 1 - R * 0.3, py / H);
      else m = 1 - smooth(0.04, 0.12 + R * 1.25, Math.min(px, W - px, py, H - py) / (0.5 * Math.min(W, H)));
      M[k] = Math.round(255 * m) / 255;
    }
  }
  return M;
}

const veil: Effect = {
  shaders: [VEIL, ...TONED_SHADERS],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values } = input, blur = num(values, "blur"), where = choice(values, "where"), reach = num(values, "reach");
    const core = softened(gpu, input, H * 0.0035), soft = softened(gpu, input, H * (0.004 + 0.06 * blur)); // the picture a hair soft, and the veil's ground
    const mw = 96, mh = Math.max(8, Math.round((96 * H) / W));
    const mask = gpu.upload(mw, mh, "r32f", blurMask(readGrid(gpu, input.source, mw, mh), mw, mh, W, H, where, reach));
    const rows = Math.max(8, Math.round(num(values, "detail"))), cell = H / rows, cols = Math.ceil(W / cell) + 1;
    const out = gpu.target(input.size.width, input.size.height);
    gpu.draw(VEIL, out, {
      u_core: core,
      u_soft: soft,
      u_mask: mask,
      u_full: [W, H],
      u_halo: 0.14 + 0.2 * blur,
      u_cell: cell,
      u_cells: [cols, rows],
      u_dot: num(values, "size"),
      u_r0: Math.max(0.8, H / 1100),
      u_reach: reach,
      u_where: WHERE[where] ?? 0,
      u_dots: DOTS[choice(values, "dots")] ?? 0,
      u_seed: input.seed + 11,
    });
    gpu.release(core, soft, mask);
    return out;
  },
};

export default veil;
