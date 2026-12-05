import type { Look } from "./types";

// A thin ring lit from one side, the light travelling round it, its edges split into red and blue as glass does
// (Fringe sets how far apart). Warp lets the ring breathe out of round. Below warp 0.2 the line of light hardens
// into a band of polished metal round a dark button: the band reflects the palette round its circumference with a
// few dark streaks, and as warp rises the reflection gathers into two highlights. Each colour channel sees the
// reflection a little turned, so sharp changes split into a prism.
export const ring: Look = {
  id: "ring",
  name: "Ring",
  about: "A ring of light with a prism at its edge.",
  extra: { label: "Fringe", value: 0.5 },
  palette: ["#05040c", "#3b2bd9", "#8a5cff", "#ff6a8a", "#8fd8ff"],
  promptWords:
    "a thin ring of light on the first colour, lit from one side as the light travels round it, its edges split into red and blue like glass, with a soft bloom; at low warp a polished metal band round a dark button",
  shapeAfter: null,
  glsl: /* glsl */ `
float notch(float d, float w) { d = abs(mod(d + 3.14159265, TAU) - 3.14159265); return smoothstep(w, w * .3, d); }

// two highlights that gather as warp rises from 0
float highlights(float angle, float s, float g) {
  return mix(1., .02 + 1.8 * pow(.5 + .5 * cos(2. * (angle - 2.2) + .4 * s), 6.), smoothstep(0., .5, g));
}

// what the metal reflects at this angle; s runs across the band, -1 inside to 1 outside
vec3 reflection(float angle, float s, float g) {
  vec3 c = rampFrom(.5 + .5 * sin(angle + .8 * s), 1.);
  float dark = 0.;
  for (int k = 0; k < 5; k++) {
    float fk = float(k), h1 = hash12(vec2(fk, uSeed) + 3.7), h2 = hash12(vec2(uSeed, fk) + 9.1);
    dark = max(dark, notch(angle - (fk + .7 * h1) * TAU / 5. - s * (.12 - .24 * h2), .05 + .1 * h2));
  }
  return c * (1. - .95 * dark) * highlights(angle, s, g);
}

float radiusAt(float a) {
  return .27 + uWarp * (.006 * sin(a * 2. + uPhase + uSeed) + .012 * fbm3(vec2(cos(a), sin(a)) * 1.1 + orbit(1., .3) + seedOffset()));
}

vec3 lineOfLight(vec2 p) {
  vec2 q = (p - focus()) / uSize;
  float r = length(q), a = atan(q.y, q.x);
  float R = radiusAt(a);
  float px = 1.2 / uRes.y / uSize, w = .004 * (1. + .8 * uWarp) + px, split = .003 + .02 * uExtra;
  vec3 tint = rampFrom(.5 + .5 * sin(a + uPhase + uSeed), 1.);
  float lit = .3 + .7 * pow(.5 + .5 * cos(a - uPhase - uSeed - 2.2), 2.);
  // three rims a little apart: red outside, blue inside, the palette colour between
  float dR = abs(r - R - split), dG = abs(r - R), dB = abs(r - R + split);
  float gR = exp(-dR * dR / (w * w)), gG = exp(-dG * dG / (w * w)), gB = exp(-dB * dB / (w * w));
  vec3 rim = tint * gG + vec3(1., .25, .45) * gR * .8 + vec3(.25, .45, 1.) * gB * .8;
  float halo = exp(-dG / .05);
  vec3 base = ground();
  if (luma(base) > .45) { // a light ground: the ring is laid down as colour, not added as light
    float k = clamp((gG + .6 * max(gR, gB)) * (.55 + .45 * lit) + .12 * halo, 0., 1.);
    return mix(base, mix(tint, rim / max(max(rim.r, max(rim.g, rim.b)), 1e-3) * .9, .4), k) * (1. - .04 * smoothstep(R, 0., r));
  }
  vec3 c = base + rampFrom(.5, 1.) * .05 * smoothstep(R * 1.05, 0., r);
  c += rim * lit * 1.5 + tint * halo * .16 * (.4 + .6 * lit);
  return c;
}

vec3 scene(vec2 p) {
  vec3 c = lineOfLight(p);
  // below warp 0.2: g runs 0..1, the band thickens and starts to glow, and over its last quarter it melts back
  // into the line of light
  float g = uWarp / .2, solid = 1. - smoothstep(.75, 1., g);
  if (solid > 0.) {
    vec2 q = (p - focus()) / uSize;
    float r = length(q), a = atan(q.y, q.x);
    float R = radiusAt(a);
    float px = 1.2 / uRes.y / uSize, halfWidth = .0105 * (1. + .6 * g), e = r - R, s = clamp(e / halfWidth, -1., 1.);
    float angle = a - uPhase - uSeed, turn = .01 + .15 * uExtra + .3 * uExtra * uExtra * uExtra;
    vec3 seen = vec3(reflection(angle + turn, s, g).r, reflection(angle, s, g).g, reflection(angle - turn, s, g).b);
    vec3 metal = seen * (.35 + .8 * smoothstep(0., .6, sqrt(max(1. - s * s, 0.))));
    vec3 base = ground(), m = base;
    if (luma(base) <= .45) { // the button: dark glass lit from above, a soft dark bevel just inside the band; it glows as warp rises
      float top = clamp(.5 + .5 * q.y / R, 0., 1.);
      m = base + vec3(.03) * top * top * smoothstep(0., .03, R - halfWidth - r) * step(r, R)
        + rampFrom(.5 + .5 * sin(angle), 1.) * vec3(highlights(angle + turn, s, g), highlights(angle, s, g), highlights(angle - turn, s, g))
          * g * .25 * exp(-max(abs(e) - halfWidth, 0.) / .03);
    }
    c = mix(c, mix(m, metal, smoothstep(halfWidth + px, halfWidth - px, abs(e))), solid);
  }
  return c;
}`,
};
