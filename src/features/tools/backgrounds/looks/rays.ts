import type { Look } from "./types";

// Shafts of light fanning out from the centre, as through haze: noise over the direction, so each shaft is a
// streak, longest and brightest near the source. Each colour channel sees the shafts a hair turned, which fringes
// their edges. Core 0 is a bright sun at the source; towards 1 it opens into a dark void. Warp sets how many shafts.
export const rays: Look = {
  id: "rays",
  name: "Rays",
  about: "Shafts of light fanning out from one point.",
  extra: { label: "Core", value: 0.25 },
  palette: ["#04050a", "#0f2a6b", "#2f6bff", "#8fd3ff", "#f2fbff"],
  promptWords:
    "shafts of light fanning out from one point through haze, longest and brightest near the source, with slight colour fringes; a bright core or a dark centre the light streams out of",
  shapeAfter: null,
  glsl: /* glsl */ `
float shafts(vec2 dir, float F) {
  float n = noise(dir * F + orbit(1., .3) + seedOffset()) + .5 * noise(dir * F * 2.7 - orbit(1., .2) + seedOffset() + 4.);
  return pow(smoothstep(-.35, .75, n), 1.6);
}

vec3 scene(vec2 p) {
  vec2 d = (p - focus()) / uSize;
  float r = length(d) + 1e-4, sway = .12 * sin(uPhase), cs = cos(sway), sn = sin(sway);
  vec2 dir = mat2(cs, -sn, sn, cs) * (d / r);
  float F = 3. + 9. * uWarp, turn = .012;
  vec2 dR = vec2(dir.x - turn * dir.y, dir.y + turn * dir.x), dB = vec2(dir.x + turn * dir.y, dir.y - turn * dir.x);
  vec3 shaft = vec3(shafts(dR, F), shafts(dir, F), shafts(dB, F));
  float voidR = .13 * uExtra, beyond = max(r - voidR, 0.);
  float fall = exp(-beyond / .38) * smoothstep(voidR * .8, voidR * 1.2 + .001, r);
  vec3 tint = rampFrom(clamp(1. - beyond * 1.5, 0., 1.), 1.);
  vec3 base = ground();
  float core = exp(-r * r / (.0015 + .006 * (1. - uExtra))) * (1. - smoothstep(.2, .6, uExtra));
  if (luma(base) > .45) { // a light ground: the shafts are colour laid on paper
    float k = clamp(dot(shaft, vec3(1. / 3.)) * fall * 1.6 + .35 * exp(-beyond / .3) + core, 0., 1.);
    return mix(base, tint, k * .85);
  }
  vec3 c = base + tint * fall * (shaft * 1.5 + .2) + tint * .12 * exp(-r / .7);
  return c + rampFrom(1., 1.) * core * 1.6;
}`,
};
