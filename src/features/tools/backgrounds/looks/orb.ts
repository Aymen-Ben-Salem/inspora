import type { Look } from "./types";

// A sphere with weather inside: warped noise mapped onto a sphere's normal, a fresnel rim and a glow around it.
// Gloss adds the shading, the rim and the highlight.
export const orb: Look = {
  id: "orb",
  name: "Orb",
  about: "A sphere with weather inside.",
  extra: { label: "Gloss", value: 0.7 },
  palette: ["#0b0b12", "#3a1c71", "#d76d77", "#ffaf7b"],
  promptWords: "a glossy sphere on a dark ground with swirling weather inside it, a bright rim, a small highlight and a soft glow around it",
  shapeAfter: null,
  glsl: /* glsl */ `
vec3 scene(vec2 p) {
  vec2 q = (p - focus()) / uSize;
  float R = .3, r = length(q), px = 1.5 / uRes.y / uSize;
  vec3 glow = rampFrom(.8, 1.);
  float e = max(r - R, 0.);
  vec3 c = ground() + glow * (exp(-e * 9.) * .8 + exp(-e * 2.6) * .22) * (1. - .9 * luma(ground())) * (.3 + .7 * uExtra);
  if (r < R + px) {
    float z = sqrt(max(R * R - r * r, 0.)) / R;
    vec3 n = vec3(q / R, z);
    vec2 s1 = n.xy / (z * .55 + .45) * (1.2 + 1.4 * uWarp) + seedOffset();
    vec2 s2 = n.xy * (2.2 + 1.6 * uWarp) + seedOffset() + 9.;
    float f1 = fbm(s1 + orbit(1., .45) + .8 * vec2(fbm3(s1 * 1.3 - orbit(1., .4)), fbm3(s1 * 1.3 + 3.1 + orbit(2., .2))));
    float f2 = fbm3(s2 - orbit(1., .3));
    float t = clamp(.5 + .55 * f1 + .2 * n.y + .12 * f2, 0., 1.);
    vec3 body = rampFrom(t, 1.) * (.5 + .5 * z);
    body += rampFrom(1., 1.) * smoothstep(.25, .9, f2 * .5 + .5) * .22 * z;
    body = mix(rampFrom(t, 1.), body, uExtra);
    body += rampFrom(1., 1.) * pow(1. - z, 2.5) * 1.3 * uExtra;
    vec3 L = normalize(vec3(-.45, .55, .7));
    float d = max(dot(n, L), 0.);
    body += (pow(d, 48.) * 1.1 + pow(d, 6.) * .07) * uExtra;
    c = mix(c, body, smoothstep(R + px, R - px, r));
  }
  return c;
}`,
};
