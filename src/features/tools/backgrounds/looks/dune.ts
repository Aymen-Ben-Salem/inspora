import type { Look } from "./types";

// Sand ridges: a ridged-noise height field lit by a low sun, with a fine grain of sand.
export const dune: Look = {
  id: "dune",
  name: "Dune",
  about: "Sand ridges in a low sun.",
  extra: { label: "Sun", value: 0.3 },
  palette: ["#d9c7ad", "#e7d8c2", "#f2e8d8", "#fbf6ee"],
  promptWords: "sand ridges under a low sun: long curved crests lit on one side and in soft shade on the other, a fine grain of sand",
  shapeAfter: null,
  glsl: /* glsl */ `
float height(vec2 q) {
  vec2 r = vec2(q.x * .55 + .3 * sin(q.y * .8 + uSeed), q.y * 1.7);
  float n1 = noise(r + orbit(1., .12) + seedOffset());
  float n2 = noise(r * 2.1 + 5.3 - orbit(1., .08));
  float ridge = 1. - abs(n1);
  return ridge * ridge * .55 + (1. - abs(n2)) * .15 + (.15 + uWarp * .3) * fbm3(q * .7 + orbit(1., .1));
}

vec3 scene(vec2 p) {
  vec2 q = (p - focus() * .5) * 1.6 / uSize;
  float e = 2. / uRes.y * 1.6 / uSize;
  float h0 = height(q), hx = height(q + vec2(e, 0.)), hy = height(q + vec2(0., e));
  vec3 n = normalize(vec3(-(hx - h0) / e * .7, -(hy - h0) / e * .7, 1.));
  float sun = mix(.3, 2.8, uExtra);
  vec3 L = normalize(vec3(cos(sun), sin(sun), .45));
  float lit = clamp(dot(n, L) * .6 + .45, 0., 1.);
  vec3 c = rampFrom(lit, 0.);
  vec2 fp = gl_FragCoord.xy / uRes.y;
  return c * (1. + .02 * noise(fp * 260. + seedOffset())); // grains of sand
}`,
};
