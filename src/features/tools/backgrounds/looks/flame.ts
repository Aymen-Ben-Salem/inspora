import type { Look } from "./types";

// Soft flames rising from the bottom edge: heat falls off with height, and rising noise makes the tongues.
export const flame: Look = {
  id: "flame",
  name: "Flame",
  about: "Soft flames rising from the bottom edge.",
  extra: { label: "Height", value: 0.5 },
  palette: ["#141210", "#2a1008", "#7a2410", "#d0601e", "#e8b040", "#f4e6a0"],
  promptWords: "soft flames rising from the bottom edge into a dark ground, brightest and hottest at the base",
  shapeAfter: null,
  glsl: /* glsl */ `
// Noise that rises without end and still loops: two copies half a loop apart, cross-faded so each one is
// invisible at the moment it jumps back.
float rising(vec2 q) {
  float t = uPhase / TAU, f1 = fract(t), f2 = fract(t + .5), w1 = 1. - abs(2. * f1 - 1.);
  float a = fbm(vec2(q.x * 2.4, q.y * 1.5 - f1 * 2.4) + seedOffset());
  float b = fbm(vec2(q.x * 2.4 + 7.3, q.y * 1.5 - f2 * 2.4) + seedOffset());
  return mix(b, a, w1) * (1. + .4 * abs(w1 - .5));
}

vec3 scene(vec2 p) {
  vec2 f = focus();
  f.y = max(f.y, -.2); // the flames can be lowered, but not out of the frame
  vec2 q = vec2(p.x - f.x, p.y) / uSize;
  float y = q.y + .5 / uSize - f.y / uSize;
  float hy = y / mix(.35, 1.1, uExtra);
  float n = rising(vec2(q.x * 1.2, y * 1.4));
  float n2 = fbm3(vec2(q.x * 6., y * 2.5) - orbit(1., .6) + seedOffset());
  float spread = exp(-q.x * q.x * mix(1.2, .15, uWarp));
  float tongues = n * (.7 + .5 * uWarp) + .25 * n2;
  float heat = (.85 - hy * 1.25) * spread + tongues * 1.25 * smoothstep(1.4, .1, hy) * (.6 + .4 * hy) - .08;
  heat = clamp(heat, 0., 1.3);
  vec3 c = rampFrom(smoothstep(.05, 1., heat), 0.);
  c += rampFrom(1., 0.) * smoothstep(.9, 1.3, heat) * .8;
  return c;
}`,
};
