import type { Look } from "./types";

// Watercolour: each colour after the first is a pool of pigment that filters the paper under it, its edge
// broken by the paper's grain and darkened where it dried.
export const wash: Look = {
  id: "wash",
  name: "Wash",
  about: "Watercolour pooling on cold-press paper.",
  extra: { label: "Wetness", value: 0.5 },
  palette: ["#f6f3ec", "#e7c9b8", "#c9d6e3", "#e3dcc0"],
  promptWords:
    "watercolour pigment pooling on textured paper: soft blooms of colour with darker dried edges and a fine granulation, the paper showing between them",
  shapeAfter: null,
  glsl: /* glsl */ `
vec3 scene(vec2 p) {
  vec2 q = (p - focus() * .6) / uSize;
  vec3 paper = ground(), c = paper;
  float a = aspect();
  for (int i = 1; i < 6; i++) {
    if (float(i) >= uCount) break;
    float fi = float(i);
    vec2 h = hash22(vec2(fi * 3.17 + uSeed, fi * 1.91 + uSeed * .37));
    float angle = TAU * (fi / max(uCount - 1., 1.)) + h.x * 1.6 + uSeed;
    vec2 centre = vec2(cos(angle) * .36 * min(a, 1.8), sin(angle) * .24) * (.5 + .7 * h.y)
      + orbit(1., .025 + .02 * h.x) * (mod(fi, 2.) * 2. - 1.);
    float r = (.2 + .12 * h.y) * (1. + .05 * sin(uPhase + fi));
    // the paper breaks the pigment's edge
    float edge = length(q - centre) + (.03 + uWarp * .12) * fbm(q * 4.5 + fi * 7.1 + orbit(1., .15));
    float w = smoothstep(r + .015, r - .05, edge);
    float rim = exp(-pow((edge - r + .01) / .014, 2.)) * uExtra; // the dried bloom's edge
    vec3 pigment = oklabToLinear(uCols[i]);
    vec3 stain = clamp(pigment / max(paper, vec3(.05)), 0., 1.15); // pigment filters the paper underneath
    float body = .75 + .25 * fbm3(q * 2.2 + fi * 3.3 - orbit(1., .2));
    c *= mix(vec3(1.), stain, w * body);
    c *= mix(vec3(1.), stain * stain, rim * .9 * w + rim * .35);
  }
  // granulation: pigment settling into the paper's tooth
  vec2 fp = gl_FragCoord.xy / uRes.y;
  c *= 1. - .035 * (noise(fp * 220. + seedOffset()) * .5 + .5) * (1. - luma(c) / max(luma(paper), .01) * .7);
  return c;
}`,
};
