import type { Look } from "./types";

// Shape after "Moving mountains" by @nicforey on Inspora. A terrain drawn as sixteen contour lines, one per height,
// with a highlight travelling up through them once per loop.
//
// The lines all read the same terrain at shifted heights. Computing it sixteen times a pixel made this the slowest
// look by far, so the terrain is drawn once a frame into a float texture (PRE_PASS) at half size, taller than the
// frame by prePass.height, and the lines read it (USE_PRE_PASS). Without float targets it runs in one pass.
// A line is 0.11% of the frame's height at every size (thinner than a pixel, it fades instead), so a tile, the
// stage and a 4K file look alike.
export const contours: Look = {
  id: "contours",
  name: "Contours",
  about: "A terrain drawn as lines, one per height.",
  extra: null,
  palette: ["#0c0a06", "#3b3830", "#8f8a7d", "#d9d4c6", "#e8a93c"],
  promptWords: "a terrain drawn as sixteen thin contour lines on a dark ground, one per height, with a warm highlight travelling up through the lines",
  shapeAfter: { post: "moving-mountains", title: "Moving mountains", creator: { handle: "nicforey", name: "nico" } },
  prePass: { height: 1.8 },
  glsl: /* glsl */ `
uniform vec2 uFrameSize; // the frame's size: the pre-pass draws at its own size, so this keeps the aspect

float terrain(vec2 g) {
  vec2 w = vec2(fbm3(g * 1.2 + orbit(1., .25) + seedOffset()), fbm3(g * 1.2 + 4.1 - orbit(1., .25) + seedOffset()));
  vec2 c = g + (.1 + .3 * uWarp) * w;
  float r = length(c * vec2(1., 1.1));
  return exp(-r * r * 14.) * (1. + .25 * fbm3(g * 3. + w + orbit(1., .2))) * .9 + .16 * exp(-r * r * 1.6) + .05 * fbm3(g * 2.5 + w);
}

// the part of the terrain the sixteen lines read, in terrain units: x0, y0, width, height
vec4 terrainWindow() {
  float a = uFrameSize.x / uFrameSize.y;
  vec2 fo = uFocus * vec2(.25 * a, .25);
  vec2 q0 = (vec2(-.5 * a, -.5) - fo) / uSize, q1 = (vec2(.5 * a, .5) - fo) / uSize;
  return vec4(q0.x - .02, (q0.y - .2716) / .5 - .02, q1.x - q0.x + .04, (q1.y - q0.y + .3696) / .5 + .04);
}

#ifdef PRE_PASS
// the terrain's height, once per texel
vec3 scene(vec2 p) { vec4 d = terrainWindow(); return vec3(terrain(d.xy + gl_FragCoord.xy / uRes * d.zw), 0., 0.); }
#else
#ifdef USE_PRE_PASS
uniform sampler2D uPrePass;
float heightAt(vec2 g) { vec4 d = terrainWindow(); return loadLinear(texture(uPrePass, (g - d.xy) / d.zw)).r; }
#else
float heightAt(vec2 g) { return terrain(g); }
#endif

vec3 scene(vec2 p) {
  vec2 q = (p - focus() * .5) / uSize;
  vec3 c = ground(), hot = rampFrom(1., 1.) * 1.25;
  float lit = 1. + 13. * (.5 - .5 * cos(uPhase));
  float widthPx = .0011 * uRes.y, aa = max(widthPx, 1.), ink = min(widthPx, 1.);
  for (int i = 0; i < 16; i++) {
    float fi = float(i), h = .1 + fi / 15. * .88;
    float v = heightAt(vec2(q.x, (q.y - h * .42 + .14) / .5)) - h;
    float line = (1. - smoothstep(0., aa * max(fwidth(v), 1e-6), abs(v))) * ink;
    vec3 lineColour = mix(rampFrom(.08 + .55 * fi / 15., 1.), hot, exp(-pow(fi - lit, 2.) * 4.));
    c = mix(c, lineColour, line);
  }
  return c;
}
#endif`,
};
