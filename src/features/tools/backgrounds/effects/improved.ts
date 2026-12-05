import { EFFECTS } from "./index";
import { bloom, halation } from "./light";
import { mercury } from "./material";
import { halftone } from "./print";
import type { EffectId, EffectModule } from "./types";

// Improved versions of four effects, for the team to compare with the current ones on the improved effects sheet
// (Preview only, ticket 11). Each keeps its effect's id, name, settings and modes, so a link or a stack opens the
// same on both sheets; only how it draws changes. The current effects stay as they are until the team picks.

export const improvedBloom: EffectModule = {
  ...bloom,
  blur: { threshold: 0.45, radius: [0.3, 0.96] },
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

export const improvedHalation: EffectModule = {
  ...halation,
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

export const improvedMercury: EffectModule = {
  ...mercury,
  // The picture's forms melted into polished liquid metal: its light becomes the metal's height, which reflects a
  // studio in your own darkest and lightest colours (or silver, or gold): a sky over a sharp horizon, a dark
  // floor, strip lights that circle once a loop and a small key light. Where the picture is light the metal shows
  // the sky, where it is dark the floor, so its light and dark survive the melt. Broad slow swells keep even a flat
  // look liquid; at a glancing angle the metal reflects more, so its edges brighten.
  glsl: /* glsl */ `
// the metal's height: the picture's light, with broad slow swells so even a flat look is liquid
float surface(vec2 uv) { float l = luma(blurred(uv)); return l / (1. + l) + .08 * fbm3(uv * vec2(aspect(), 1.) * 1.4 + orbit(1., .3)); }

// The studio, by the reflected ray (y up, z towards the viewer). w: about a pixel's change in the ray, so the
// horizon and the strips' edges stay smooth however steep the metal. horizon: how far below eye level the horizon
// sits (above it when negative), so flat metal shows sky or floor.
vec3 studio(vec3 r, vec3 lo, vec3 hi, float lights, float w, float horizon) {
  float up = r.y + horizon;
  vec3 sky = hi * mix(1.15, .45, smoothstep(0., .9, up)); // brightest along the horizon
  vec3 ground = lo * mix(.35, 1.6, smoothstep(-.7, 0., up)); // the floor lifts towards it
  float above = smoothstep(-w, w, up), edge = max(.02, w), cs = cos(uPhase), sn = sin(uPhase);
  vec2 d = mat2(cs, -sn, sn, cs) * r.xy; // the strip lights circle the view once a loop
  float strips = smoothstep(.08 + edge, .08, abs(d.y - .26)) + .7 * smoothstep(.08 + edge, .08, abs(d.x + .32)) + .5 * smoothstep(.064 + edge, .064, abs(d.y + .44));
  vec2 k = r.xy - vec2(-.38, .46); // the key light, high on the left
  return mix(ground, sky, above) + hi * lights * (2.6 * strips * above + 5. * exp(-dot(k, k) * 60.));
}

vec3 fx(vec2 uv) {
  vec2 e = vec2(.006, 0.);
  float h = surface(uv);
  vec2 slope = vec2(surface(uv + e.xy) - surface(uv - e.xy), surface(uv + e.yx) - surface(uv - e.yx)) / (2. * e.x);
  vec3 n = normalize(vec3(-slope * mix(.25, 1.1, uA), 1.));
  vec3 r = reflect(vec3(0., 0., -1.), n);
  float paper = paperGround(), lights = mix(1., .45, paper);
  vec3 lo = srgbToLinear(paletteDark()) * mix(1., .12, paper), hi = srgbToLinear(paletteLight()), metal = vec3(1.);
  if (uModes.x > .5) { lo = vec3(.03); hi = vec3(.9); lights = 1.; metal = uModes.x > 1.5 ? vec3(1., .74, .34) : vec3(.96); }
  // the horizon below eye level where the picture is light, so flat metal there shows sky, and above it where the
  // picture is dark, so it shows the floor; on a paper ground, all sky
  float horizon = mix(mix(-.12, .3, smoothstep(.1, .45, h)), .3, paper);
  float w = clamp(fwidth(r.y + horizon), 1e-3, .2);
  float curve = clamp(length(slope) * .05, 0., 1.);
  vec3 c = vec3(studio(r + vec3(.03, 0., 0.) * curve, lo, hi, lights, w, horizon).r, studio(r, lo, hi, lights, w, horizon).g, studio(r - vec3(.03, 0., 0.) * curve, lo, hi, lights, w, horizon).b);
  float glance = pow(1. - n.z, 1.2);
  c *= mix(metal * .85, vec3(1.25), glance); // the metal's own colour face on, brighter and whiter at a glancing angle
  c *= .75 + .35 * h;
  return mix(c, source(uv), uB * .8);
}`,
};

export const improvedHalftone: EffectModule = {
  ...halftone,
  // Printed in dots on turned screens: four process inks at their classic angles, one ink on the palette's paper,
  // or coloured dots on a dark ground. The dots grow round, join in a checkerboard at half and close to white
  // holes, then print solid; each covers exactly its ink's share of its cell, so tones keep their value.
  glsl: /* glsl */ `
// When each point of a cell inks, 0 at the dot's middle to 1 at the cell's corners: a cosine dot, ranked by the
// share of the cell that inks before it (fitted to within 3e-6), so inking where rank < v covers v of the cell.
float inkRank(vec2 d) {
  float p = cos(TAU * d.x) + cos(TAU * d.y), t = min(abs(p) * .5, 1.), l = log(max(t, 1e-6));
  float share = t * (.9707 - .40459 * l + t * (.03735 + .01998 * l - .00805 * t));
  return .5 - .5 * sign(p) * share;
}

// The radius, in pixels, that a round shape of area a (in square pixels) needs with a one-pixel soft edge: the edge
// inks pi/12 square pixels of its own beyond a radius of half a pixel, less below it.
float edgeRadius(float a) { return a >= 1.0471976 ? sqrt(a / 3.14159265 - 1. / 12.) : pow(3. * a / 3.14159265, 1. / 3.) - .5; }

// how much of this pixel one screen inks; the colour at its cell's centre comes back in col
float dotScreen(vec2 fc, float ang, float cell, int ink, out vec3 col) {
  float cs = cos(ang), sn = sin(ang);
  mat2 R = mat2(cs, -sn, sn, cs);
  vec2 q = R * fc, ctr = (floor(q / cell) + .5) * cell;
  col = clamp(source((transpose(R) * ctr) / uRes), 0., 1.);
  float k = 1. - max(col.r, max(col.g, col.b));
  vec3 cmy = (1. - col - k) / max(1. - k, 1e-3);
  float v = clamp(ink == 0 ? cmy.x : ink == 1 ? cmy.y : ink == 2 ? cmy.z : ink == 3 ? k : ink == 4 ? 1. - brightness(col) : brightness(col), 0., 1.);
  float rank = inkRank((q - ctr) / cell);
  // The edge is a pixel soft, measured in a radius-like coordinate (the root of the rank) from the middle of a dot,
  // or of a hole once the dots have joined; both are measured here, outside the per-cell choice. A soft edge round
  // a round shape inks a ring of its own, so while the shape is round its radius is set for the area with the ring.
  float sd = sqrt(rank), sh = sqrt(1. - rank);
  float wd = max(length(vec2(dFdx(sd), dFdy(sd))), 1e-4), wh = max(length(vec2(dFdx(sh), dFdy(sh))), 1e-4);
  float m = min(v, 1. - v);
  float r = mix(sqrt(m), edgeRadius(m * cell * cell) * 1.7724539 / cell, clamp((.5 - m) * 5., 0., 1.));
  return v < .5 ? clamp((r - sd) / wd + .5, 0., 1.) : 1. - clamp((r - sh) / wh + .5, 0., 1.);
}

vec3 fx(vec2 uv) {
  float cell = max(3., mix(.005, .024, uA) * uRes.y);
  vec2 fc = gl_FragCoord.xy;
  vec3 col;
  if (uModes.x > 1.5) { // coloured dots on a dark ground, bigger where brighter
    float m = dotScreen(fc, .7854, cell, 5, col);
    return mix(paletteDark() * .35, min(col * 1.15 / max(.35, max(col.r, max(col.g, col.b))), 1.), m);
  }
  if (uModes.x > .5) return mix(paletteLight(), paletteDark(), dotScreen(fc, .7854, cell, 4, col)); // one ink on the palette's paper
  vec3 c = vec3(.965, .955, .94);
  c *= mix(vec3(1.), vec3(0., .63, .93), dotScreen(fc, .2618, cell, 0, col));
  c *= mix(vec3(1.), vec3(.93, .1, .55), dotScreen(fc, 1.309, cell, 1, col));
  c *= mix(vec3(1.), vec3(1., .93, .05), dotScreen(fc, 0., cell, 2, col));
  c *= mix(vec3(1.), vec3(.12), dotScreen(fc, .7854, cell, 3, col));
  return c;
}`,
};

const IMPROVED: Partial<Record<EffectId, EffectModule>> = {
  bloom: improvedBloom,
  halation: improvedHalation,
  mercury: improvedMercury,
  halftone: improvedHalftone,
};

/** The effects list with the four improved: the same 29, in the same stacking order. */
export const IMPROVED_EFFECTS: readonly EffectModule[] = EFFECTS.map((effect) => IMPROVED[effect.id as EffectId] ?? effect);

/** What changed in each improved effect, for its tile on the improved sheet. */
export const IMPROVED_NOTES: Partial<Record<EffectId, string>> = {
  bloom: "The glow lands round the brightest light, never over the light side.",
  halation: "A red-orange fringe where highlights meet darker picture, not a warm wash.",
  mercury: "Sharper highlights, a horizon line, brighter edges at a glancing angle; dark stays dark.",
  halftone: "Dots join in a checkerboard at half and print solid at full ink; tones true to 0.5%.",
};

/** Whether this effect is one of the improved four. */
export function isImproved(id: string): boolean {
  return Object.hasOwn(IMPROVED, id);
}
