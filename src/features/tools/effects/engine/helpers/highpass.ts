import type { Gpu, Surface } from "../gpu/gpu";

// The picture's light against a box blur of it: the fine edges a high-pass keeps, for effects that lay them over
// what they draw (Infrared's X-ray, Thermal's Edges). His blurred the light in floats at the output's pixels. Here the
// blur runs along the rows in one pass and down the columns in the shader that reads it, so its only rounding is the
// rows' (bytes, on a device that can't draw into floats), which the edges, often multiplied many times, can bear.

const ROWS = `
uniform sampler2D u_pic;
uniform int u_r;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), last = textureSize(u_pic, 0) - 1;
  float sum = 0.0;
  for (int t = -u_r; t <= u_r; t++) sum += dot(texelFetch(u_pic, ivec2(clamp(p.x + t, 0, last.x), p.y), 0).rgb, LUMA);
  o_col = vec4(sum / float(2 * u_r + 1), 0.0, 0.0, 1.0);
}`;

/**
 * The light of `pic` blurred along its rows by a box of radius r: a new surface of its size, in one channel, for
 * HIGH_PASS_GLSL's `highPass` to finish. The caller releases it.
 */
export function lightRows(gpu: Gpu, pic: Surface, r: number): Surface {
  const rows = gpu.target(pic.width, pic.height, gpu.floatOne);
  gpu.draw(ROWS, rows, { u_pic: pic, u_r: r });
  return rows;
}

/**
 * GLSL: `highPass(pic, rows, p, r)`, the light of `pic` at texel p (0..1) less its box blur of radius r there, `rows`
 * being lightRows of the same picture and radius. Edges clamped, as his blur's were.
 */
export const HIGH_PASS_GLSL = `
float highPass(sampler2D pic, sampler2D rows, ivec2 p, int r) {
  int last = textureSize(rows, 0).y - 1;
  float b = 0.0;
  for (int t = -r; t <= r; t++) b += texelFetch(rows, ivec2(p.x, clamp(p.y + t, 0, last)), 0).r;
  return dot(texelFetch(pic, p, 0).rgb, LUMA) - b / float(2 * r + 1);
}
`;

export const SHADERS = [ROWS];
