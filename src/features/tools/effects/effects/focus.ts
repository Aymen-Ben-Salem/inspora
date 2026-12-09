import { choice, type Effect, num } from "../engine/effect";
import { LUT8, lutUniform } from "../engine/gpu/glsl";
import type { Surface } from "../engine/gpu/gpu";
import { blur3, sample } from "../engine/gpu/passes";

// Focus: the picture sharp in one place and softer away from it (below, above, either side of a band, or round the
// middle), as a lens's depth of field does; Miniature lifts the colour and contrast in the sharp part, as a tilt-shift
// print does. Five softer copies, each half the last one's size and smoothed with three boxes, are mixed per pixel.
// Ported from his `drawFocus` (effects.js at dd71277).

const FOCUS = `
${LUT8}
uniform sampler2D u_l0;
uniform sampler2D u_l1;
uniform sampler2D u_l2;
uniform sampler2D u_l3;
uniform sampler2D u_l4;
uniform sampler2D u_l5;
uniform vec2 u_full;
uniform int u_shape;
uniform float u_at;
uniform float u_reach;
uniform float u_amount;
uniform float u_mini;
// a level read between its texels, Contrast, Light and Invert applied to each texel first (his levels hold them as bytes)
vec3 level(sampler2D t, vec2 P) {
  ivec2 s = textureSize(t, 0);
  vec2 q = clamp(P * vec2(s) / u_full - 0.5, vec2(0.0), vec2(s - 1));
  ivec2 a = ivec2(floor(q)), b = min(a + 1, s - 1);
  vec2 f = q - vec2(a);
  vec3 c00 = lut8(floor(texelFetch(t, a, 0).rgb * 255.0 + 0.5)), c10 = lut8(floor(texelFetch(t, ivec2(b.x, a.y), 0).rgb * 255.0 + 0.5));
  vec3 c01 = lut8(floor(texelFetch(t, ivec2(a.x, b.y), 0).rgb * 255.0 + 0.5)), c11 = lut8(floor(texelFetch(t, b, 0).rgb * 255.0 + 0.5));
  return mix(mix(c00, c10, f.x), mix(c01, c11, f.x), f.y);
}
vec3 levelAt(int i, vec2 P) {
  if (i == 1) return level(u_l1, P);
  if (i == 2) return level(u_l2, P);
  if (i == 3) return level(u_l3, P);
  if (i == 4) return level(u_l4, P);
  return level(u_l5, P);
}
void main() {
  vec2 k = u_full / u_size, P = gl_FragCoord.xy * k, at = P - 0.5;
  float v = at.y / u_full.y, re = max(0.05, u_reach), u;
  if (u_shape == 0) u = (v - u_at) / re;
  else if (u_shape == 1) u = (1.0 - v - u_at) / re;
  else if (u_shape == 2) u = (abs(v - u_at) - 0.06) / re;
  else {
    float a = u_full.x / u_full.y;
    u = (length(vec2((at.x / u_full.x - 0.5) * a, v - 0.5)) / length(vec2(a / 2.0, 0.5)) - u_at * 0.8) / re;
  }
  float t = clamp(u, 0.0, 1.0), L = t * t * (3.0 - 2.0 * t) * u_amount * 5.0;
  int i0 = min(4, int(L));
  float f = L - float(i0);
  vec3 p = i0 == 0 ? lut8(floor(texelFetch(u_l0, ivec2(gl_FragCoord.xy), 0).rgb * 255.0 + 0.5)) : levelAt(i0, P);
  vec3 q = f > 0.0 ? levelAt(i0 + 1, P) : p;
  vec3 c = roundEven(clamp(p + (q - p) * f, 0.0, 255.0));
  if (u_mini > 0.0) { // Miniature: more colour and contrast where it is sharp
    float m = (c.r + c.g + c.b) / 3.0, g = 1.0 + u_mini * 0.45 * (1.0 - t);
    c = clamp((m + (c - m) * g - 128.0) * (1.0 + u_mini * 0.12) + 128.0, 0.0, 255.0);
  }
  o_col = vec4(c / 255.0, 1.0);
}`;

const SHAPES: Readonly<Record<string, number>> = { bottom: 0, top: 1, band: 2, radial: 3 };

const focus: Effect = {
  shaders: [FOCUS],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values } = input;
    // the sharp picture at the size drawn, and five softer copies laid out at the full size, so a draft blurs alike
    const levels: Surface[] = [sample(gpu, input.source, input.size.width, input.size.height)];
    for (let k = 1; k < 6; k++) {
      const q = 2 ** k * Math.max(1, H / 1400), w = Math.max(2, Math.round(W / q / 1.2)), h = Math.max(2, Math.round(H / q / 1.2));
      const small = sample(gpu, input.source, w, h);
      levels.push(blur3(gpu, small, Math.max(1, Math.round(1 + k * 0.5)), "rgba8"));
      gpu.release(small);
    }
    const out = gpu.target(input.size.width, input.size.height);
    gpu.draw(FOCUS, out, {
      u_lut: lutUniform(input.tone),
      u_l0: levels[0],
      u_l1: levels[1],
      u_l2: levels[2],
      u_l3: levels[3],
      u_l4: levels[4],
      u_l5: levels[5],
      u_full: [W, H],
      u_shape: SHAPES[choice(values, "shape")] ?? 0,
      u_at: num(values, "at"),
      u_reach: num(values, "reach"),
      u_amount: num(values, "amount"),
      u_mini: num(values, "mini"),
    });
    gpu.release(...levels);
    return out;
  },
};

export default focus;
