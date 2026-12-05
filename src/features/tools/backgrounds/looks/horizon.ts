import type { Look } from "./types";

// Light rising from the bottom edge: a warped radial ramp anchored below the frame.
export const horizon: Look = {
  id: "horizon",
  name: "Horizon",
  about: "Light rising from the bottom edge.",
  extra: null,
  palette: ["#4b4fb0", "#8a5fb0", "#d4729a", "#f0a07c", "#f7c79a"],
  promptWords: "a warm glow rising from the bottom edge and fading upward into the first colour, like a sunrise behind the horizon",
  shapeAfter: null,
  glsl: /* glsl */ `
vec3 scene(vec2 p) {
  vec2 f = focus();
  f.y = max(f.y, -.2); // the centre can lower the light, but not out of the frame
  vec2 q = vec2(p.x - f.x, p.y) / uSize;
  float y = q.y + .5 / uSize - f.y / uSize;
  q.x += uWarp * .22 * fbm(vec2(q.x * 1.4 + uSeed, y * 1.2) + orbit(1., .45));
  y += uWarp * .08 * fbm(vec2(q.x * 2.1, y) - orbit(1., .35) + 3.);
  float d = length(vec2(q.x / 1.25, (y + .12) / .95));
  float t = 1. - smoothstep(0., 1.05, d);
  vec3 c = ramp(clamp(t + .04 * sin(y * 9. + uPhase) * t, 0., 1.));
  c += rampFrom(1., 0.) * pow(t, 5.) * .5;
  return c;
}`,
};
