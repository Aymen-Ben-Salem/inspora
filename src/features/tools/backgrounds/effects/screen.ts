import type { EffectModule } from "./types";

// Screen: the picture as a screen or a camera shows it: big pixels, text characters, a scanner's point cloud,
// film grain. All work on the finished sRGB picture at its final size; cells are a share of the frame's height,
// so a 4K export has the same cells as the stage. Rewritten from Marko's Backgrounds (dd71277) after the origin
// check in ticket 04: general techniques, no copied code.

export const pixel: EffectModule = {
  id: "pixel",
  name: "Pixels",
  group: "Screen",
  stage: "display",
  a: { label: "Size", value: 0.3 },
  b: { label: "Round", value: 0 },
  modes: [],
  // its tile shows the whole picture as a mosaic: magnified, square cells over a smooth gradient hardly showed
  tile: { a: 1 },
  // The picture in big square pixels, each the mean of its cell. Round turns them into rounded squares with gaps;
  // their edges are a pixel wide at any size, and a cell too small to show the shape keeps its share of light.
  glsl: /* glsl */ `
vec3 fx(vec2 uv) {
  float cell = max(2., floor(mix(.006, .04, uA) * uRes.y));
  vec2 id = floor(gl_FragCoord.xy / cell), l = fract(gl_FragCoord.xy / cell) - .5;
  vec3 c = (source((id + vec2(.25, .25)) * cell / uRes) + source((id + vec2(.75, .25)) * cell / uRes)
    + source((id + vec2(.25, .75)) * cell / uRes) + source((id + vec2(.75, .75)) * cell / uRes)) * .25;
  if (uB < .01) return c;
  float gap = uB * .14, rad = uB * .32;
  vec2 q = abs(l) - (.5 - gap) + rad;
  float d = (length(max(q, 0.)) + min(max(q.x, q.y), 0.) - rad) * cell; // signed distance in pixels
  float s = 1. - 2. * gap, area = s * s - (4. - 3.14159265) * rad * rad; // the rounded square's share of its cell
  float m = mix(clamp(.5 - d, 0., 1.), area, smoothstep(4., 2., cell));
  vec3 gapColour = mix(c * .06, paletteLight(), paperGround()); // dark gaps on a dark ground, paper on a light one
  return mix(gapColour, c * 1.08, m);
}`,
};

export const ascii: EffectModule = {
  id: "ascii",
  name: "ASCII",
  group: "Screen",
  stage: "display",
  a: { label: "Size", value: 0.4 },
  b: { label: "Edges", value: 0.5 },
  modes: [
    { label: "Set", options: ["Classic", "Dense", "Blocks", "Braille", "Binary"] },
    { label: "Ink", options: ["Colour", "Palette", "Paper"] },
  ],
  loupe: true,
  glyphs: true,
  // The picture as text: each cell's brightness picks a glyph from a ramp sorted by the ink each glyph really
  // puts down, and where the picture has an edge, Edges sets a line glyph along it. The atlas is drawn in Inter
  // at the cell's exact size and read one texel per pixel, so glyphs are as crisp as the font at any export size.
  glsl: /* glsl */ `
uniform sampler2D uGlyphs;   // the atlas: the ramp's glyphs, then the four edge glyphs, each uCell wide
uniform float uGlyphCount;   // glyphs in the ramp
uniform vec2 uCell;          // a glyph cell in pixels

vec3 fx(vec2 uv) {
  vec2 cs = uCell, id = floor(gl_FragCoord.xy / cs);
  vec2 cu = (id + .5) * cs / uRes, du = cs / uRes;
  vec3 c = clamp((source(cu + du * vec2(-.25, -.25)) + source(cu + du * vec2(.25, -.25))
    + source(cu + du * vec2(-.25, .25)) + source(cu + du * vec2(.25, .25))) * .25, 0., 1.);
  float L = brightness(c);
  float gx = brightness(source(cu + vec2(du.x, 0.))) - brightness(source(cu - vec2(du.x, 0.)));
  float gy = brightness(source(cu + vec2(0., du.y))) - brightness(source(cu - vec2(0., du.y)));
  bool paper = uModes.y > 1.5;
  // brightness against the palette's own range, so a quiet palette still uses the whole ramp
  float Ld = brightness(paletteDark()), Ll = brightness(paletteLight()), Ln = clamp((L - Ld) / max(Ll - Ld, .05), 0., 1.);
  float N = uGlyphCount, tone = smoothstep(.02, 1.15, paper ? 1. - Ln : Ln);
  float g = min(floor(pow(tone, .8) * N), N - 1.);
  // an edge: the line glyph nearest its direction (vertical, falling, horizontal, rising)
  if (uB > .01 && length(vec2(gx, gy)) > mix(.5, .07, uB) && tone > .08) g = N + mod(floor(atan(gy, gx) / .7853982 + .5), 4.);
  ivec2 px = ivec2(gl_FragCoord.xy - id * cs);
  float m = texelFetch(uGlyphs, ivec2(int(g) * int(cs.x) + px.x, int(cs.y) - 1 - px.y), 0).r;
  vec3 ink, back;
  if (paper) { back = paletteLight(); ink = paletteDark(); if (brightness(back) - brightness(ink) < .45) ink *= .42; } // readable on a pale palette
  else if (uModes.y > .5) { ink = linearToSrgb(rampFrom(.2 + .8 * L, 0.)); back = paletteDark() * .55; back *= min(1., .1 / max(brightness(back), .001)); }
  else { ink = min(c / max(.001, max(c.r, max(c.g, c.b))) * mix(.55, 1.15, smoothstep(.03, .7, L)), 1.); back = vec3(.025) + c * .1; }
  if (N < 4.) m *= .25 + .75 * smoothstep(.02, .7, tone); // a two-glyph set shows brightness as ink strength
  return mix(back, ink, m);
}`,
};

export const scan: EffectModule = {
  id: "scan",
  name: "Scan",
  group: "Screen",
  stage: "display",
  a: { label: "Points", value: 0.4 },
  b: { label: "Trail", value: 0.5 },
  modes: [{ label: "Sweep", options: ["Line", "Radar"] }],
  // A thin bright line sweeps the picture once a loop (or a radar beam turns round the centre); behind it, for a
  // moment, the picture is a 3D scanner's point cloud.
  glsl: /* glsl */ `
vec3 fx(vec2 uv) {
  float A = aspect();
  vec2 p = (uv - .5) * vec2(A, 1.), d = p - focus();
  float sweep, age; // sweep: how far past the line this point is, the line at 0; age: since the line last passed
  if (uModes.x > .5) {
    // the beam turns once a loop with its trail behind it (in Marko's the trail ran ahead of the beam)
    age = fract((uPhase - atan(d.y, d.x)) / TAU + 1.) * 1.2;
    sweep = age;
  } else {
    // the line crosses the frame and is off it at one moment a loop (mid-frame at the tile's moment); the trail of
    // its last pass carries on through the loop's seam instead of vanishing there, as it did in Marko's
    sweep = mix(-.25, 1.25, fract(uPhase / TAU + .3)) - uv.x;
    age = mod(sweep, 1.5);
  }
  float trail = exp(-age / mix(.06, .5, uB));
  float cell = max(4., mix(.006, .022, uA) * uRes.y);
  vec2 id = floor(gl_FragCoord.xy / cell), l = fract(gl_FragCoord.xy / cell) - .5;
  vec3 sc = clamp(source((id + .5) * cell / uRes), 0., 1.);
  float rad = .1 + .36 * sqrt(brightness(sc)), point = smoothstep(rad + 1.2 / cell, rad - 1.2 / cell, length(l));
  float wire = 1. - smoothstep(0., 1.3 / cell, .5 - max(abs(l.x), abs(l.y)));
  vec3 glow = paletteLight();
  vec3 cloud = mix(paletteDark() * .15, min(sc * 1.25 + .05, 1.), point) + wire * .1 * glow;
  vec3 c = mix(clamp(source(uv), 0., 1.), cloud, trail * .95);
  float px = hairline() / A; // a hairline across the frame
  c += (exp(-abs(sweep) / (px * 1.6)) * .9 + exp(-abs(sweep) * 30.) * .12) * glow * step(-.01, sweep + .01);
  return min(c, 1.);
}`,
};

export const grain: EffectModule = {
  id: "grain",
  name: "Grain",
  group: "Screen",
  stage: "display",
  a: { label: "Amount", value: 0.3 },
  b: { label: "Size", value: 0.5 },
  modes: [{ label: "Tint", options: ["Mono", "Colour"] }],
  loupe: true,
  everyFrame: true,
  // Film grain, new every frame and last in the stack. Below Size 0.5 it is finer; above, it clumps like film
  // (smooth noise, never squares). Colour gives each channel its own grain, as on colour film. Darks get more.
  glsl: /* glsl */ `
vec3 fx(vec2 uv) {
  vec3 c = source(uv);
  float base = max(1., floor(uRes.y / 1000. + .5)), cell = base * exp2((uB - .5) * 3.);
  float f = fract(uFrame * .618);
  vec2 g = floor(gl_FragCoord.xy / max(1., floor(cell + .5)));
  vec3 fine = vec3(hash12(g + f * 517.) + hash12(g + f * 263. + 71.) - 1.);
  vec2 q = gl_FragCoord.xy / cell + f * vec2(91.7, 53.3);
  vec3 clumped = vec3(noise(q)) * 1.25; // around 0, so the picture keeps its brightness
  if (uModes.x > .5) {
    fine = vec3(fine.x, hash12(g + f * 311. + 13.) + hash12(g + f * 97. + 5.) - 1., hash12(g + f * 173. + 29.) + hash12(g + f * 421. + 41.) - 1.);
    clumped = vec3(clumped.x, noise(q + 17.3) * 1.25, noise(q + 41.9) * 1.25);
  }
  float L = luma(c);
  return c + mix(fine, clumped, smoothstep(.5, .7, uB)) * uA * .17 * (1. - .55 * L * L);
}`,
};
