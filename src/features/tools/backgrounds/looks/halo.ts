import type { Look } from "./types";

// A shape of light from a rounded-box distance field: Warp morphs it from a card to a circle to a ring, and the
// colour deepens towards its middle.
export const halo: Look = {
  id: "halo",
  name: "Halo",
  about: "A shape of light. Warp turns it from card to circle to ring.",
  extra: { label: "Softness", value: 0.5 },
  palette: ["#f6f5f7", "#c9bff9", "#8b84ee", "#5657c6", "#283080"],
  promptWords: "a soft glowing shape (a card, a circle or a ring) on the first colour, its colour deepening towards the middle",
  shapeAfter: null,
  glsl: /* glsl */ `
// distance to a box of half-size b with corners rounded by r
float roundedBox(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }

vec3 scene(vec2 p) {
  vec2 q = (p - focus()) / uSize;
  float s = clamp(uWarp + .45 * smoothstep(0., .3, uWarp) * sin(uPhase + uSeed), 0., 1.);
  float H = .27, toCircle = smoothstep(0., .5, s), toRing = smoothstep(.5, 1., s);
  vec2 b = mix(vec2(max(H * 1.05, .5 * aspect() * .7), H * 1.05), vec2(H), toCircle);
  float d = roundedBox(q, b, mix(.11, H, toCircle));
  float w = mix(H, .055, toRing);
  d = mix(d, abs(d + w) - w, toRing);
  d += .03 * fbm3(q * 2.2 + orbit(1., .35) + seedOffset());
  float feather = mix(.012, .13, uExtra);
  float inside = 1. - smoothstep(-feather, feather, d);
  float dm = mix(d, (length(q / (b + .04)) - 1.) * H * 1.2, .55 * (1. - toRing));
  float depth = smoothstep(feather * .5, -.34 * (1. - toRing * .75), dm + .02 * fbm3(q * 3. - orbit(1., .3)));
  return mix(ground(), rampFrom(depth, 1.), inside);
}`,
};
