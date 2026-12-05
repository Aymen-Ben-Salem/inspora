import type { Look } from "./types";

// Layers of liquid sheet, stacked from the back (high in the frame) to the front (low). Each sheet folds over at
// its top edge, a curve that bends and travels once per loop: a thin hot line on the fold, a broad sheen below it
// where it reflects a soft box, then the body falling into shadow. Where the edge tilts towards the light it
// shines brighter. A dark first colour gives polished metal with a thin-film sheen on the fold; a light one gives
// clear glass deepening to the palette at its folds. Gloss sets how sharp the highlights are; Warp how many sheets.
export const liquid: Look = {
  id: "liquid",
  name: "Liquid",
  about: "A sheet of liquid metal, or of clear glass on a light colour.",
  extra: { label: "Gloss", value: 0.6 },
  palette: ["#040407", "#141a4a", "#4b3fb8", "#9aa4ff", "#ffe3d6"],
  promptWords:
    "layers of glossy liquid sheet folding over at their bending top edges, each with a thin hot highlight and a soft sheen before falling into shadow; polished metal on a dark ground, clear glass on a light one",
  shapeAfter: null,
  glsl: /* glsl */ `
// the fold line of sheet k of N, as a height at x
float foldLine(float x, float k, float N) {
  float t = uPhase, ph = k * 1.7 + uSeed, spacing = .13 - .03 * uWarp;
  return spacing * (.5 * (N - 1.) - k) + .12 + .16 * x + (.07 + .05 * uWarp) * sin(x * 2.1 + t + ph)
    + .045 * sin(x * 4.3 - x * k * .4 - 2. * t + ph * 1.3) + .02 * sin(x * 7.9 + 3. * t + ph * 2.1);
}

vec3 scene(vec2 p) {
  vec2 q = (p - focus() * vec2(.4, .5)) / uSize;
  vec3 base = ground(), c = base;
  bool light = luma(base) > .45;
  float N = floor(4. + 3. * uWarp + .5), px = 1.5 / uRes.y / uSize, gloss = uExtra;
  for (int i = 0; i < 7; i++) {
    float k = float(i);
    if (k >= N) break;
    float y = foldLine(q.x, k, N), v = y - q.y; // how far below this sheet's fold the point is
    if (v < -px) continue;
    float slope = (foldLine(q.x + .01, k, N) - y) / .01;
    float facing = clamp(.55 + .45 * sin(atan(slope) * 2.2 + 1.1), 0., 1.); // how much of the light this stretch catches
    float thickness = (.07 + .2 * uWarp * .5 + .16 * (.5 + .5 * sin(q.x * 1.4 + k * 2.3 + uPhase + uSeed))) * (1. + .3 * k / N); // widens and pinches as it twists
    float cover = smoothstep(-px, px, v) * smoothstep(thickness, thickness * .55, v);
    vec3 tint = rampFrom(clamp(.15 + .85 * (k + .5) / N + .15 * sin(q.x * 1.3 + k), 0., 1.), 1.);
    float u = v / thickness; // 0 on the fold .. 1 at the sheet's lower edge
    float line = exp(-v / mix(.01, .0022, gloss)), sheen = exp(-pow((u - .18 - .1 * facing) / mix(.2, .07, gloss), 2.));
    float body = pow(1. - clamp(u, 0., 1.), 1.6);
    float glint = pow(max(0., .5 + .5 * sin(q.x * 3.1 - k * 1.9 + uPhase + uSeed)), 8.); // a hot spot travelling along the fold
    if (light) {
      vec3 glass = mix(c, tint, .25 + .45 * u);
      glass = mix(glass, rampFrom(1., 1.) * .75, clamp(line * 1.3 + exp(-pow((u - .95) / .06, 2.)) * .6, 0., .9));
      glass += vec3(1.) * (sheen * facing * .55 + line * glint * .8);
      c = mix(c, glass, cover);
    } else {
      vec3 sheet = tint * (body * .85 + .03) + rampFrom(1., 1.) * sheen * facing * 1.3 * (.4 + .6 * body)
        + vec3(1.) * line * (.4 + 1.2 * facing + 2. * glint);
      sheet += rampFrom(.5 + .5 * sin(q.x * 2.5 + k * 1.9 + uSeed), 1.) * exp(-v / .025) * .35; // a thin-film sheen on the fold
      c = mix(c, sheet, cover);
    }
  }
  return c;
}`,
};
