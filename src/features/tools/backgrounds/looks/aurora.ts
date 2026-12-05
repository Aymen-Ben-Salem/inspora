import type { Look } from "./types";

// Aurora: three curtains of light, each a noisy edge with rays hanging above it, over a dark sky with a few stars.
export const aurora: Look = {
  id: "aurora",
  name: "Aurora",
  about: "Curtains of light over the first colour.",
  extra: null,
  palette: ["#05060d", "#16324f", "#2ec4b6", "#cbf3f0"],
  promptWords: "curtains of aurora light with fine vertical rays hanging over a dark sky, a few faint twinkling stars",
  shapeAfter: null,
  glsl: /* glsl */ `
vec3 scene(vec2 p) {
  vec2 q = (p - focus()) / uSize;
  vec3 c = ground() * (1.12 - .45 * (q.y + .5));
  // stars, only on a dark sky
  vec2 cell = floor(gl_FragCoord.xy / max(1., floor(uRes.y / 700.)));
  float star = step(.9982, hash12(cell + 7.)) * smoothstep(-.05, .45, q.y);
  c += star * .5 * (.55 + .45 * sin(uPhase * 3. + hash12(cell) * TAU)) * (luma(ground()) < .2 ? 1. : 0.);
  for (int k = 0; k < 3; k++) {
    float fk = float(k);
    float x = q.x * (.9 + .3 * fk) + fk * 2.3 + uSeed;
    float n1 = fbm3(vec2(x * 1.1, fk * 3.1) + orbit(1., .35));
    float edge = -.22 + .1 * fk + .3 * n1 * (.45 + uWarp) + .06 * sin(x * 2.6 + uPhase + fk * 1.3);
    float dy = q.y - edge;
    float up = exp(-max(dy, 0.) * (2.1 + 1.3 * fk));
    float low = smoothstep(-.035, .03, dy);
    float rays = .2 + .8 * smoothstep(-.45, .9, noise(vec2(x * 14. + 4. * n1, fk * 5. + .35 * sin(uPhase))) + .5 * noise(vec2(x * 37. + n1, fk + 2.)));
    vec3 light = rampFrom(clamp(1. - dy * 1.5 - fk * .15, 0., 1.), 1.);
    c += light * up * low * rays * (1.4 - fk * .35);
    c += light * exp(-abs(dy) * 45.) * .45 * low * (1. - fk * .3);
  }
  return c;
}`,
};
