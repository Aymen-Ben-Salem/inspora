import type { EffectModule } from "./types";

// Print: the picture printed: engraved lines, riso inks, a map's contour lines, halftone screens, an ordered
// dither. All work on the finished sRGB picture at its final size, so dots and lines are the same share of the
// frame in a 4K export as on the stage. Rewritten from Marko's Backgrounds (dd71277) after the origin check in
// ticket 04: classic print techniques, no copied code.

export const engrave: EffectModule = {
  id: "engrave",
  name: "Engrave",
  group: "Print",
  stage: "display",
  a: { label: "Lines", value: 0.45 },
  b: { label: "Relief", value: 0.5 },
  modes: [
    { label: "Field", options: ["Note", "Waves", "Rings"] },
    { label: "Ink", options: ["Note", "Spot", "Plate"] },
  ],
  blur: { threshold: 0, radius: [0.12, 0.35], light: true },
  loupe: true,
  // The picture redrawn as line engraving, as on a banknote: dark is thick line, light thin; the lines lift over
  // the bright forms and flow along, two whole line spacings a loop; a second set crosses the darks.
  glsl: /* glsl */ `
// a line of this coverage (0..1 of its spacing), antialiased to one pixel at any size
float lineInk(float g, float cover) {
  float fw = max(fwidth(g), 1e-4), dpx = abs(fract(g) - .5) / fw, hw = cover * .5 / fw;
  return clamp(hw - dpx + .5, 0., 1.);
}

vec3 fx(vec2 uv) {
  float A = aspect();
  vec2 p = (uv - .5) * vec2(A, 1.), d = p - focus();
  float N = mix(55., 190., uA), lift = mix(0., 2.2, uB) * brightness(clamp(blurred(uv), 0., 1.));
  float g;
  if (uModes.x > 1.5) { float r = length(d), a = atan(d.y, d.x); g = r * N * .8 + 1.6 * sin(6. * a + sin(uPhase) * 1.5) * (.5 + r) + lift * 3.; }
  else if (uModes.x > .5) g = p.y * N + 2.4 * sin(p.x * 7. + uPhase) + 3. * sin(p.x * 3.1 - p.y * 2. + 2. * uPhase) + lift * 4.;
  else g = (p.y + .06 * sin(p.x * 4. + 1.5 * sin(p.y * 3. + uPhase)) + .05 * fbm3(p * 1.4 + orbit(1., .25))) * N + lift * 4.;
  g += uPhase / TAU * 2.;
  vec3 s = clamp(source(uv), 0., 1.);
  float T = clamp(.1 + .95 * pow(1. - brightness(s), .85), 0., 1.); // never bare paper: a light look still gets fine lines
  float ink = lineInk(g, T * .92);
  // the crossing set, worked out everywhere so its derivatives are taken where every pixel runs (in Marko's they
  // were taken inside the branch, where a GPU may leave them undefined), and kept only in the darks
  float crossing = lineInk(dot(p, vec2(.84, -.54)) * N * .9 + lift * 2. + uPhase / TAU, max(T - .55, 0.) * 1.5);
  if (T > .55) ink = max(ink, crossing);
  vec3 paper = paletteLight(), inkColour = paletteDark();
  if (uModes.y > 1.5) return mix(mix(inkColour, vec3(0.), .25), mix(paper, vec3(1.), .2), lineInk(g, (1. - T) * .9)); // the plate: light lines on dark
  if (uModes.y > .5) paper = mix(paper, s, .45); // spot: the picture's colour shows through the paper
  return mix(paper, inkColour, ink);
}`,
};

export const misprint: EffectModule = {
  id: "misprint",
  name: "Misprint",
  group: "Print",
  stage: "display",
  a: { label: "Size", value: 0.35 },
  b: { label: "Misregister", value: 0.5 },
  modes: [
    { label: "Inks", options: ["Fluoro", "Palette", "Mono"] },
    { label: "Screen", options: ["Grain", "Dots"] },
  ],
  loupe: true,
  // Printed as a riso print is: the colour split into two inks, each on its own grainy or dotted screen, a little
  // off register; the registration boils like a flipbook, eight times a loop.
  glsl: /* glsl */ `
// how much of this pixel one screen inks, for an ink share v
float inkScreen(vec2 fc, float cell, float ang, float v) {
  if (uModes.y > .5) {
    float cs = cos(ang), sn = sin(ang);
    vec2 q = mat2(cs, -sn, sn, cs) * fc, c = (floor(q / cell) + .5) * cell;
    float rad = sqrt(clamp(v, 0., 1.) / 3.14159265) * cell;
    return smoothstep(rad + .75, rad - .75, length(q - c));
  }
  float gs = max(1., cell * .3), n = hash12(floor(fc / gs) + ang * 31.) * .6 + (noise(fc / (gs * 3.) + ang * 7.) * .5 + .5) * .4;
  return step(n * .92 + .04, v); // riso grain: clumps, not static
}

vec3 fx(vec2 uv) {
  float beat = loopStep(8.);
  float u = max(1., uRes.y / 900.), mis = mix(1., 9., uB) * u;
  vec2 o1 = (hash22(vec2(beat, 1.)) - .5) * mis, o2 = (hash22(vec2(beat, 2.)) - .5) * mis;
  vec3 paper = mix(paletteLight(), vec3(.97, .955, .93), .6), k1 = vec3(1., .28, .55), k2 = vec3(.16, .32, .86);
  if (uModes.x > 1.5) { k1 = paletteDark(); k2 = vec3(1.); }
  else if (uModes.x > .5) { k1 = paletteDark(); k2 = linearToSrgb(rampFrom(.6, 0.)); }
  vec3 s1 = clamp(source((gl_FragCoord.xy + o1) / uRes), 0., 1.), s2 = clamp(source((gl_FragCoord.xy + o2) / uRes), 0., 1.);
  // split the colour into the two inks: least squares in optical density
  vec3 K1 = -log(max(k1, .03)), K2 = -log(max(k2, .03));
  float stretch = clamp(.5 / max(brightness(paletteLight()) - brightness(paletteDark()), .12), 1.4, 4.); // a pale palette still prints
  vec3 D1 = -log(max(s1 / paper, .03)) * stretch, D2 = -log(max(s2 / paper, .03)) * stretch;
  float a11 = dot(K1, K1), a12 = dot(K1, K2), a22 = dot(K2, K2), det = max(a11 * a22 - a12 * a12, 1e-4);
  float v1 = clamp((a22 * dot(K1, D1) - a12 * dot(K2, D1)) / det, 0., 1.), v2 = clamp((a11 * dot(K2, D2) - a12 * dot(K1, D2)) / det, 0., 1.);
  if (uModes.x > 1.5) { v1 = clamp((brightness(paper) - brightness(s1)) * stretch, 0., 1.); v2 = 0.; }
  v1 = pow(v1, .8);
  v2 = pow(v2, .8);
  float mottle = .88 + .24 * fbm3(gl_FragCoord.xy / uRes.y * 6. + orbit(1., .2)); // ink sits unevenly
  float cell = max(3., mix(.004, .02, uA) * uRes.y);
  float m1 = inkScreen(gl_FragCoord.xy, cell, .26, v1 * mottle), m2 = inkScreen(gl_FragCoord.xy + 17., cell, 1.3, v2 * mottle);
  vec3 c = paper * (1. - .05 * hash12(floor(gl_FragCoord.xy)));
  return c * mix(vec3(1.), k1, m1 * .93) * mix(vec3(1.), k2, m2 * .9);
}`,
};

export const isolines: EffectModule = {
  id: "isolines",
  name: "Isolines",
  group: "Print",
  stage: "display",
  a: { label: "Lines", value: 0.45 },
  b: { label: "Dim", value: 0.5 },
  modes: [{ label: "Ink", options: ["Over", "Paper", "Night"] }],
  blur: { threshold: 0, radius: [0.12, 0.4], light: true },
  loupe: true,
  // The picture traced as a map: every level of its light a fine contour line, every fifth heavier, the levels
  // flowing outward five a loop so heavy lines land on heavy lines.
  glsl: /* glsl */ `
vec3 fx(vec2 uv) {
  float L = brightness(clamp(blurred(uv), 0., 1.)) * mix(14., 50., uA) - uPhase / TAU * 5.;
  // the distance to the nearest line in hairlines, so lines keep their weight in a larger export
  float dl = abs(fract(L) - .5) / max(fwidth(L), 1e-4) / (hairline() * uRes.y);
  float heavy = mod(floor(L + .5), 5.) < .5 ? 1.9 : 1.;
  float line = 1. - smoothstep(heavy * .5 - .2, heavy * .5 + .8, dl);
  vec3 s = clamp(source(uv), 0., 1.);
  if (uModes.x > 1.5) return mix(vec3(.025), min(s * 1.35 + .08, 1.), line);
  if (uModes.x > .5) return mix(paletteLight(), paletteDark(), line);
  float paper = paperGround();
  return mix(s * mix(1., mix(.35, .85, paper), uB), mix(min(s * 1.5 + .12, 1.), s * .45, paper), line);
}`,
};

export const halftone: EffectModule = {
  id: "halftone",
  name: "Halftone",
  group: "Print",
  stage: "display",
  a: { label: "Size", value: 0.35 },
  b: null,
  modes: [{ label: "Ink", options: ["CMYK", "Mono", "Colour"] }],
  loupe: true,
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

export const dither: EffectModule = {
  id: "dither",
  name: "Dither",
  group: "Print",
  stage: "display",
  a: { label: "Size", value: 0.45 },
  b: { label: "Gap", value: 0 },
  modes: [{ label: "Colours", options: ["Palette", "Duotone", "1-bit"] }],
  loupe: true,
  // An ordered (Bayer) dither in square cells: each cell takes the nearer of the two palette colours closest to
  // it in OKLab, by the matrix's threshold; or two tones on lightness alone. Gap shrinks each cell to a square dot,
  // its coverage of every pixel exact at any cell size.
  glsl: /* glsl */ `
vec3 fx(vec2 uv) {
  float cell = max(1., floor(mix(.0012, .016, uA) * uRes.y));
  vec2 id = floor(gl_FragCoord.xy / cell);
  vec3 sc = clamp(source((id + .5) * cell / uRes), 0., 1.);
  vec3 L = linearToOklab(srgbToLinear(sc));
  float d1 = 1e9, d2 = 1e9;
  vec3 c1 = uCols[0], c2 = uCols[0];
  for (int i = 0; i < 6; i++) {
    if (float(i) >= uCount) break;
    float d = distance(L, uCols[i]);
    if (distance(uCols[i], c1) < 1e-3 && d1 < 1e8) continue; // the same colour twice
    if (d < d1) { if (d1 < 1e8) { d2 = d1; c2 = c1; } d1 = d; c1 = uCols[i]; }
    else if (d < d2 && distance(uCols[i], c1) > 1e-3) { d2 = d; c2 = uCols[i]; }
  }
  float t = d1 / max(d1 + d2, 1e-5);
  vec3 o = linearToSrgb(oklabToLinear(bayer8(id) < t ? c2 : c1));
  vec3 gapColour = linearToSrgb(oklabToLinear(uCols[0]));
  if (uModes.x > .5) { // two tones on lightness alone
    vec3 lo = uModes.x > 1.5 ? vec3(0.) : paletteDark(), hi = uModes.x > 1.5 ? vec3(1.) : paletteLight();
    o = bayer8(id) < brightness(sc) * 1.04 - .02 ? hi : lo; // display brightness, as print dither: mid-grey is half the dots
    gapColour = uCols[0].x > .62 ? hi : lo; // the gaps are the ground: paper on a light palette, ink on a dark one
  }
  if (uB < .01) return o;
  // how much of this pixel the dot covers, each way: exact at any cell size
  float e = .5 - uB * .3;
  vec2 x = floor(gl_FragCoord.xy) - id * cell;
  vec2 cover = clamp(min(x + 1., vec2(cell * (.5 + e))) - max(x, vec2(cell * (.5 - e))), 0., 1.);
  return mix(gapColour, o, cover.x * cover.y);
}`,
};
