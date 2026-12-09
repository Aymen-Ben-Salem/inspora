import type { Rgb } from "../engine/colour";
import { choice, type Effect, num } from "../engine/effect";
import { blur3 as blurSurface } from "../engine/gpu/passes";
import { blur, blur3, smooth, toned } from "../engine/grid";
import { averagedMain } from "../engine/helpers/averaged";
import { FIELDS_GLSL } from "../engine/helpers/fields";
import { groundModel } from "../engine/helpers/ground";
import { readGrid } from "../engine/helpers/read";
import { fieldEAOf } from "../engine/helpers/tone-ea";

// Letterpress: the picture pressed into thick paper as a plate of up to three depths, lit from one side so the walls
// of the impression catch the light and the paper's tooth shows; bare (blind), inked, or stamped in foil or holographic
// film that mirrors a room's light. Ported from his `drawPress` as his Nov 29 fix left it (effects.js at dd71277): an
// edge-aware tone, and a subject alone on a plain ground pressed whole while the ground stays blank. His loops over
// every pixel are GPU passes: the plate cut from a coarse field, its walls from the plate blurred at half size.

/** The depths' levels on the plate's field, by the number of steps: the ink cuts at mid grey, more steps sink the deep tones further and press the light ones blind. */
const CUTS = [[0.5], [0.5, 0.74], [0.3, 0.5, 0.74]];

/** How deep each cell is pressed, 0..1, on a grid of the picture: the dark tones in, a subject alone on a plain ground pressed whole. */
export function plateField(grid: Uint8Array, cols: number, rows: number, contrast: number, light: number, invert: boolean): Float32Array {
  const T0 = toned(fieldEAOf(grid, cols, rows), contrast, light), c0 = T0.map((v) => (invert ? v : 1 - v)); // ink where the picture is dark
  const { k, distance } = groundModel(T0, cols, rows);
  let kk = k;
  if (distance && kk > 0) {
    let far = 0;
    for (const d of distance) if (d > 0.45) far++;
    kk *= smooth(0.17, 0.135, far / distance.length); // a subject alone on its ground, not a portrait filling the frame
  }
  if (distance && kk > 0) {
    // the ground blank, the whole subject pressed at the middle depth at least
    const M = blur3(distance.map((d) => smooth(0.15, 0.35, d)), cols, rows, 1);
    for (let i = 0; i < c0.length; i++) c0[i] += (M[i] * Math.max(c0[i], 0.72) - c0[i]) * kk;
  }
  return blur(blur(c0, cols, rows, 1), cols, rows, 1);
}

/** How the plate is cut at a pixel of the full render: its depth (the steps it passes, as a share) and its ink (past mid grey). */
const PLATE_GLSL = `
uniform sampler2D u_field;
uniform vec3 u_cuts;
uniform int u_steps;
uniform vec2 u_full;
${FIELDS_GLSL}
// depth and ink at a pixel (at: its index in the full render), as his isoAt cuts: the share of the pixel past each cut
vec2 plateAt(vec2 at) {
  vec2 s = vec2(textureSize(u_field, 0)) / u_full;
  vec4 v, gx, gy;
  fieldsSlope(u_field, (at + 0.5) * s, v, gx, gy);
  float g = length(vec2(gx.x, gy.x) * s), depth = cutAt(v.x, g, u_cuts.x);
  if (u_steps > 1) depth += cutAt(v.x, g, u_cuts.y);
  if (u_steps > 2) depth += cutAt(v.x, g, u_cuts.z);
  return vec2(depth / float(u_steps), cutAt(v.x, g, 0.5));
}
`;

// The plate at half the full render's size: each texel the mean of the four pixels it covers (clamped at the edges).
const PLATE = `
${PLATE_GLSL}
void main() {
  vec2 last = u_full - 1.0, a = floor(gl_FragCoord.xy) * 2.0, b = min(a + 1.0, last);
  o_col = vec4((plateAt(a).x + plateAt(vec2(b.x, a.y)).x + plateAt(vec2(a.x, b.y)).x + plateAt(b).x) / 4.0, 0.0, 0.0, 1.0);
}`;

const PRESS = `
${PLATE_GLSL}
uniform sampler2D u_wall; // the plate blurred, at half size
uniform int u_mode; // 0 blind, 1 ink, 2 foil, 3 holo foil
uniform int u_seed;
uniform float u_unit; // the full render's height / 1350
uniform vec2 u_light; // toward the light across the sheet, scaled for its height above it
uniform vec2 u_dir; // the light's direction across the sheet
uniform float u_slope; // the wall's slope a unit of plate a pixel
uniform float u_toothHeight;
uniform float u_reach; // half the span of the sheet's reflection, in pixels
uniform vec3 u_paper; // linear
uniform vec3 u_ink; // linear
uniform vec3 u_metal[6]; // the foil's tones: deep, mid, its colour, bright, near white
// value noise on the ghash lattice, triangular values (the sum of two), joined by smoothsteps
float tri(ivec2 i, int k) { return 0.5 * (ghash(i.x, i.y, k) + ghash(i.x, i.y, k + 1)); }
float valueAt(vec2 p, int k) {
  vec2 fl = floor(p), f = p - fl, s = f * f * (3.0 - 2.0 * f);
  ivec2 i = ivec2(fl);
  return mix(mix(tri(i, k), tri(i + ivec2(1, 0), k), s.x), mix(tri(i + ivec2(0, 1), k), tri(i + ivec2(1, 1), k), s.x), s.y);
}
// the paper's tooth, 0..255 about 127.5: fine fibres and a slower cloud, laid out in units of the frame's height. A grain
// finer than a pixel is that pixel's mean in his canvas, so it shrinks as its cells do (the mean of n cells varies
// 1/sqrt(n) as much)
float tooth(vec2 at) {
  vec2 p = at + 0.5;
  float fine = 1.6 * u_unit, cloud = 7.0 * u_unit;
  return 127.5 + 127.5 * (min(1.0, fine) * (valueAt(p / fine, u_seed * 4) - 0.5) + min(1.0, cloud) * (valueAt(p / cloud, u_seed * 4 + 2) - 0.5));
}
float wallAt(vec2 at) { return bilin(u_wall, (at + 0.5) * 0.5).r; }
float lin2srgb(float v) { return v <= 0.0031308 ? 12.92 * v : 1.055 * pow(v, 1.0 / 2.4) - 0.055; }
vec3 shade(vec2 at) {
  vec2 pa = plateAt(at);
  float p = pa.x, ac = pa.y, tq = u_toothHeight * (1.0 - 0.65 * p); // the plate flattens the tooth it presses
  vec2 lastPx = u_full - 1.0;
  vec2 l = vec2(max(at.x - 1.0, 0.0), at.y), r = vec2(min(at.x + 1.0, lastPx.x), at.y);
  vec2 up = vec2(at.x, max(at.y - 1.0, 0.0)), dn = vec2(at.x, min(at.y + 1.0, lastPx.y));
  // the height falls into the plate; the tooth rides on it
  float bx = (wallAt(l) - wallAt(r)) * u_slope, by = (wallAt(up) - wallAt(dn)) * u_slope;
  float gx = bx + (tooth(r) - tooth(l)) * tq, gy = by + (tooth(dn) - tooth(up)) * tq;
  float il = inversesqrt(gx * gx + gy * gy + 1.0), nx = -gx * il, ny = -gy * il;
  float lam = (nx * u_light.x + ny * u_light.y + il) * 0.78 + 0.22; // 1 on the flat sheet
  vec3 c = u_paper * lam;
  if (ac > 0.002) {
    if (u_mode >= 2) {
      // a mirror shows its room: a wide soft window of light across the sheet, a narrow second one, dark between
      float q = (floor(at.x * u_dir.x + at.y * u_dir.y + u_reach) - u_reach) / u_reach;
      float wide = (q - 0.12) / 0.2, narrow = (q + 0.5) / 0.1;
      float env = 0.22 + 0.66 * exp(-wide * wide) + 0.34 * exp(-narrow * narrow) - 0.12 * q + 0.05 * sin((at.x - at.y) / (u_full.y * 0.16));
      float sw = -(bx * u_dir.x + by * u_dir.y) * il, sl = nx * u_dir.x + ny * u_dir.y, glint = sw > 0.0 ? sw * sw * 2.2 : 0.0; // the wall toward the light brightens, with a glint
      float tt = clamp((env + 2.2 * sw + 0.9 * (sl - sw)) * 4.0, 0.0, 4.99);
      int i = int(tt);
      float f = tt - float(i);
      vec3 m0 = i == 0 ? u_metal[0] : i == 1 ? u_metal[1] : i == 2 ? u_metal[2] : i == 3 ? u_metal[3] : u_metal[4];
      vec3 m1 = i == 0 ? u_metal[1] : i == 1 ? u_metal[2] : i == 2 ? u_metal[3] : i == 3 ? u_metal[4] : u_metal[5];
      vec3 foil = mix(m0, m1, f) + glint;
      if (u_mode == 3) { // the film is brightest where the silver is
        float h = env * 1.7 - (bx * 2.4 - by * 1.6) * il + (at.x + at.y) / (u_full.y * 0.7);
        h = floor(fract(h) * 1024.0) / 1024.0;
        vec3 rainbow = 0.55 + 0.45 * cos(6.2832 * (h - vec3(0.0, 1.0, 2.0) / 3.0));
        foil = foil * 0.5 + 0.5 * rainbow * (0.5 + foil);
      }
      c = mix(c, foil, ac);
    } else if (u_mode == 1) c = mix(c, u_ink * lam, ac * (0.93 + 0.0004 * (tooth(at) - 128.0))); // thinner in the tooth's valleys
    else c *= 1.0 - 0.1 * ac; // blind: the pressed paper a shade deeper
  }
  c = clamp(c, 0.0, 1.0);
  return vec3(lin2srgb(c.r), lin2srgb(c.g), lin2srgb(c.b));
}
${averagedMain("shade")}`;

const MODES: Readonly<Record<string, number>> = { blind: 0, ink: 1, foil: 2, holo: 3 };
const HOLO_SILVER: Rgb = [0xc9, 0xcc, 0xd1];

/** An sRGB value 0..255 in linear light. */
const lin = (v: number) => {
  v /= 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};

/** The foil's six tones from its colour (linear): a deep shadow that runs warm for a coloured metal, a mid, its colour, bright and near white. */
export function metalTones(ink: Rgb): number[] {
  const warm = (Math.max(...ink) - Math.min(...ink)) / 255, deep = [0.26 + 0.1 * warm, 0.26 - 0.04 * warm, 0.26 - 0.13 * warm];
  return [0, 0.5, 1, 1.5, 2, 2].flatMap((k) => ink.map((v, o) => (k === 0 ? lin(v) * deep[o] : Math.min(1, k <= 1 ? lin(v) * k : lin(v) + (1 - lin(v)) * (k - 1) * 0.6))));
}

const letterpress: Effect = {
  shaders: [PLATE, PRESS],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values, colours, tone } = input, mode = choice(values, "mode");
    const rows = Math.max(20, Math.round(num(values, "detail"))), cols = Math.max(8, Math.round((rows * W) / H)), steps = Math.round(num(values, "levels"));
    const field = gpu.upload(cols, rows, "r32f", plateField(readGrid(gpu, input.source, cols, rows), cols, rows, tone.contrast, tone.light, tone.invert));
    const cuts = CUTS[steps - 1], plateUniforms = { u_field: field, u_cuts: [cuts[0], cuts[1] ?? 0, cuts[2] ?? 0], u_steps: steps, u_full: [W, H] };
    // the walls: the plate blurred at half size
    const plate = gpu.target(Math.ceil(W / 2), Math.ceil(H / 2), gpu.floatOne);
    gpu.draw(PLATE, plate, plateUniforms);
    const rb = Math.max(1, Math.round(H * (0.0008 + 0.005 * num(values, "soft")))), wall = blurSurface(gpu, plate, Math.max(1, Math.round(rb / 2)));
    gpu.release(plate);
    // light from the Light angle (0 the right, 90 the top), about 35° above the sheet
    const a = (num(values, "angle") * Math.PI) / 180, lx = Math.cos(a), ly = -Math.sin(a), cot = Math.cos(0.62) / Math.sin(0.62), u = H / 1350;
    const ink = mode === "holo" ? HOLO_SILVER : colours.ink, out = gpu.target(input.size.width, input.size.height);
    gpu.draw(PRESS, out, {
      ...plateUniforms,
      u_wall: wall,
      u_mode: MODES[mode] ?? 2,
      u_seed: input.seed * 7 + 11,
      u_unit: u,
      u_light: [lx * cot, ly * cot],
      u_dir: [lx, ly],
      u_slope: (num(values, "depth") * (mode === "blind" ? 19 : 9) * u) / rb,
      u_toothHeight: (0.9 * u) / 255,
      u_reach: Math.ceil(Math.abs(lx) * W + Math.abs(ly) * H) + 2,
      u_paper: colours.paper.map(lin),
      u_ink: ink.map(lin),
      u_metal: metalTones(ink),
    });
    gpu.release(field, wall);
    return out;
  },
};

export default letterpress;
