import type { Look } from "./types";

// Silk: a twice domain-warped noise field through the palette, lit by its own slope so the folds catch a sheen.
// (Marko's id for it was "flow".)
export const silk: Look = {
  id: "silk",
  name: "Silk",
  about: "Folds of silk catching a soft light.",
  extra: null,
  palette: ["#11356f", "#315799", "#597eab", "#a3aad9", "#eda7d6"],
  promptWords: "folds of silk: a smoothly warped field of the colours, lit from the top left so the folds catch a soft sheen",
  shapeAfter: null,
  glsl: /* glsl */ `
vec2 warpTwice(vec2 q, float w) {
  vec2 a = vec2(fbm3(q + orbit(1., .5)), fbm3(q + vec2(5.2, 1.3) - orbit(1., .5)));
  return vec2(fbm3(q + w * a + vec2(1.7, 9.2) + orbit(2., .16)), fbm3(q + w * a + vec2(8.3, 2.8) - orbit(1., .22)));
}

vec3 scene(vec2 p) {
  vec2 q = (p - focus() * .6) * .95 / uSize + seedOffset();
  float w = .5 + 1.9 * uWarp;
  vec2 b = warpTwice(q, w);
  float e = 2.5 / uRes.y * .95 / uSize;
  float f = fbm3(q * .9 + w * b);
  float fx = fbm3((q + vec2(e, 0.)) * .9 + w * b), fy = fbm3((q + vec2(0., e)) * .9 + w * b);
  vec2 slope = vec2(fx - f, fy - f) / e;
  float t = smoothstep(-.5, .55, f * 1.15 + .15 * b.x);
  vec3 c = ramp(t);
  vec3 n = normalize(vec3(-slope * .085 * uSize, 1.));
  vec3 L = normalize(vec3(-.4, .6, .7));
  float lit = dot(n, L);
  c *= .8 + .32 * lit;
  float sheen = pow(max(dot(reflect(-L, n), vec3(0., 0., 1.)), 0.), 24.);
  c += ramp(1.) * sheen * .35 + ramp(1.) * pow(max(lit, 0.), 4.) * .05;
  return c;
}`,
};
