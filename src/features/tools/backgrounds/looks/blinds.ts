import type { Look } from "./types";

// Afternoon sun through a slatted blind on a pale wall: a window of bars that blur with distance, broken by
// leaves swaying outside.
export const blinds: Look = {
  id: "blinds",
  name: "Blinds",
  about: "Afternoon sun through a blind on a pale wall.",
  extra: { label: "Slats", value: 0.5 },
  palette: ["#e9e1d6", "#f1d2b4", "#f8e3c8", "#fff4e4"],
  promptWords:
    "afternoon sun through a slatted blind falling at an angle on a pale wall: bright bars that soften as they travel, broken gently by leaves swaying outside",
  shapeAfter: null,
  glsl: /* glsl */ `
vec3 scene(vec2 p) {
  vec2 q = (p - focus()) / uSize;
  float angle = -.5 + .3 * uWarp, sway = .012 * sin(uPhase + uSeed);
  vec2 r = mat2(cos(angle), sin(angle), -sin(angle), cos(angle)) * q;
  float window = smoothstep(.5, .16, abs(r.x + .04 + sway)) * smoothstep(.42, .14, abs(r.y - .02));
  float s = .5 + .5 * sin((r.y + sway * 2.) * mix(6., 16., uExtra) * TAU);
  float edge = .05 + .3 * smoothstep(-.45, .55, r.x); // the slats blur as the light travels further
  float slat = smoothstep(.5 - edge, .5 + edge, s);
  float leaf = smoothstep(-.12, .2, fbm(q * 2.2 + seedOffset() + orbit(1., .07)) + .05 * sin(uPhase + q.x * 3.));
  float light = window * slat * mix(1., leaf, .75);
  vec3 wall = ground() * (.7 + .06 * fbm3(q * 4. + seedOffset())) * (1. - .12 * length(p));
  return mix(wall, mix(ground(), rampFrom(.85, 1.), .75) * 1.32, light);
}`,
};
