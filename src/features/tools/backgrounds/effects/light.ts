import type { EffectModule } from "./types";

// Light: glow, film halation, shadows and light falling over the picture. Rewritten from Marko's Backgrounds
// (dd71277) after the origin check in ticket 04: general techniques, no copied code.

export const bloom: EffectModule = {
  id: "bloom",
  name: "Bloom",
  group: "Light",
  stage: "linear",
  a: { label: "Strength", value: 0.45 },
  b: { label: "Radius", value: 0.5 },
  modes: [],
  blur: { threshold: 0.45, radius: [0.3, 0.96] },
  tile: { a: 1, b: 0.85 },
  // The brighter light spills into a soft glow, which lands where there is room for it: on the darker picture
  // round a light, not over the light itself or a light picture. It fills the headroom a colour has left without
  // passing it, so a colour keeps its hue and nothing burns to white that wasn't white.
  glsl: /* glsl */ `
vec3 fx(vec2 uv) {
  vec3 c = source(uv), glow = blurred(uv) * mix(.4, 3.5, uA * uA) * (1. - .5 * paperGround());
  float room = 1. - smoothstep(.1, .8, luma(c));
  float head = clamp(1. - max(c.r, max(c.g, c.b)), 0., 1.), peak = max(glow.r, max(glow.g, glow.b));
  return c + glow * room * head / max(peak + head, 1e-4);
}`,
};

export const halation: EffectModule = {
  id: "halation",
  name: "Halation",
  group: "Light",
  stage: "linear",
  a: { label: "Strength", value: 0.5 },
  b: { label: "Projector", value: 0.4 },
  modes: [],
  blur: { threshold: 0.25, radius: [0.1, 0.25] },
  // On motion-picture film, light that passes through the emulsion bounces off the film's base into its red layer:
  // a tight red-orange fringe round the lights, on the darker picture beside them, never a wash over the lights.
  // Only light with red in it bounces back, so a blue light barely halates. Projector makes the frame weave and
  // flicker in its gate, 48 jumps a loop.
  glsl: /* glsl */ `
vec3 fx(vec2 uv) {
  float beat = loopStep(48.);
  vec2 weave = (hash22(vec2(beat, 7.)) - .5) * .0012 * uB;
  vec3 c = source(uv + weave);
  float s = blurred(uv + weave).r * mix(2., 10., uA * uA) * (1. - .6 * paperGround());
  vec3 glow = s * mix(vec3(1., .16, .03), vec3(1., .45, .14), smoothstep(.2, 1.2, s)); // red, orange where strong
  float room = 1. - smoothstep(0., .3, luma(c));
  float head = clamp(1. - max(c.r, max(c.g, c.b)), 0., 1.), peak = max(glow.r, max(glow.g, glow.b));
  c += glow * room * head / max(peak + head, 1e-4);
  return c * (1. + .035 * uB * (hash12(vec2(beat, 3.)) - .5));
}`,
};

export const shade: EffectModule = {
  id: "shade",
  name: "Shade",
  group: "Light",
  stage: "linear",
  a: { label: "Strength", value: 0.55 },
  b: { label: "Softness", value: 0.4 },
  modes: [{ label: "Light", options: ["Leaves", "Blinds", "Window"] }],
  tile: { a: 0.8 },
  // A slanted patch of window light falls over the picture, through swaying leaves, blinds or a window's bars;
  // the rest of the picture cools into shadow.
  glsl: /* glsl */ `
vec3 fx(vec2 uv) {
  float A = aspect();
  vec2 p = (uv - .5) * vec2(A, 1.);
  float an = -.42;
  vec2 q = mat2(cos(an), -sin(an), sin(an), cos(an)) * (p - focus() * .4);
  float soft = mix(.01, .09, uB);
  float sun = smoothstep(-soft, soft, .24 - abs(q.y + .02)) * smoothstep(-soft * 3., soft * 3., A * .5 - abs(q.x));
  float bars = 1.;
  if (uModes.x > 1.5) { vec2 w = abs(fract(q * vec2(2.2, 2.6)) - .5); bars = smoothstep(.015, .015 + soft, min(.5 - w.x, .5 - w.y)); }
  else if (uModes.x > .5) bars = smoothstep(-soft * 2., soft * 2., sin(q.y * 46. + .4 * sin(uPhase)) + .25);
  float leaf = 1.;
  if (uModes.x < .5) {
    vec2 lp = q * 2.6 + vec2(.08 * sin(uPhase + q.y * 2.), .05 * sin(2. * uPhase + q.x * 3.));
    float f = fbm(lp + orbit(1., .06)) + .08 * sin(uPhase + q.x * 4.); // around 0
    leaf = smoothstep(-.06 - soft * 2., .06 + soft * 2., f);
    leaf = mix(leaf, 1., smoothstep(.1, -.35, q.y) * .6); // fewer leaves low in the patch
  }
  vec3 warm = vec3(1.35, 1.16, .9), cool = vec3(.6, .67, .84);
  return source(uv) * mix(mix(vec3(1.), cool, uA), warm * (1. + .9 * uA), sun * bars * leaf);
}`,
};

export const motes: EffectModule = {
  id: "motes",
  name: "Motes",
  group: "Light",
  stage: "linear",
  a: { label: "Size", value: 0.45 },
  b: { label: "Picture", value: 0.35 },
  modes: [{ label: "Motion", options: ["Dust", "Embers"] }],
  // The picture rebuilt as drifting specks of light, each the colour of the picture where it is: dust circling
  // its place, or embers rising and fading. Picture sets how much of the picture shows between them.
  glsl: /* glsl */ `
vec3 fx(vec2 uv) {
  float A = aspect();
  vec2 p = (uv - .5) * vec2(A, 1.);
  float cell = mix(.03, .08, uA);
  vec2 gp = p / cell, id0 = floor(gp);
  vec3 sum = vec3(0.);
  float cover = 0.;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 id = id0 + vec2(i, j), h = hash22(id + 7.7), pos;
    float fade = 1.;
    if (uModes.x > .5) { // embers: each rises one cell a loop, swaying, and fades in and out so the seam never shows
      float t = fract(uPhase / TAU + h.y);
      pos = id + vec2(.5 + .28 * sin(uPhase * 2. + h.x * TAU), -.5 + 2. * t) + vec2((h.x - .5) * .4, 0.);
      fade = sin(3.14159265 * t);
      fade *= fade;
    } else { // dust: each circles its place on its own closed path
      float k = 1. + floor(h.x * 3.);
      pos = id + .25 + .5 * h + (.18 + .12 * h.y) * vec2(cos(k * uPhase + h.y * TAU), sin((4. - k) * uPhase + h.x * TAU));
    }
    vec3 col = source(pos * cell / vec2(A, 1.) + .5);
    float L = luma(col) / (1. + luma(col)), hz = hash12(id + 1.3);
    float rad = mix(.025, .16, pow(L, .8)) * mix(.5, 1.6, hz * hz), d = length(gp - pos);
    fade *= step(.25, hash12(id + 9.1)); // not every cell has a mote, so the field doesn't read as a grid
    float core = exp(-d * d / (rad * rad)), halo = exp(-d / (rad * 3.)) * .22;
    sum += col * fade * (core * 3. + halo) * (.6 + .8 * hz);
    cover = max(cover, core * fade);
  }
  vec3 s = source(uv);
  // on paper the motes are coloured specks, not light
  if (paperGround() > .5) return mix(s * mix(.8, 1., uB), mix(srgbToLinear(paletteDark()), sum / max(cover, .05), .35), cover * .8);
  return s * mix(.03, .7, uB * uB) + sum;
}`,
};

export const torch: EffectModule = {
  id: "torch",
  name: "Torch",
  group: "Light",
  stage: "display",
  a: { label: "Size", value: 0.45 },
  b: { label: "Wander", value: 0.6 },
  modes: [
    { label: "Outside", options: ["Dither", "Dark", "Duotone", "Frost"] },
    { label: "Light", options: ["Round", "Slot"] },
  ],
  blur: { threshold: 0, radius: [0.5, 0.85], onlyWith: { mode: 0, option: 3 } },
  // The picture shows only where a soft light falls; the light wanders round the centre. Outside it the picture
  // is dithered in the palette's darkest and lightest colours, darkened, turned duotone or frosted.
  glsl: /* glsl */ `
vec3 fx(vec2 uv) {
  float A = aspect();
  vec2 p = (uv - .5) * vec2(A, 1.);
  vec2 c = focus() + (orbit(1., .26) + orbit(2., .08)) * uB * vec2(A * .8, .7);
  float R = mix(.16, .5, uA) * (1. + .04 * sin(2. * uPhase));
  float d = uModes.y > .5 ? abs((p - c).x) * 1.6 : length(p - c);
  float m = smoothstep(R, R * .3, d);
  m = m * m * (3. - 2. * m);
  vec3 s = source(uv), outside;
  float L = brightness(clamp(s, 0., 1.)), cell = max(1., floor(uRes.y / 540. + .5));
  if (uModes.x > 2.5) outside = blurred(uv) * .8 + paletteDark() * .08;
  else if (uModes.x > 1.5) outside = mix(paletteDark(), paletteLight(), smoothstep(.1, .9, L));
  else if (uModes.x > .5) outside = s * .05 + paletteDark() * .12;
  else outside = bayer8(gl_FragCoord.xy / cell) < L * .9 + .05 ? paletteLight() : paletteDark();
  return mix(outside, s * (1. + .12 * m), m);
}`,
};
