import type { Look } from "./types";

// Shape after "voice model" by @studiobakers on Inspora. A real strip in 3D: a centre line that waves and a width
// that twists around it. Seen from the front the strip is as wide as the cosine of its twist; its normal sets the
// light, and its two faces carry different colours, as a ribbon's do. One ribbon per pair of colours.
export const ribbons: Look = {
  id: "ribbons",
  name: "Ribbons",
  about: "A ribbon of satin turning in the light.",
  extra: null,
  palette: ["#fbfaf6", "#f59a3c", "#fbd0a4"],
  promptWords:
    "satin ribbons twisting as they wave across a pale ground, each face of a ribbon a different colour, a soft highlight and a faint shadow under them",
  shapeAfter: { post: "voice-model", title: "voice model", creator: { handle: "studiobakers", name: "Bakers Studio" } },
  glsl: /* glsl */ `
vec3 scene(vec2 p) {
  vec2 q = (p - focus() * .5) / uSize;
  vec3 c = ground() * (1. - .18 * (q.y + .5));
  float count = clamp(floor(uCount * .5), 1., 3.);
  float aa = 1.3 / uRes.y / uSize;
  vec3 L = normalize(vec3(-.3, .45, .85));
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    if (fi >= count) break;
    float ph = uPhase + uSeed + fi * 2.1, k = 2.1, A = .1 * (.5 + uWarp);
    float y0 = (fi - (count - 1.) * .5) * .17 + A * sin(q.x * k + ph) + .035 * fbm3(vec2(q.x * .9 + fi * 5., fi) + orbit(1., .25));
    float dy = A * k * cos(q.x * k + ph);
    float twist = .5 + (.9 + 1.4 * uWarp) * sin(q.x * 1.6 - uPhase + fi * 1.3 + uSeed * 2.);
    float ct = cos(twist), st = sin(twist);
    float halfWidth = max(.095 * abs(ct), .0025), d = q.y - y0;
    // a soft shadow on the ground, a little below the strip
    c *= 1. - .07 * exp(-max(abs(d + .035) - halfWidth, 0.) * 40.);
    float inside = smoothstep(halfWidth + aa, halfWidth - aa, abs(d));
    if (inside <= 0.) continue;
    float v = clamp(d / halfWidth, -1., 1.);
    float facing = ct < 0. ? -1. : 1.;
    vec3 n = normalize(vec3(dy * st, -st, ct) * facing + vec3(0., v * .3, 0.)); // gently cupped across its width
    float diffuse = max(dot(n, L), 0.), spec = pow(max(dot(reflect(-L, n), vec3(0., 0., 1.)), 0.), 28.);
    float s = .5 + .5 * sin(q.x * .7 + fi * 2. + uSeed);
    vec3 front = rampFrom(clamp((fi + .15 + .4 * s) / count, 0., 1.), 1.);
    vec3 back = rampFrom(clamp((fi + .75 + .25 * s) / count, 0., 1.), 1.);
    vec3 base = ct < 0. ? back : front;
    vec3 ribbon = base * (.6 + .5 * diffuse) * (.9 + .1 * (1. - v * v)) + spec * .55 * mix(base, vec3(1.), .7);
    c = mix(c, ribbon, inside);
  }
  return c;
}`,
};
