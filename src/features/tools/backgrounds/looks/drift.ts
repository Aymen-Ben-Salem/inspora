import type { Look } from "./types";

// The palette laid across the frame in soft bands that bend and run into each other, like colour dragged through
// wet paint. The bands are warped more along their length than across, so they read as streaks, not blobs.
export const drift: Look = {
  id: "drift",
  name: "Drift",
  about: "Bands of strong colour bending into each other.",
  extra: { label: "Stretch", value: 0.5 },
  palette: ["#0b0420", "#5b1bd6", "#ff3d8b", "#ffb03a", "#fff1d6"],
  promptWords:
    "broad soft bands of strong saturated colour bending and running into each other, like colour dragged through wet paint, smooth clean edges and no hard lines",
  shapeAfter: null,
  glsl: /* glsl */ `
vec3 scene(vec2 p) {
  vec2 q = (p - focus() * .5) / uSize;
  float r = uSeed * .7 + .55;
  vec2 k = mat2(cos(r), -sin(r), sin(r), cos(r)) * q; // k.x runs across the bands, k.y along them
  vec2 s = vec2(.55, mix(1.6, .45, uExtra)); // Stretch: long smooth streaks or short wavy ones
  // two smooth octaves only: the bands bend in long curves and their edges stay soft and clean
  float w = noise(k * s * 1.1 + orbit(1., .25) + seedOffset()) + .35 * noise(k * s * 2.3 - orbit(2., .1) + seedOffset() + 7.3);
  float t = k.x * .75 + .5 + (.2 + .6 * uWarp) * w;
  return ramp(clamp(t, 0., 1.));
}`,
};
