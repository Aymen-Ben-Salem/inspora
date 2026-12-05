import type { Look } from "./types";

// One broad fold of satin: a smooth wave height field lit from the side, with a sheen that sharpens with Sheen.
export const satin: Look = {
  id: "satin",
  name: "Satin",
  about: "One broad fold of satin turning in the light.",
  extra: { label: "Sheen", value: 0.5 },
  palette: ["#1c2b20", "#3d5741", "#7f8f72", "#c9c8b0", "#efede3"],
  promptWords: "one broad fold of satin turning in a side light: dark in the troughs, a bright sheen along the ridge",
  shapeAfter: null,
  glsl: /* glsl */ `
float height(vec2 q) {
  float a = q.x * 1.25 + 1.15 * sin(q.y * 1.5 + uSeed + .45 * sin(uPhase)) + .25 * sin(uPhase + q.y * .7 + uSeed);
  return .5 * sin(a) + uWarp * .35 * noise(q * .55 + orbit(1., .25) + seedOffset());
}

vec3 scene(vec2 p) {
  vec2 q = (p - focus() * .5) * 1.7 / uSize;
  float e = 2. / uRes.y * 1.7 / uSize;
  float h0 = height(q), hx = height(q + vec2(e, 0.)), hy = height(q + vec2(0., e));
  vec3 n = normalize(vec3(-(hx - h0) / e * 1.8, -(hy - h0) / e * 1.8, 1.));
  vec3 L = normalize(vec3(-.75, .4, .32));
  float diffuse = mix(max(dot(n, L), 0.), dot(n, L) * .5 + .5, .3);
  float spec = pow(max(dot(n, normalize(L + vec3(0., 0., 1.))), 0.), mix(6., 30., uExtra));
  vec3 c = ramp(smoothstep(.12, 1., diffuse));
  c += ramp(1.) * spec * mix(.1, .6, uExtra);
  return c;
}`,
};
