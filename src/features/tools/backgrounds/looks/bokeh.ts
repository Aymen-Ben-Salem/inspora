import type { Look } from "./types";

// Fourteen lights out of focus, drifting on closed paths; each disc has a faint bright rim, as a real lens gives.
export const bokeh: Look = {
  id: "bokeh",
  name: "Bokeh",
  about: "Out-of-focus lights drifting in the dark.",
  extra: { label: "Blur", value: 0.5 },
  palette: ["#06070d", "#2b1b5e", "#ff7a59", "#ffd36e", "#8fd8ff"],
  promptWords: "a dozen out-of-focus discs of coloured light drifting slowly over a dark ground, overlapping softly, each with a faint bright rim",
  shapeAfter: null,
  glsl: /* glsl */ `
vec3 scene(vec2 p) {
  vec2 q = (p - focus()) / uSize;
  vec3 c = ground() * (1. - .3 * length(p));
  float soft = mix(.04, .5, uExtra);
  for (int i = 0; i < 14; i++) {
    float fi = float(i), h1 = hash12(vec2(fi, uSeed + 1.)), h2 = hash12(vec2(fi + 7., uSeed + 3.)), h3 = hash12(vec2(fi + 13., uSeed + 5.));
    vec2 centre = (vec2(h1, h2) - .5) * vec2(aspect() * 1.15, 1.15)
      + vec2(cos((1. + floor(h3 * 2.)) * uPhase + h1 * TAU), sin(uPhase + h2 * TAU)) * (.03 + .09 * uWarp);
    float r = .045 + .12 * h3, d = length(q - centre) - r;
    float disc = 1. - smoothstep(-soft * r, soft * r + .002, d);
    float rim = exp(-abs(d) / (.003 + .03 * soft)) * .4 * (1. - uExtra);
    c += rampFrom(fract(h1 * 3.7 + h2), 1.) * (disc + rim) * (.22 + .4 * h2);
  }
  return c;
}`,
};
