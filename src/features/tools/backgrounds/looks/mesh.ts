import type { Look } from "./types";

// A mesh gradient: one soft field per colour, blended in OKLab by Gaussian weights. The weights are taken
// relative to the strongest field, so far from every field the blend stays the nearest colour instead of
// fading towards black.
export const mesh: Look = {
  id: "mesh",
  name: "Mesh",
  about: "Soft colour fields that drift into each other.",
  extra: null,
  palette: ["#f4eee6", "#e9bfa8", "#aebfe6", "#efdcae", "#cdbfe6"],
  promptWords: "soft fields of colour drifting and blending into each other, no lines or hard edges",
  shapeAfter: null,
  glsl: /* glsl */ `
vec3 scene(vec2 p) {
  vec2 q = (p - focus() * .7) / uSize;
  q += uWarp * .32 * vec2(fbm(q * 1.3 + orbit(1., .35) + seedOffset()), fbm(q * 1.3 - orbit(1., .35) + seedOffset() + 5.2));
  vec3 sum = vec3(0);
  float weights = 0., a = aspect(), e[6], strongest = -1e9;
  for (int i = 0; i < 6; i++) {
    e[i] = -1e9;
    if (float(i) >= uCount) break;
    float fi = float(i);
    vec2 h = hash22(vec2(fi * 3.17 + uSeed, fi * 1.91 + uSeed * .37));
    float angle = TAU * (fi / uCount) + h.x * 1.6 + uSeed;
    vec2 c = vec2(cos(angle) * .42 * min(a, 1.8), sin(angle) * .32) * (.55 + .7 * h.y);
    c += orbit(1., .07 + .05 * h.x) * vec2(1., -1.) * (mod(fi, 2.) * 2. - 1.) + orbit(2., .02);
    float d = length(q - c);
    e[i] = -d * d / (.17 + .06 * h.y);
    strongest = max(strongest, e[i]);
  }
  for (int i = 0; i < 6; i++) {
    if (float(i) >= uCount) break;
    float w = exp(e[i] - strongest);
    sum += w * uCols[i];
    weights += w;
  }
  return oklabToLinear(sum / weights);
}`,
};
