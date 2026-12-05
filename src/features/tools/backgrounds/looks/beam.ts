import type { Look } from "./types";

// One shaft of light across a pale wall: a soft core and halo along a line, a little dust in it.
export const beam: Look = {
  id: "beam",
  name: "Beam",
  about: "One soft shaft of light across a pale wall.",
  extra: { label: "Angle", value: 0.35 },
  palette: ["#e6e2dc", "#efebe5", "#f8f6f2", "#fffdf8"],
  promptWords: "one soft shaft of light falling diagonally across a pale wall, a gentle glow around it and a little drifting dust",
  shapeAfter: null,
  glsl: /* glsl */ `
vec3 scene(vec2 p) {
  vec2 q = (p - focus() * .5) / uSize;
  float angle = mix(-1.25, 1.25, uExtra) + .06 * sin(uPhase);
  vec2 dir = vec2(cos(angle), sin(angle)), across = vec2(-dir.y, dir.x);
  float along = dot(q, dir);
  float d = dot(q, across) + .035 * sin(uPhase + .5) + uWarp * .07 * fbm3(q * 1.4 + orbit(1., .2) + seedOffset());
  float width = .1 * (1. + .3 * along);
  float core = exp(-d * d / (width * width));
  float halo = exp(-abs(d) / (width * 3.2)) * .45;
  float dust = .5 + .5 * fbm3(q * 7. + orbit(1., .3) + seedOffset());
  float wall = .25 * smoothstep(.9, -.6, length(q));
  float t = clamp(wall + core * .7 + halo * .5, 0., .985) * (.94 + .06 * dust);
  return rampFrom(t, 0.);
}`,
};
