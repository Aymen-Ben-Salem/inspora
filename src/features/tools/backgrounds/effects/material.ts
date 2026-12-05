import type { EffectModule } from "./types";

// Material: the picture made of something: liquid metal, a soap film, pressed paper, a ribbed flicker card.
// Rewritten from Marko's Backgrounds (dd71277) after the origin check in ticket 04: general techniques (a height
// field lit or reflecting a simple studio, thin-film interference), no copied code.

export const mercury: EffectModule = {
  id: "mercury",
  name: "Mercury",
  group: "Material",
  stage: "linear",
  a: { label: "Depth", value: 0.5 },
  b: { label: "Picture", value: 0.1 },
  modes: [{ label: "Metal", options: ["Palette", "Silver", "Gold"] }],
  blur: { threshold: 0, radius: [0.55, 0.9], light: true },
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

export const soap: EffectModule = {
  id: "soap",
  name: "Soap",
  group: "Material",
  stage: "linear",
  a: { label: "Scale", value: 0.45 },
  b: { label: "Strength", value: 0.5 },
  modes: [{ label: "Film", options: ["Bubble", "Oil", "Pearl"] }],
  // A thin film flows and drains over the picture, coloured as a soap film is: light reflected from its two
  // faces interferes, and the colour follows the film's thickness. Oil is a dark slick; Pearl tints the picture.
  glsl: /* glsl */ `
vec3 fx(vec2 uv) {
  float A = aspect();
  vec2 p = (uv - .5) * vec2(A, 1.);
  vec2 q = p * mix(1.2, 4., uA);
  q += .55 * vec2(fbm3(q + orbit(1., .35)), fbm3(q.yx + orbit(1., .35) + 5.2));
  float thickness = mix(260., 980., .5 + .55 * (fbm(q + orbit(1., .45)) - .5) * 2.) - 240. * p.y; // in nm, thicker low down
  vec3 film = .5 + .5 * cos(TAU * 2. * 1.33 * thickness / vec3(650., 532., 450.));
  film = mix(vec3(luma(film)), film, 1.25);
  vec3 c = source(uv);
  float L = luma(c) / (1. + luma(c));
  if (uModes.x > 1.5) return c * mix(vec3(1.), film * 1.35, uB * .6);
  if (uModes.x > .5) { float dark = 1. - smoothstep(.05, .6, L); return c * mix(1., .7, dark) + film * film * uB * .7 * (.15 + dark); } // oil: bright where the picture is dark
  return mix(c + film * uB * .42 * (.2 + L), c * mix(vec3(1.), film * 1.3, uB * .55), paperGround());
}`,
};

export const relief: EffectModule = {
  id: "relief",
  name: "Relief",
  group: "Material",
  stage: "display",
  a: { label: "Depth", value: 0.5 },
  b: { label: "Softness", value: 0.4 },
  modes: [{ label: "Press", options: ["Blind", "Inked", "Foil"] }],
  blur: { threshold: 0, radius: [0.2, 0.5], light: true },
  // The picture pressed into thick paper: its light is the paper's height, lit by a low sun that circles once a
  // loop, so hills turn to hollows and back. Blind is bare paper; Inked keeps the picture's colour; Foil stamps
  // the brightest forms in gold.
  glsl: /* glsl */ `
float heightAt(vec2 uv) { return brightness(clamp(blurred(uv), 0., 1.)); }

vec3 fx(vec2 uv) {
  // The slope is measured over a step of the frame, not of pixels, so a 4K export is as deep as the stage
  // (Marko's measured it over pixels: the relief flattened as the picture grew).
  vec2 e = vec2(mix(1.5, 5., uB) / 1080., 0.);
  vec2 slope = vec2(heightAt(uv + e.xy) - heightAt(uv - e.xy), heightAt(uv + e.yx) - heightAt(uv - e.yx)) / (2. * e.x) * (1000. / 1080.);
  vec3 n = normalize(vec3(-slope * mix(.05, .35, uA), 1.));
  vec3 L = normalize(vec3(cos(uPhase), sin(uPhase), .55));
  float t = dot(n, L) - L.z, lit = .78 + .7 * t / (1. + abs(t) * 1.5); // soft: steep sides stay grey, never black
  vec3 paper = paletteLight() * (1. + .035 * fbm3(gl_FragCoord.xy / uRes.y * 140.)); // cotton fibres
  if (uModes.x > 1.5) {
    vec3 foil = mix(vec3(.62, .48, .2), vec3(1., .9, .6), pow(clamp(dot(reflect(-L, n), vec3(0., 0., 1.)), 0., 1.), 6.));
    return mix(paper * lit, foil * lit, smoothstep(.5, .62, heightAt(uv)));
  }
  if (uModes.x > .5) return clamp(source(uv), 0., 1.) * lit;
  return paper * lit;
}`,
};

export const lenticular: EffectModule = {
  id: "lenticular",
  name: "Lenticular",
  group: "Material",
  stage: "display",
  a: { label: "Strips", value: 0.4 },
  b: { label: "Sheen", value: 0.5 },
  modes: [{ label: "Second view", options: ["Turn", "Mirror", "Negative"] }],
  // A ribbed flicker card: a band sweeps across the strips and flips the picture to a second view (its tones
  // turned round the palette, mirrored, or a negative), and back.
  glsl: /* glsl */ `
vec3 fx(vec2 uv) {
  float W = max(4., mix(.008, .035, uA) * uRes.y), s = fract(gl_FragCoord.x / W), id = floor(gl_FragCoord.x / W);
  float view = smoothstep(-.12, .12, sin(uPhase) * 1.3 + (uv.x - .5) * 1.6 + (s - .5) * .5);
  vec2 column = vec2((id + .5) * W, gl_FragCoord.y) / uRes; // a strip shows one column of its view
  vec3 a = clamp(source(mix(uv, column, .6)), 0., 1.), b;
  if (uModes.x > 1.5) b = mix(paletteDark(), paletteLight(), 1. - brightness(a));
  else if (uModes.x > .5) b = clamp(source(vec2(1. - uv.x, uv.y)), 0., 1.);
  else b = linearToSrgb(rampFrom(1. - brightness(a), 0.));
  vec3 c = mix(a, b, view);
  c *= .88 + .2 * smoothstep(-1., 1., cos((s - .5) * TAU)); // the ribs
  c += .16 * uB * exp(-pow((s - .5 - .35 * sin(uPhase + id * .04)) * 7., 2.)) * (.4 + brightness(c));
  return c;
}`,
};
