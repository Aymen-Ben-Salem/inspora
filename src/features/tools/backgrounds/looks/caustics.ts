import type { Look } from "./types";

// The web of light rippling water throws on the floor of a pool: ridged noise over a slow domain warp.
export const caustics: Look = {
  id: "caustics",
  name: "Caustics",
  about: "Sunlight through rippling water, on the floor of a pool.",
  extra: { label: "Sharpness", value: 0.5 },
  palette: ["#0b3a4a", "#13687a", "#47b7bd", "#c9f4ee", "#ffffff"],
  promptWords: "the web of thin bright lines that sunlight through rippling water throws on the floor of a pool, over a slowly shifting deeper colour",
  shapeAfter: null,
  glsl: /* glsl */ `
vec3 scene(vec2 p) {
  vec2 q = (p - focus()) / uSize * (2.6 + 2.2 * uWarp) + seedOffset();
  vec2 w = vec2(fbm3(q * .6 + orbit(1., .45)), fbm3(q * .6 + 5.2 - orbit(1., .45)));
  float n1 = 1. - abs(noise(q + w * 1.5 + orbit(1., .3)));
  float n2 = 1. - abs(noise(q * 1.6 - w * 1.1 + 3.3 - orbit(2., .2)));
  float sharp = mix(8., 22., uExtra), light = min(pow(n1, sharp) + .6 * pow(n2, sharp * 1.2), 1.4);
  float deep = .5 + .5 * fbm3(q * .22 + orbit(1., .2));
  vec3 c = mix(ground(), rampFrom(.3, 1.), deep * .55);
  return c + rampFrom(.7 + .3 * clamp(light, 0., 1.), 1.) * light * .85;
}`,
};
