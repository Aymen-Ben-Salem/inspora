// The GLSL every pass shares, and the small passes the renderer runs itself. A look module adds only its
// scene(); an effect module only its fx(). Each program is compiled on its own and stays small:
// Windows' D3D compiler inlines every call, and one program holding many looks froze the browser (ticket 01).
//
// Colour: palettes reach the GPU in OKLab and blend there, so mid-tones don't go muddy. The look pass draws
// linear light, which may go above 1; the tone pass maps it to sRGB, burning anything over 1 towards white.
// Without float render targets (TARGETS_8BIT) the linear passes store a square root in 8 bits, with a dither,
// so dark gradients keep their steps small and light up to 4 survives.

export const VERTEX = `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0., 1.); }`;

/** Everything a fragment shader starts with: the shared uniforms, noise and colour helpers. */
export const PRELUDE = `precision highp float;
precision highp sampler2D;
uniform vec2 uRes;      // this pass's size in pixels
uniform float uPhase;   // 0..2pi over one loop; every motion runs on it, so whole loops join up
uniform float uFrame;   // a frame counter, for grain and dither
uniform vec3 uCols[6];  // the palette in OKLab; past uCount, the last colour repeats
uniform float uCount;   // how many colours, 2..6
uniform vec2 uFocus;    // the design's centre, -1..1 across the frame, y up
uniform float uOutput;  // 1 when this pass draws the finished picture
uniform float uDither;  // the finished picture's dither, in 8-bit steps: 1 normally, more for a JPG, 0 for none
out vec4 outColor;
const float TAU = 6.28318530718;

// A point circling once per loop, k times, at radius r.
vec2 orbit(float k, float r) { return r * vec2(cos(k * uPhase), sin(k * uPhase)); }

// Hash without Sine, Copyright (c) 2014 David Hoskins, MIT License: https://www.shadertoy.com/view/4djSRW
// (licence text in hash-without-sine-LICENSE.txt beside this file).
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * .1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

// Gradient noise with a quintic fade, about -1..1.
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p), u = f * f * f * (f * (f * 6. - 15.) + 10.);
  float a = dot(hash22(i) * 2. - 1., f);
  float b = dot(hash22(i + vec2(1, 0)) * 2. - 1., f - vec2(1, 0));
  float c = dot(hash22(i + vec2(0, 1)) * 2. - 1., f - vec2(0, 1));
  float d = dot(hash22(i + vec2(1, 1)) * 2. - 1., f - vec2(1, 1));
  return 1.4 * mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
// Fractal sums of the noise, each octave turned and doubled: five octaves, and three for broad forms.
float fbm(vec2 p) {
  float s = 0., a = .5;
  mat2 m = mat2(.8, .6, -.6, .8);
  for (int i = 0; i < 5; i++) { s += a * noise(p); p = m * p * 2.02 + 17.1; a *= .5; }
  return s;
}
float fbm3(vec2 p) {
  float s = 0., a = .5;
  mat2 m = mat2(.8, .6, -.6, .8);
  for (int i = 0; i < 3; i++) { s += a * noise(p); p = m * p * 2.02 + 17.1; a *= .5; }
  return s;
}

// OKLab (Bjorn Ottosson's definition) to and from linear sRGB, and the sRGB transfer curve.
vec3 oklabToLinear(vec3 c) {
  float l = c.x + .3963377774 * c.y + .2158037573 * c.z;
  float m = c.x - .1055613458 * c.y - .0638541728 * c.z;
  float s = c.x - .0894841775 * c.y - 1.2914855480 * c.z;
  l = l * l * l; m = m * m * m; s = s * s * s;
  return vec3(
    4.0767416621 * l - 3.3077115913 * m + .2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - .3413193965 * s,
    -.0041960863 * l - .7034186147 * m + 1.7076147010 * s);
}
vec3 linearToOklab(vec3 c) {
  float l = pow(max(.4122214708 * c.r + .5363325363 * c.g + .0514459929 * c.b, 0.), 1. / 3.);
  float m = pow(max(.2119034982 * c.r + .6806995451 * c.g + .1073969566 * c.b, 0.), 1. / 3.);
  float s = pow(max(.0883024619 * c.r + .2817188376 * c.g + .6299787005 * c.b, 0.), 1. / 3.);
  return vec3(
    .2104542553 * l + .7936177850 * m - .0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + .4505937099 * s,
    .0259040371 * l + .7827717662 * m - .8086757660 * s);
}
vec3 linearToSrgb(vec3 c) { c = max(c, 0.); return mix(12.92 * c, 1.055 * pow(c, vec3(1. / 2.4)) - .055, step(.0031308, c)); }
vec3 srgbToLinear(vec3 c) { c = max(c, 0.); return mix(c / 12.92, pow((c + .055) / 1.055, vec3(2.4)), step(.04045, c)); }

// The palette from colour 'first' to the last as a ramp, t 0..1, blended in OKLab; returns linear light.
vec3 rampFrom(float t, float first) {
  float span = max(uCount - 1. - first, 0.);
  float x = clamp(t, 0., 1.) * span;
  float i = floor(x);
  float f = smoothstep(0., 1., x - i);
  vec3 a = uCols[0], b = uCols[0];
  for (int k = 0; k < 6; k++) {
    float fk = float(k) - first;
    if (fk == i) a = uCols[k];
    if (fk == min(i + 1., span)) b = uCols[k];
  }
  return oklabToLinear(mix(a, b, f));
}
vec3 ramp(float t) { return rampFrom(t, 0.); }
// The first colour: the ground most looks sit on.
vec3 ground() { return oklabToLinear(uCols[0]); }
float luma(vec3 c) { return dot(c, vec3(.2126, .7152, .0722)); }
float aspect() { return uRes.x / uRes.y; }

// A tiny dither, in 8-bit steps, that changes every frame: smooth gradients don't band on 8-bit screens.
float ditherNoise() { return hash12(gl_FragCoord.xy + fract(uFrame * .618) * 91.) - .5; }

// Pictures between passes. With float targets, linear light is stored as it is. In 8 bits it is stored as the
// square root of a quarter of it, with a dither: light up to 4 survives (bright rims still burn to white) and
// dark gradients keep small steps. The sRGB picture after the tone pass is dithered where it lands in 8 bits: on
// the screen, and between passes when there are no float targets.
#ifdef TARGETS_8BIT
vec4 storeLinear(vec3 c) { return vec4(sqrt(clamp(c, 0., 4.) * .25) + ditherNoise() / 255., 1.); }
vec3 loadLinear(vec4 t) { return t.rgb * t.rgb * 4.; }
vec4 storeDisplay(vec3 c) { return vec4(c + ditherNoise() * mix(1., uDither, uOutput) / 255., 1.); }
#else
vec4 storeLinear(vec3 c) { return vec4(c, 1.); }
vec3 loadLinear(vec4 t) { return t.rgb; }
vec4 storeDisplay(vec3 c) { return vec4(c + ditherNoise() * uOutput * uDither / 255., 1.); }
#endif
#ifdef BLUR_LIGHT
// Without float targets, a blur read only for its light (a height or contour field) keeps the light alone, in
// 16 bits over two 8-bit channels: whole 255ths in red, the rest in green. Both filter linearly, so a filtered
// read decodes to the filtered light, and slopes stay smooth where 8 bits would give noise or steps.
vec4 storeLight16(float v) { float x = clamp(v, 0., 1.) * 255., whole = floor(x); return vec4(whole / 255., x - whole, 0., 1.); }
float loadLight16(vec4 t) { return t.r + t.g / 255.; }
#endif
`;

/** What a look's scene() can use besides the prelude: its settings, the seed and the centre. */
export const LOOK_PRELUDE = `
uniform float uSize;         // Size, 0.5..2
uniform float uWarp;         // Warp, 0..1
uniform float uSeed;         // the arrangement (Rearrange)
uniform float uExtra;        // the look's own setting, 0..1
uniform float uSupersample;  // 1, or 2 while an image is drawn at twice the size: pixel-sized details keep their size
vec2 seedOffset() { return vec2(uSeed * 7.13, uSeed * 3.71); }
vec2 focus() { return uFocus * vec2(.5 * aspect(), .5); }
`;

/** The look pass: p runs from -0.5 to 0.5 up the frame, and across it in proportion. */
export const LOOK_MAIN = `
void main() {
  vec2 p = (gl_FragCoord.xy - .5 * uRes) / uRes.y;
  outColor = storeLinear(max(scene(p), 0.));
}`;

/** An effect's fx(uv) reads the picture so far, and a blurred copy when it asks for one; these helpers besides. */
export const EFFECT_PRELUDE = `
uniform sampler2D uSource;
uniform sampler2D uBlur;
uniform float uA, uB;        // the effect's two settings, 0..1
uniform vec4 uModes;         // its mode choices: the first mode's option in x, the second's in y

// The design's centre in the frame's units (x scaled by the aspect), as the looks have it.
vec2 focus() { return uFocus * vec2(.5 * aspect(), .5); }
// How far the first colour is a light paper ground rather than a dark one, 0..1.
float paperGround() { return smoothstep(.62, .88, uCols[0].x); }
// The palette's darkest and lightest colours by OKLab lightness, in sRGB: the inks and papers of print effects.
vec3 paletteDark() {
  vec3 c = uCols[0];
  for (int i = 1; i < 6; i++) { if (float(i) >= uCount) break; if (uCols[i].x < c.x) c = uCols[i]; }
  return linearToSrgb(oklabToLinear(c));
}
vec3 paletteLight() {
  vec3 c = uCols[0];
  for (int i = 1; i < 6; i++) { if (float(i) >= uCount) break; if (uCols[i].x > c.x) c = uCols[i]; }
  return linearToSrgb(oklabToLinear(c));
}
// Which of n equal steps of the loop this moment is in, 0..n-1, for motion that jumps (a film's weave, a press's
// beat). The end of the loop is its start again: a GPU's uPhase / TAU at 2pi can come out a hair under 1, so the
// step is nudged a thousandth of itself.
float loopStep(float n) { return mod(floor(uPhase / TAU * n + .001), n); }
// How bright an sRGB colour looks (Rec. 601 weights, as print screens use).
float brightness(vec3 c) { return dot(c, vec3(.299, .587, .114)); }
// A hairline, in frame heights: one pixel of a 1080-line frame, and never less than a pixel, so a line keeps its
// weight in a larger export.
float hairline() { return max(1. / uRes.y, 1. / 1080.); }
// Bayer's ordered-dither matrix, 0..63/64, from its textbook definition: the 2x2 matrix [0 2; 3 1], and each
// doubling M2n(p) = 4 Mn(p mod n) + M2(p div n), so a cell's finest bits weigh most.
float bayer2(vec2 p) { p = mod(floor(p), 2.); return 2. * abs(p.x - p.y) + p.y; }
float bayer8(vec2 p) { p = floor(p); return (16. * bayer2(p) + 4. * bayer2(p * .5) + bayer2(p * .25)) / 64.; }
`;

/** Linear effects (glass, light, material, lens) work on light, before the tone pass. */
export const EFFECT_LINEAR_IO = `
vec3 source(vec2 uv) { return loadLinear(texture(uSource, uv)); }
#ifdef BLUR_LIGHT
vec3 blurred(vec2 uv) { return vec3(loadLight16(texture(uBlur, uv)) * 4.); } // its light alone, up to 4
#else
vec3 blurred(vec2 uv) { return loadLinear(texture(uBlur, uv)); }
#endif
`;
export const EFFECT_LINEAR_MAIN = `
void main() { outColor = storeLinear(fx(gl_FragCoord.xy / uRes)); }`;

/** Display effects (print and screen) work on the finished sRGB picture, after the tone pass. */
export const EFFECT_DISPLAY_IO = `
vec3 source(vec2 uv) { return texture(uSource, uv).rgb; }
#ifdef BLUR_LIGHT
vec3 blurred(vec2 uv) { return vec3(loadLight16(texture(uBlur, uv))); } // its brightness alone
#else
vec3 blurred(vec2 uv) { return texture(uBlur, uv).rgb; }
#endif
`;
export const EFFECT_DISPLAY_MAIN = `
void main() { outColor = storeDisplay(fx(gl_FragCoord.xy / uRes)); }`;

/** The tone pass: linear light to sRGB. Light above 1 burns towards white, as a bright source does. */
export const TONE = `
uniform sampler2D uSource;
vec3 burn(vec3 c) {
  float peak = max(c.r, max(c.g, c.b));
  return peak > 1. ? mix(c / peak, vec3(1.), 1. - exp(-(peak - 1.) * 1.3)) : c;
}
void main() {
  vec3 c = max(loadLinear(texture(uSource, gl_FragCoord.xy / uRes)), 0.);
  outColor = storeDisplay(linearToSrgb(burn(c)));
}`;

/** Twice the size down to the frame: each output pixel is the mean of its 2x2 block, in linear light. */
export const RESOLVE = `
uniform sampler2D uSource;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy) * 2;
  vec3 c = loadLinear(texelFetch(uSource, p, 0)) + loadLinear(texelFetch(uSource, p + ivec2(1, 0), 0))
    + loadLinear(texelFetch(uSource, p + ivec2(0, 1), 0)) + loadLinear(texelFetch(uSource, p + ivec2(1, 1), 0));
  outColor = storeLinear(c * .25);
}`;

/**
 * Mirror: the finished picture turned over, effects, dither and all, so a mirrored pair meets exactly. It reads
 * the finished picture from an 8-bit target, already dithered as the canvas would show it, and moves its pixels
 * as they are: not filtered (a filtered read at texel centres still came out a step or two darker on an Intel
 * GPU) and not dithered again, so the dither turns over with the picture.
 */
export const FLIP = `
uniform sampler2D uSource;
uniform vec2 uMirror;        // 1 on the axes that turn over
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), last = ivec2(uRes) - 1;
  if (uMirror.x > .5) p.x = last.x - p.x;
  if (uMirror.y > .5) p.y = last.y - p.y;
  outColor = vec4(texelFetch(uSource, p, 0).rgb, 1.);
}`;

// The blur pyramid, for effects that glow or frost: halve the picture level by level with a 13-tap filter,
// then climb back up with a 3x3 tent, blending each level with the one below by uRadius. A soft threshold on
// the first step keeps only light above it (bloom). Values are capped so one hot pixel can't flood a level.
// A display effect's blur (DISPLAY_PICTURE) reads and keeps the sRGB picture as it is: only linear light is
// stored as a square root in 8 bits. A blur read only for its light (BLUR_LIGHT, without float targets) takes the
// picture's light on the first step down (brightness on the sRGB picture, luminance on light, kept up to 4) and
// keeps that light in 16 bits at every level.
const PICTURE_IO = `
#ifdef DISPLAY_PICTURE
vec3 loadPicture(vec4 t) { return t.rgb; }
vec4 storePicture(vec3 c) { return vec4(c, 1.); }
#else
vec3 loadPicture(vec4 t) { return loadLinear(t); }
vec4 storePicture(vec3 c) { return storeLinear(c); }
#endif
#ifdef BLUR_LIGHT
uniform float uFromPicture;  // 1 on the first step down, which reads the picture itself
#ifdef DISPLAY_PICTURE
float lightOf(vec3 c) { return dot(c, vec3(.299, .587, .114)); }
const float LIGHT_RANGE = 1.;
#else
float lightOf(vec3 c) { return luma(c); }
const float LIGHT_RANGE = 4.;
#endif
vec3 loadLevel(vec4 t) { return vec3(loadLight16(t) * LIGHT_RANGE); }
vec4 storeLevel(vec3 c) { return storeLight16(c.r / LIGHT_RANGE); }
vec3 loadInput(vec4 t) { return uFromPicture > .5 ? vec3(lightOf(loadPicture(t))) : loadLevel(t); }
#else
vec3 loadLevel(vec4 t) { return loadPicture(t); }
vec4 storeLevel(vec3 c) { return storePicture(c); }
vec3 loadInput(vec4 t) { return loadPicture(t); }
#endif
`;

export const BLUR_DOWN = PICTURE_IO + `
uniform sampler2D uSource;
uniform vec2 uTexel;         // one texel of the level read
uniform float uThreshold;    // 0: everything
vec3 tap(vec2 uv) { return loadInput(texture(uSource, uv)); }
void main() {
  vec2 uv = gl_FragCoord.xy / uRes, t = uTexel;
  vec3 c = tap(uv) * .125
    + (tap(uv + t * vec2(-2, 2)) + tap(uv + t * vec2(2, 2)) + tap(uv + t * vec2(-2, -2)) + tap(uv + t * vec2(2, -2))) * .03125
    + (tap(uv + t * vec2(0, 2)) + tap(uv + t * vec2(-2, 0)) + tap(uv + t * vec2(2, 0)) + tap(uv + t * vec2(0, -2))) * .0625
    + (tap(uv + t * vec2(-1, 1)) + tap(uv + t * vec2(1, 1)) + tap(uv + t * vec2(-1, -1)) + tap(uv + t * vec2(1, -1))) * .125;
  if (uThreshold > 0.) {
    float bright = max(c.r, max(c.g, c.b)), knee = uThreshold * .5;
    float soft = clamp(bright - uThreshold + knee, 0., 2. * knee);
    soft = soft * soft / (4. * knee + 1e-4);
    c *= max(soft, bright - uThreshold) / max(bright, 1e-4);
  }
  outColor = storeLevel(min(c, vec3(64.)));
}`;

export const BLUR_UP = PICTURE_IO + `
uniform sampler2D uSource;   // the smaller level, already blurred
uniform sampler2D uLevel;    // this level, from the way down
uniform vec2 uTexel;
uniform float uRadius;       // 0: this level only .. 1: all of the smaller one
vec3 tap(vec2 uv) { return loadLevel(texture(uSource, uv)); }
void main() {
  vec2 uv = gl_FragCoord.xy / uRes, t = uTexel;
  vec3 s = tap(uv) * 4.
    + (tap(uv + vec2(t.x, 0)) + tap(uv - vec2(t.x, 0)) + tap(uv + vec2(0, t.y)) + tap(uv - vec2(0, t.y))) * 2.
    + tap(uv + t) + tap(uv - t) + tap(uv + vec2(t.x, -t.y)) + tap(uv + vec2(-t.x, t.y));
  outColor = storeLevel(mix(loadLevel(texture(uLevel, uv)), s / 16., uRadius));
}`;

/** A fragment shader's full source: the version, compile-time switches, the prelude and the body. */
export function fragment(body: string, defines: readonly string[] = []) {
  return ["#version 300 es", ...defines.map((define) => `#define ${define}`), PRELUDE, body].join("\n");
}
