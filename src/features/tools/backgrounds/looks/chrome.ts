import type { Look } from "./types";

// Liquid metal: a warped noise height field reflecting a studio made of the palette (dark floor, bright horizon,
// soft sky and one window).
export const chrome: Look = {
  id: "chrome",
  name: "Chrome",
  about: "Liquid metal reflecting the palette.",
  extra: null,
  palette: ["#0c0d10", "#2a2f38", "#6b7686", "#c9d2dc", "#ffffff"],
  promptWords: "liquid chrome: a smooth rippling metal surface reflecting a studio of dark floor, bright horizon and one window light",
  shapeAfter: null,
  glsl: /* glsl */ `
float height(vec2 q) {
  vec2 w = vec2(noise(q * .7 + orbit(1., .3)), noise(q * .7 + vec2(3.3, 1.7) - orbit(1., .3)));
  return noise(q + (.5 + 1.4 * uWarp) * w + orbit(2., .1)) + .35 * noise(q * 2.1 + w - orbit(1., .2));
}

// the studio the metal reflects: dark floor, a bright horizon band, a soft sky and one window light
vec3 studio(vec3 r) {
  float y = r.y;
  vec3 c = mix(ramp(0.) * .55, ramp(.45), smoothstep(-.8, -.02, y));
  c = mix(c, ramp(.75), smoothstep(.05, .9, y));
  c += ramp(1.) * exp(-pow((y - .08) * 9., 2.)) * 1.6;
  c += ramp(1.) * smoothstep(.12, 0., length(r.xy - vec2(-.55, .55))) * 2.2;
  return c;
}

vec3 scene(vec2 p) {
  vec2 q = (p - focus() * .5) * 1.6 / uSize + seedOffset();
  float e = 1.5 / uRes.y * 1.6 / uSize;
  float h0 = height(q), hx = height(q + vec2(e, 0.)), hy = height(q + vec2(0., e));
  vec3 n = normalize(vec3(-(hx - h0) / e * .5, -(hy - h0) / e * .5, 1.));
  vec3 r = reflect(vec3(0., 0., -1.), n);
  vec3 c = studio(r);
  c *= .75 + .25 * n.z;
  return c;
}`,
};
