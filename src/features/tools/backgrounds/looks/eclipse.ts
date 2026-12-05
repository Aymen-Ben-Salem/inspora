import type { Look } from "./types";

// A dark disc with light coming round it from behind: a crisp rim and an atmosphere glowing out from it, strongest
// on the side the light comes from. Crescent narrows the lit arc from the whole rim to a sliver. The palette runs
// along the lit arc; red sits a hair outside the rim and blue a hair inside, as in a lens.
export const eclipse: Look = {
  id: "eclipse",
  name: "Eclipse",
  about: "Light coming round the edge of a dark disc.",
  extra: { label: "Crescent", value: 0.45 },
  palette: ["#030308", "#1b2a8a", "#6a4cff", "#ff7a59", "#ffd7a8"],
  promptWords:
    "a dark disc with light coming round its edge from behind: a crisp rim with a slight red and blue fringe and a glowing atmosphere, strongest on one side, from a full ring to a thin crescent",
  shapeAfter: null,
  glsl: /* glsl */ `
vec3 scene(vec2 p) {
  vec2 q = (p - focus()) / uSize;
  float R = .3, r = length(q), a = atan(q.y, q.x), e = r - R, px = 1.2 / uRes.y / uSize;
  float toward = 1.5708 + .3 * sin(uPhase) + uSeed, ca = cos(a - toward);
  float lit = exp(-(1. - ca) * (.05 + 3.5 * uExtra * uExtra)); // smooth all round, no seam opposite the light
  vec3 tint = rampFrom(clamp(.5 + .5 * sin(a - toward) + .1 * sin(uPhase + a), 0., 1.), 1.);
  // The atmosphere's stir: noise read round a circle (radius 2.5 at the rim, growing outward), so it has no seam
  // where the angle jumps from pi to -pi. Marko's read the angle straight (a * 2.5), which drew a hard line at
  // 9 o'clock whenever Warp was up; at the rim this has the same scale.
  float stir = 1. + uWarp * .9 * fbm3((2.5 + e * 8.) * vec2(cos(a), sin(a)) + orbit(1., .35) + seedOffset());
  float w = .0032 + px, split = .0045;
  float gR = exp(-pow((e - split) / w, 2.)), gG = exp(-pow(e / w, 2.)), gB = exp(-pow((e + split) / w, 2.));
  float atmosphere = e > 0. ? exp(-e / (.045 + .05 * lit)) : exp(e / (.012 + .05 * lit * uExtra)) * .8;
  vec3 base = ground();
  if (luma(base) > .45) { // a light ground: the rim is laid down as colour, the disc a faint shadow
    float k = clamp((1.3 * gG + 1.1 * atmosphere * stir) * lit, 0., 1.);
    return mix(base * (1. - .06 * smoothstep(R + px, R - px, r)), tint, k * .9);
  }
  vec3 c = base * mix(1., .45, smoothstep(R + px, R - px, r)); // the disc is darker than the sky
  c += rampFrom(.3, 1.) * .07 * exp(-max(e, 0.) / .4) * (.3 + .7 * lit); // haze far out
  c += tint * atmosphere * stir * lit * 1.1;
  c += (tint * gG + vec3(1., .3, .35) * gR * .7 + vec3(.3, .45, 1.) * gB * .7) * lit * 1.8;
  return c;
}`,
};
