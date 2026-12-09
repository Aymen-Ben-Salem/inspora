import { choice, type Effect, num } from "../engine/effect";
import { RenderError } from "../engine/errors";
import { lutUniform } from "../engine/gpu/glsl";
import { blur3, sample } from "../engine/gpu/passes";

// Paint: the picture laid in with a brush, as oil (strokes that catch the light), gouache (flat and matt) or
// watercolour (pooling at edges, on grained paper). Each cell takes the calmest of eight soft windows round it, so
// colour settles into flat strokes that keep their edges. Ported from his `drawPaint` (effects.js at dd71277); his CPU
// loops are GPU passes here, working in 0..255 on float targets.

const FIELDS = `
uniform sampler2D u_grid;
uniform vec3 u_lut;
uniform bool u_square;
float lutF(float v) { // his float table: Contrast and Light on the byte, turned round for Invert, clamped
  float x = (v - 128.0) * u_lut.x + 128.0 + u_lut.y;
  if (u_lut.z > 0.5) x = 255.0 - x;
  return clamp(x, 0.0, 255.0);
}
void main() {
  vec3 c = floor(texelFetch(u_grid, ivec2(gl_FragCoord.xy), 0).rgb * 255.0 + 0.5);
  vec3 t = vec3(lutF(c.r), lutF(c.g), lutF(c.b));
  float l = dot(t, LUMA);
  o_col = u_square ? vec4(l * l, 0.0, 0.0, 0.0) : vec4(t, l);
}`;

const WINDOWS = `
uniform sampler2D u_mean;
uniform sampler2D u_square;
uniform float u_reach;
void main() {
  vec3 acc = vec3(0.0);
  float wsum = 0.0;
  for (int q = 0; q < 8; q++) { // eight soft windows round the cell, each weighted by how calm it is
    float a = float(q) * 0.7853981633974483;
    vec2 p = gl_FragCoord.xy + vec2(cos(a), sin(a)) * u_reach;
    vec4 m = bilin(u_mean, p);
    float vr = max(0.0, bilin(u_square, p).r - m.a * m.a), w = 1.0 / (1.0 + pow(vr / 40.0, 4.0));
    acc += m.rgb * w;
    wsum += w;
  }
  vec3 c = acc / wsum;
  o_col = vec4(c, dot(c, LUMA) / 255.0);
}`;

const DRAW = `
uniform sampler2D u_paint;
uniform sampler2D u_noise;
uniform vec2 u_full;
uniform int u_medium;
uniform float u_strokes;
uniform float u_wet;
uniform float u_step; // a cell of the full render's grid, in this grid's cells
void main() {
  vec2 k = u_full / u_size, P = gl_FragCoord.xy * k, at = P - 0.5; // at: the pixel's corner in the full render, as his loops count
  vec2 cells = vec2(textureSize(u_paint, 0)), p = P * cells / u_full;
  float H = u_full.y;
  float l0 = bilin(u_paint, p).a;
  float gx = bilin(u_paint, p + vec2(u_step, 0.0)).a - bilin(u_paint, p - vec2(u_step, 0.0)).a;
  float gy = bilin(u_paint, p + vec2(0.0, u_step)).a - bilin(u_paint, p - vec2(0.0, u_step)).a;
  float f = 1.0, add = 0.0;
  if (u_medium == 0) { // oil: strokes along the form, lit from the upper left
    float ang = atan(gy, gx) + 1.5707963267948966, ca = cos(ang), sa = sin(ang);
    float nn = vnoise(u_noise, vec2((at.x * ca + at.y * sa) / (H * 0.03), (-at.x * sa + at.y * ca) / (H * 0.004))) - 0.5;
    float hx = gx * 2.0 + nn * u_strokes * 0.25 * ca, hy = gy * 2.0 + nn * u_strokes * 0.25 * sa, lit = hx * -0.6 + hy * -0.75;
    f = 1.0 + lit * u_strokes * 1.6;
    add = max(0.0, lit * u_strokes - 0.08) * 120.0;
  } else if (u_medium == 2) { // watercolour: pooled at the edges, the paper's grain in the darks
    float e = min(1.0, length(vec2(gx, gy)) * 6.0), gr = vnoise(u_noise, at / (H * 0.004));
    f = 1.0 - e * u_wet * 0.35 - (1.0 - l0) * (gr - 0.5) * 0.25;
  } else { // gouache: a fine matt grain
    f = 1.0 - (vnoise(u_noise, at / (H * 0.0025)) - 0.5) * 0.06;
  }
  vec3 val = bilin(u_paint, p).rgb * f + add;
  if (u_medium == 2) val += (255.0 - val) * 0.12;
  o_col = vec4(clamp(val, 0.0, 255.0) / 255.0, 1.0);
}`;

const MEDIUM: Readonly<Record<string, number>> = { oil: 0, gouache: 1, water: 2 };

const paint: Effect = {
  shaders: [FIELDS, WINDOWS, DRAW],
  render(gpu, input) {
    if (gpu.float === "rgba8") throw new RenderError("This device can’t draw Paint. Try another effect."); // it needs float targets
    const { width: W, height: H } = input.full, { values, tone } = input, brush = num(values, "brush");
    const rows = Math.max(160, Math.min(H, Math.round(H / (1 + brush * 1.3)))), cols = Math.max(4, Math.round((W * rows) / H));
    const R = Math.max(2, Math.round((3 + brush * 10) * Math.min(1, rows / 700) ** 0.3 * (rows / 600)));
    const rb = Math.max(1, Math.round(R * 0.45)); // the windows' blur, in the full render's grid cells
    // A draft's grid is no finer than its own pixels, nor coarser than the full render's grid made smaller or than its
    // blur can follow (a radius of a cell at least), with its reaches scaled to match: the full render's look at the
    // draft's size. On a big picture a half-size draft's grid passes then cost gridScale² of the full render's: a
    // quarter at Brush 0, about two thirds at the default, all of it from Brush 0.77 up. A full render keeps his grid.
    const gridScale = Math.max(input.size.height / H, Math.min(1, input.size.height / rows), 1 / rb);
    const gridRows = Math.max(1, Math.round(rows * gridScale)), gridCols = Math.max(1, Math.round(cols * gridScale));
    const grid = sample(gpu, input.source, gridCols, gridRows), fmt = gpu.float;
    const lut = lutUniform(tone);
    const fields = gpu.target(gridCols, gridRows, fmt);
    const squares = gpu.target(gridCols, gridRows, gpu.floatOne); // one channel is all it needs
    gpu.draw(FIELDS, fields, { u_grid: grid, u_lut: lut, u_square: false });
    gpu.draw(FIELDS, squares, { u_grid: grid, u_lut: lut, u_square: true });
    gpu.release(grid);
    const radius = Math.max(1, Math.round(rb * gridScale)), mean = blur3(gpu, fields, radius), meanSquare = blur3(gpu, squares, radius);
    gpu.release(fields, squares);
    const settled = gpu.target(gridCols, gridRows, fmt);
    gpu.draw(WINDOWS, settled, { u_mean: mean, u_square: meanSquare, u_reach: R * 0.75 * gridScale });
    gpu.release(mean, meanSquare);
    const out = gpu.target(input.size.width, input.size.height);
    gpu.draw(DRAW, out, {
      u_paint: settled,
      u_noise: gpu.noise,
      u_full: [W, H],
      u_medium: MEDIUM[choice(values, "medium")] ?? 0,
      u_strokes: num(values, "strokes"),
      u_wet: num(values, "wet"),
      u_step: gridScale,
    });
    gpu.release(settled);
    return out;
  },
};

export default paint;
