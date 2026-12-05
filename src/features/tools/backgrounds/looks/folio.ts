import type { Look } from "./types";

// Paper creased in window light: a height field of two creases, shaded by its slope, under a soft band of light.
export const folio: Look = {
  id: "folio",
  name: "Folio",
  about: "A sheet of paper in window light.",
  extra: { label: "Light", value: 0.3 },
  palette: ["#d9d4cb", "#e9e5dd", "#f4f1ea", "#fbfaf6"],
  promptWords:
    "a sheet of off-white paper with two soft creases in window light: one side of each fold lit, the other in faint shade, a wide soft band of light across it, very low contrast, faint paper fibres",
  shapeAfter: null,
  glsl: /* glsl */ `
float softAbs(float x, float k) { return sqrt(x * x + k * k); }

// Two creases, a valley and a soft ridge, so one side of each catches the light and the other falls into shade.
float fold(vec2 q) {
  vec2 n1 = normalize(vec2(1., .35 + .3 * sin(uSeed * 1.3)));
  vec2 n2 = normalize(vec2(-.45 + .2 * cos(uSeed), 1.));
  float c1 = dot(q, n1) - .22 + .05 * sin(uPhase);
  float c2 = dot(q, n2) + .18 + .04 * cos(uPhase);
  float h = -softAbs(c1, .05) * .34 + softAbs(c2, .08) * .16;
  return h * uWarp * 2.2 + .025 * fbm3(q * .8 + orbit(1., .15) + seedOffset());
}

vec3 scene(vec2 p) {
  vec2 q = (p - focus() * .4) * 1.4 / uSize;
  float e = 2. / uRes.y * 1.4 / uSize;
  float h0 = fold(q), hx = fold(q + vec2(e, 0.)), hy = fold(q + vec2(0., e));
  vec3 n = normalize(vec3(-(hx - h0) / e, -(hy - h0) / e, 1.));
  float angle = mix(-.9, .9, uExtra);
  vec2 dir = vec2(cos(angle), sin(angle));
  // a wide soft band of window light, drifting a little each loop
  float band = smoothstep(-1.05, .85, dot(p, dir) + .08 * sin(uPhase));
  vec3 L = normalize(vec3(dir * .6, .8));
  float shade = dot(n, L) - L.z; // light gained or lost against a flat sheet
  vec3 c = rampFrom(clamp(.22 + band * .5 + shade * 2.4, 0., 1.), 0.);
  // paper fibres: long thin strands and a fine tooth, barely there
  vec2 fp = (gl_FragCoord.xy - .5 * uRes) / uRes.y * 1.4;
  float fibre = noise(vec2(fp.x * 4., fp.y * 34.) + seedOffset()) * .5 + noise(fp * 190.) * .5;
  return c * (1. + .022 * fibre);
}`,
};
