import type { Look } from "./types";

// Grainy gradient: soft colour masses, and one curved fold where a sheet of the same field lies shifted over
// another, its edge catching the light. Made to carry heavy grain.
export const haze: Look = {
  id: "haze",
  name: "Haze",
  about: "Soft colour with one fold of light. Best with heavy grain.",
  extra: { label: "Fold", value: 0.5 },
  palette: ["#f4efe9", "#e79cc8", "#a6d86a", "#b9c8ee", "#f3c58e"],
  promptWords:
    "two or three soft blurred masses of colour, one layer lying over another along a single curved fold that catches the light with a soft shade under it; made for heavy film grain",
  shapeAfter: null,
  glsl: /* glsl */ `
vec3 field(vec2 q) {
  vec3 sum = vec3(0);
  float weights = 0., a = aspect();
  for (int i = 0; i < 6; i++) {
    if (float(i) >= uCount) break;
    float fi = float(i);
    vec2 h = hash22(vec2(fi * 2.71 + uSeed, fi * 1.37 + uSeed * .53));
    float angle = TAU * (fi / uCount) + h.x * 2. + uSeed * .7;
    vec2 centre = vec2(cos(angle) * .6 * min(a, 1.8), sin(angle) * .46) * (.4 + .8 * h.y);
    centre += orbit(1., .06 + .04 * h.x) * vec2(1., -1.) * (mod(fi, 2.) * 2. - 1.);
    float d = length(q - centre);
    float w = exp(-d * d / (.07 + .07 * h.y)) + (fi < .5 ? .06 : 0.); // the first colour is the ground the others sit on
    sum += w * uCols[i];
    weights += w;
  }
  return sum / max(weights, 1e-4);
}

vec3 scene(vec2 p) {
  vec2 q = (p - focus() * .6) / uSize;
  q += uWarp * .26 * vec2(fbm3(q * 1.1 + orbit(1., .3) + seedOffset()), fbm3(q * 1.1 - orbit(1., .3) + seedOffset() + 4.1));
  // The fold: a curve across the frame. Past it the colour field is shifted, as where one sheet lies over
  // another; its near edge catches the light and the sheet below falls into a soft shade.
  float r = uSeed * .9 + .5;
  vec2 k = mat2(cos(r), -sin(r), sin(r), cos(r)) * q;
  float y = .16 * sin(k.x * 1.5 + uSeed + .35 * sin(uPhase)) + .06 * sin(k.x * 3.1 - uPhase) + .05 * noise(vec2(k.x * 1.4, 2.) + orbit(1., .2));
  float d = k.y - y, width = mix(.12, .03, uExtra);
  float side = smoothstep(-width, width, d);
  vec2 shift = mat2(cos(r), sin(r), -sin(r), cos(r)) * vec2(.12, .34);
  vec3 lab = mix(field(q - shift * .5), field(q + shift * .5), side);
  float along = smoothstep(-1.5, -.3, k.x) * smoothstep(1.7, .4, k.x);
  float rim = exp(-pow((d - width * .25) / (width * .55), 2.)) * along;
  float shade = (1. - side) * exp(d / .28) * along;
  vec3 col = oklabToLinear(lab);
  col *= 1. - shade * .2 * (.5 + uExtra);
  col = mix(col, oklabToLinear(lab + vec3(.12, 0., 0.)) * 1.05, rim * (.25 + .6 * uExtra));
  return col;
}`,
};
