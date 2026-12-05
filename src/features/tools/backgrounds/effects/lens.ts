import type { EffectModule } from "./types";

// Lens: what a camera's optics do to the picture. Rewritten from Marko's Backgrounds (dd71277) after the origin
// check in ticket 04: general techniques (a log-polar Droste zoom, chromatic dispersion, a directional smear,
// a vignette), no copied code.

export const droste: EffectModule = {
  id: "droste",
  name: "Droste",
  group: "Lens",
  stage: "linear",
  a: { label: "Depth", value: 0.45 },
  b: { label: "Twist", value: 0 },
  modes: [{ label: "Copy", options: ["Seamless", "Framed"] }],
  blur: { threshold: 0, radius: [0.25, 0.5] },
  // The picture holds a smaller copy of itself, and that one another, without end: an endless zoom into the
  // centre that goes exactly one copy deeper each loop, so it never seams. Twist turns it into a spiral.
  glsl: /* glsl */ `
vec3 fx(vec2 uv) {
  float A = aspect();
  vec2 p = (uv - .5) * vec2(A, 1.), F = focus() * .6, d = p - F;
  float r = max(length(d), 1e-5), a = atan(d.y, d.x);
  float S = mix(1.8, 4.5, uA), lS = log(S), R0 = .48;
  float turns = floor(uB * 3. + .5); // whole turns of twist per copy: 0 is a straight zoom
  float lr = log(r) - uPhase / TAU * lS + turns * a / TAU * lS;
  float k = mod(lr - log(R0), lS) - lS; // within one copy: radius R0 / S .. R0
  vec2 dir = vec2(cos(a), sin(a));
  vec3 c1 = source((F + R0 * exp(k) * dir) / vec2(A, 1.) + .5);
  if (uModes.x > .5) { // framed: a thin light frame round each copy, a picture in a picture
    float frame = abs(k + lS) / max(fwidth(k), 1e-5);
    return mix(c1, srgbToLinear(paletteLight()) * 1.1, smoothstep(1.6, .4, frame) * .9);
  }
  // the outer part of each copy fades into the copy round it
  vec3 c = mix(c1, source((F + R0 * exp(k - lS) * dir) / vec2(A, 1.) + .5), smoothstep(-lS * .3, 0., k));
  return mix(c, blurred(F / vec2(A, 1.) + .5), smoothstep(.012, 0., r)); // the vanishing point goes soft, not aliased
}`,
};

export const prism: EffectModule = {
  id: "prism",
  name: "Prism",
  group: "Lens",
  stage: "linear",
  a: { label: "Amount", value: 0.4 },
  b: null,
  modes: [],
  tile: { a: 1 },
  // Colours spread apart towards the edges, as a simple lens disperses light: the picture is read nine times
  // along the way from the middle, each read weighted from red through green to blue.
  glsl: /* glsl */ `
vec3 fx(vec2 uv) {
  vec2 d = (uv - .5) * length(uv - .5) * 2. * mix(.01, .09, uA);
  vec3 c = vec3(0.), w = vec3(0.);
  for (int i = 0; i < 9; i++) {
    float t = float(i) / 8.;
    vec3 wt = clamp(vec3(1. - abs(t) * 2.4, 1. - abs(t - .5) * 2.4, 1. - abs(t - 1.) * 2.4), 0., 1.);
    c += source(uv - d * (t - .5) * 2.) * wt;
    w += wt;
  }
  return c / w;
}`,
};

export const smear: EffectModule = {
  id: "smear",
  name: "Smear",
  group: "Lens",
  stage: "linear",
  a: { label: "Length", value: 0.45 },
  b: { label: "Angle", value: 0.5 },
  modes: [{ label: "Path", options: ["Straight", "Flow", "Radial"] }],
  tile: { a: 0.8 },
  // The picture dragged in one direction, like a long exposure or a hand through wet paint: along Angle, along a
  // slow swirling field (streaks bend like brush strokes), or out from the centre. It runs early in the stack, so
  // glass and lenses sit on top of it.
  glsl: /* glsl */ `
vec2 smearDirection(vec2 uv) {
  vec2 frame = vec2(aspect(), 1.), p = (uv - .5) * frame;
  if (uModes.x > 1.5) return normalize(p - focus() + 1e-4) / frame;
  float angle = (uB - .5) * 3.14159265;
  if (uModes.x > .5) angle += noise(p * 1.8 + 3.7) * 2.2;
  return vec2(cos(angle), sin(angle)) / frame;
}

vec3 fx(vec2 uv) {
  float len = uA * uA * .4 + .002; // up to 40% of the frame at full Length
  // 32 steps each way, each pixel starting at its own fraction of a step, so long smears dissolve instead of banding
  const int N = 32;
  float st = len / float(N), j = hash12(gl_FragCoord.xy);
  vec2 forward = uv + smearDirection(uv) * st * j, back = uv - smearDirection(uv) * st * (1. - j);
  vec3 s = source(uv);
  float w = 1.;
  for (int i = 0; i < N; i++) {
    float k = 1. - float(i) / float(N);
    s += (source(forward) + source(back)) * k;
    w += 2. * k;
    forward += smearDirection(forward) * st;
    back -= smearDirection(back) * st;
  }
  return s / w;
}`,
};

export const vignette: EffectModule = {
  id: "vignette",
  name: "Vignette",
  group: "Lens",
  stage: "linear",
  a: { label: "Amount", value: 0.5 },
  b: null,
  modes: [],
  tile: { a: 1 },
  // The corners fall into shadow, as through a lens. Last of the linear effects, so it darkens everything above.
  glsl: /* glsl */ `
vec3 fx(vec2 uv) { return source(uv) * (1. - uA * .85 * smoothstep(.3, 1.05, length((uv - .5) * 2.) / 1.4142)); }`,
};
