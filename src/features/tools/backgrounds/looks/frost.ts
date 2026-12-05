import type { Look } from "./types";

// Colour behind frosted glass: soft colour fields, each pixel averaging a few jittered looks through the pane.
export const frost: Look = {
  id: "frost",
  name: "Frost",
  about: "Colour seen through a frosted pane.",
  extra: { label: "Frost", value: 0.6 },
  palette: ["#eef0f3", "#c8d3e6", "#f0d9cf", "#fafafa"],
  promptWords: "soft out-of-focus shapes of pale colour seen through a frosted glass pane, a fine diffusing grain and faint drawn streaks",
  shapeAfter: null,
  glsl: /* glsl */ `
vec3 field(vec2 q) {
  vec3 sum = uCols[0] * .6;
  float weights = .6, a = aspect();
  for (int i = 1; i < 6; i++) {
    if (float(i) >= uCount) break;
    float fi = float(i);
    vec2 h = hash22(vec2(fi * 2.71 + uSeed, fi * 1.37 + uSeed * .61));
    float angle = TAU * (fi / max(uCount - 1., 1.)) + h.x * 2. + uSeed;
    vec2 centre = vec2(cos(angle) * .34 * min(a, 1.8), sin(angle) * .22) * (.4 + .8 * h.y) + orbit(1., .06) * (mod(fi, 2.) * 2. - 1.);
    float d = length(q - centre);
    float w = 2.4 * smoothstep(.2 + .1 * h.y, .05, d + uWarp * .08 * fbm3(q * 2. + fi));
    sum += w * uCols[i];
    weights += w;
  }
  return oklabToLinear(sum / weights);
}

vec3 scene(vec2 p) {
  vec2 q = (p - focus() * .5) / uSize;
  // frosted glass scatters each pixel's view a little: average a few jittered looks behind it
  vec3 c = vec3(0.);
  float amount = mix(.006, .07, uExtra);
  for (int k = 0; k < 4; k++) {
    vec2 j = hash22(gl_FragCoord.xy + float(k) * 17.3) - .5;
    c += field(q + j * amount);
  }
  c *= .25;
  vec2 fp = gl_FragCoord.xy / uRes.y;
  c *= 1. + .02 * noise(vec2(fp.x * 90., fp.y * 3.) + seedOffset()); // faint drawn-glass streaks
  return mix(c, vec3(1.), .04);
}`,
};
