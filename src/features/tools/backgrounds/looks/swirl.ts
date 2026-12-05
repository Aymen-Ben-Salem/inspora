import type { Look } from "./types";

// Colour wound round a centre: the angle turns more the closer it gets, so the field streaks along the turn like
// a long exposure. The whole vortex turns once per loop.
export const swirl: Look = {
  id: "swirl",
  name: "Swirl",
  about: "Colour pulled into a slow vortex.",
  extra: { label: "Twist", value: 0.5 },
  palette: ["#05060f", "#1c2a8c", "#5b3fd8", "#c06bff", "#ffd6f5"],
  promptWords: "colour wound into a slow vortex, streaked like a long exposure, the brightest streaks near white, with a dark eye",
  shapeAfter: null,
  glsl: /* glsl */ `
vec3 scene(vec2 p) {
  vec2 q = (p - focus() * .7) / uSize;
  float r = length(q), a = atan(q.y, q.x);
  float angle = a + (.8 + 3.2 * uExtra) / (r * 2.2 + .3) - uPhase;
  vec2 d = vec2(cos(angle), sin(angle));
  float f = fbm3(d * (.8 + .7 * uWarp) + vec2(r * 2.6, -r * 1.8) * (.45 + uWarp) + seedOffset() * .2);
  float t = smoothstep(-.42, .5, f);
  vec3 c = rampFrom(t * t * (3. - 2. * t), 0.) * (.35 + .75 * t) + rampFrom(1., 0.) * pow(t, 6.) * .35; // the brightest streaks catch white-hot
  c *= (smoothstep(.0, .12, r) * .85 + .15) * (smoothstep(1.25, .2, r) * .55 + .45); // a dark eye, darker towards the rim
  return c;
}`,
};
