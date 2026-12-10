import { type Effect, num, type Size } from "../engine/effect";
import { blur, blur3, toned } from "../engine/grid";
import { averagedMain } from "../engine/helpers/averaged";
import { fieldOf, readGrid } from "../engine/helpers/read";

// Banknote: the picture engraved in fine parallel lines at an angle that swell in the shadows, wave along their
// length and bend with the picture's broad forms (a wide blur of its light); a second set 60° off fills the darks
// (Cross); rings of a polar wave sit in the flat lights (Rosettes); a soft tint of the picture's own colour lies under
// the ink. Ported from his `drawBanknote` (effects.js at dd71277), whose loop over every pixel is one shader here.

const BANKNOTE = `
uniform sampler2D u_light;
uniform sampler2D u_form;
uniform sampler2D u_grid;
uniform vec2 u_full;
uniform float u_pitch;
uniform vec2 u_rot; // the lines' angle: cos, sin
uniform vec2 u_rot2; // the cross lines', 60° on
uniform float u_wave;
uniform float u_bend;
uniform float u_cross;
uniform float u_rosette;
uniform float u_tint;
uniform vec3 u_ink;
uniform vec3 u_paper;
// a line's ink at e from its middle (in pitches), half as wide as halfWidth: its edges a pixel soft
float lineCover(float halfWidth, float e, float pitch) { return clamp((halfWidth - e) * pitch * 0.9 + 0.5, 0.0, 1.0); }
vec3 shade(vec2 at) {
  vec2 p = (at + 0.5) * vec2(textureSize(u_light, 0)) / u_full;
  float sp = u_pitch, l = bilin(u_light, p).r, f = bilin(u_form, p).r;
  float X = at.x * u_rot.x + at.y * u_rot.y, Y = -at.x * u_rot.y + at.y * u_rot.x;
  float u = Y / sp + u_wave * 1.4 * sin(X / (sp * 30.0) * 6.283) + u_bend * 7.0 * (f - 0.5);
  float cov = lineCover(0.5 * pow(1.0 - l, 1.15), abs(u - round(u)), sp);
  if (u_cross > 0.0 && l < 0.5) {
    float u2 = (-at.x * u_rot2.y + at.y * u_rot2.x) / sp + u_bend * 5.0 * (f - 0.5);
    cov = max(cov, lineCover(0.42 * smooth01(0.5, 0.08, l) * u_cross, abs(u2 - round(u2)), sp));
  }
  if (u_rosette > 0.0 && l > 0.55) {
    float rsp = sp * 1.7;
    vec2 d = at - 0.5 * u_full;
    float rr = length(d), ph = rr > 0.0 ? atan(d.y, d.x) : 0.0; // atan(0, 0) is undefined in GLSL
    float q = rr / rsp + 0.55 * sin(12.0 * ph + rr / (rsp * 9.0)) + 0.25 * sin(5.0 * ph);
    cov = max(cov, lineCover(0.07, abs(q - round(q)), rsp) * smooth01(0.55, 0.75, l) * u_rosette * 0.9);
  }
  vec3 paper = u_paper * 255.0;
  if (u_tint > 0.0) { // the picture's own colour, lightened, where it is colourful
    ivec2 g = textureSize(u_grid, 0);
    vec3 c = texelFetch(u_grid, clamp(ivec2(floor(p)), ivec2(0), g - 1), 0).rgb * 255.0;
    float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b)), sat = mx > 0.0 ? (mx - mn) / mx : 0.0;
    paper += (c + (255.0 - c) * 0.35 - paper) * (u_tint * smooth01(0.15, 0.6, sat) * 0.55);
  }
  return (paper + (u_ink * 255.0 - paper) * cov) / 255.0;
}
${averagedMain("shade")}`;

/**
 * The grid the engraving reads: the picture at up to 700 rows, in the frame's shape, its light smoothed by `boxes` box
 * blurs of a cell (three, his) and its broad form blurred over 4% of the rows. A draft's grid is no finer than its own
 * pixels, the light's smoothing matched by fewer boxes (one box of a cell spreads 2/3 of a cell squared), so a drag of
 * the tone works out about a third of the cells on a big picture. A full render keeps his grid.
 */
export function engravingGrid(full: Size, size: Size): { cols: number; rows: number; boxes: number; formRadius: number } {
  const top = Math.min(full.height, 700), scale = Math.min(1, size.height / top);
  const rows = Math.max(4, Math.round(top * scale)), cols = Math.max(4, Math.round((full.width * rows) / full.height));
  return { cols, rows, boxes: Math.max(1, Math.min(3, Math.round(3 * scale * scale))), formRadius: Math.max(2, Math.round(rows * 0.04)) };
}

const fields = new WeakMap<Uint8Array, Map<string, { light: Float32Array; form: Float32Array }>>();

/** The light (lightly smoothed) and its broad form (a wide blur) on a grid, worked out once per grid, tone and smoothing. */
function lightAndForm(grid: Uint8Array, cols: number, rows: number, contrast: number, light: number, boxes: number, formRadius: number) {
  let byTone = fields.get(grid);
  if (!byTone) fields.set(grid, (byTone = new Map()));
  const key = `${contrast}|${light}|${boxes}|${formRadius}`;
  let found = byTone.get(key);
  if (!found) {
    let L = toned(fieldOf(grid, cols, rows), contrast, light);
    if (boxes === 3) L = blur3(L, cols, rows, 1);
    else for (let b = 0; b < boxes; b++) L = blur(L, cols, rows, 1);
    found = { light: L, form: blur3(L, cols, rows, formRadius) };
    if (byTone.size >= 4) byTone.delete(byTone.keys().next().value!);
    byTone.set(key, found);
  }
  return found;
}

const banknote: Effect = {
  shaders: [BANKNOTE],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values, colours, tone } = input;
    const { cols, rows, boxes, formRadius } = engravingGrid(input.full, input.size);
    const grid = readGrid(gpu, input.source, cols, rows), { light, form } = lightAndForm(grid, cols, rows, tone.contrast, tone.light, boxes, formRadius);
    const lightTex = gpu.upload(cols, rows, "r32f", light), formTex = gpu.upload(cols, rows, "r32f", form), gridTex = gpu.upload(cols, rows, "rgba8", grid);
    const a = (num(values, "angle") * Math.PI) / 180, out = gpu.target(input.size.width, input.size.height);
    gpu.draw(BANKNOTE, out, {
      u_light: lightTex,
      u_form: formTex,
      u_grid: gridTex,
      u_full: [W, H],
      u_pitch: H / num(values, "detail"),
      u_rot: [Math.cos(a), Math.sin(a)],
      u_rot2: [Math.cos(a + Math.PI / 3), Math.sin(a + Math.PI / 3)],
      u_wave: num(values, "wave"),
      u_bend: num(values, "bend"),
      u_cross: num(values, "cross"),
      u_rosette: num(values, "rosette"),
      u_tint: num(values, "tint"),
      u_ink: colours.ink.map((v) => v / 255),
      u_paper: colours.paper.map((v) => v / 255),
    });
    gpu.release(lightTex, formTex, gridTex);
    return out;
  },
};

export default banknote;
