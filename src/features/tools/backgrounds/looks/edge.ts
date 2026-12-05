import type { Look } from "./types";

// A rim of light round a card or a pill, the "an agent is at work" border: the palette travels round it in two
// brighter lobes, and a little smoke glows just inside. Warp turns the corners from a card into a pill.
export const edge: Look = {
  id: "edge",
  name: "Edge",
  about: "A rim of light running round a card, like an AI at work.",
  extra: { label: "Width", value: 0.45 },
  palette: ["#07070c", "#3b2bd9", "#ff5fa2", "#ffb35c", "#7fe3ff"],
  promptWords:
    "a thin rim of light round a rounded card on a dark ground, like an AI agent at work: the colours travel round the rim in two brighter lobes with a soft bloom, and a faint glow just inside",
  shapeAfter: null,
  glsl: /* glsl */ `
// distance to a box of half-size b with corners rounded by r
float roundedBox(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }

vec3 scene(vec2 p) {
  vec2 q = (p - focus()) / uSize;
  vec2 b = vec2(min(.4 * aspect(), .62), .26);
  float d = roundedBox(q, b, mix(.045, b.y, uWarp));
  float a = atan(q.y * b.x / b.y, q.x + 1e-5) / TAU + .5; // 0..1 once round the shape
  float lobe = .25 + .75 * pow(.5 + .5 * cos(TAU * a * 2. - 2. * uPhase + uSeed), 1.5);
  vec3 light = rampFrom(abs(fract(a + uPhase / TAU + uSeed * .13) * 2. - 1.), 1.); // the colours walk round, no seam
  float w = mix(.0035, .02, uExtra), ad = abs(d);
  float k = clamp((exp(-ad / w) * 1.15 + exp(-ad * mix(34., 10., uExtra)) * .5) * lobe, 0., 1.);
  float smoke = (.5 + .5 * fbm3(q * 3.2 + orbit(1., .4) + seedOffset())) * smoothstep(.01, -.03, d) * exp(d * 13.) * .3 * lobe; // near the rim only: the middle stays dark
  vec3 c = mix(ground(), light * (1. + .7 * exp(-ad / w) * lobe), k);
  return mix(c, light, smoke);
}`,
};
