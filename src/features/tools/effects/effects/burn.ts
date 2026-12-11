import { choice, type Effect, num } from "../engine/effect";
import type { Surface } from "../engine/gpu/gpu";
import { boxBlur } from "../engine/gpu/passes";
import { averagedMain } from "../engine/helpers/averaged";
import { bandPick } from "../engine/helpers/band";
import { subjectOf } from "../engine/helpers/subject";
import { TONED_SHADERS, tonedPicture } from "../engine/helpers/toned";
import { mulberry32, valueNoise } from "../engine/random";

// Burn: the picture catching fire. A ragged front crosses it from a side or a corner; behind it the picture is gone to
// the backdrop, before it the picture scorches brown, then chars, mottled; an ember rim flickers along the front and
// lights the air near it; sparks and ash rise off the burnt side on a curling wind. Place › Auto starts the fire from
// the side or corner with the least subject, as deep as the gap there allows; on a busy photo it keeps From and eases
// toward Position. Ported from his `drawBurn` with its Nov 29 fix (effects.js at dd71277), kept as it is. His front was
// a field on a 2-pixel grid read between its points; ours is the same field read at each pixel. The CPU plays his random
// sequence out into the sparks and the ash; the GPU draws the rest and lays them on.

const WRAP = 1024;

/** The way the fire travels from each place it can start. */
const FROM: Record<string, readonly [number, number]> = { corner: [-0.8, -1], bottom: [0, -1], top: [0, 1], left: [1, 0], right: [-1, 0] };

export type Fire = {
  /** The way the front travels, a unit vector in the frame's pixels. */
  ux: number;
  uy: number;
  /** Where the frame starts along it, and how far it runs. */
  p0: number;
  span: number;
  /** How far along it the front has come, pixels. */
  cut: number;
  /** The noise's offsets, from the seed. */
  ox: number;
  oy: number;
};

/** The front's field at a pixel: above 0, burnt; below, how far ahead of the front, less its raggedness. */
export function fireAt(fire: Fire, edge: number, H: number, X: number, Y: number): number {
  const f1 = 2.2 / H, { ox, oy } = fire;
  const g = valueNoise(X * f1 + ox, Y * f1 + oy) * 0.5 + valueNoise(X * f1 * 3.1 + oy, Y * f1 * 3.1 + ox) * 0.28 + valueNoise(X * f1 * 9.7 + 17, Y * f1 * 9.7 + 31) * 0.14 + valueNoise(X * f1 * 31 + 5, Y * f1 * 31 + 9) * 0.08;
  return fire.cut - (X * fire.ux + Y * fire.uy - fire.p0) - (g - 0.5) * edge * H * 0.55;
}

/** The fire from a direction (as FROM gives them) and how deep it has burnt, 0..1, with the noise's offsets from the sequence. */
export function fireOf(dir: readonly [number, number], depth: number, W: number, H: number, random: () => number): Fire {
  const ox = random() * 90, oy = random() * 90, l = Math.hypot(dir[0] * W, dir[1] * H), ux = (dir[0] * W) / l, uy = (dir[1] * H) / l;
  const ends = [0, W * ux, H * uy, W * ux + H * uy], p0 = Math.min(...ends), span = Math.max(...ends) - p0;
  return { ux, uy, p0, span, cut: depth * span, ox, oy };
}

export type Embers = {
  /** Sparks: two ends, a width, an opacity and a colour each, 9 floats (gpu.marks strokes). */
  sparks: Float32Array;
  /** Ash: its rectangle (centre, width, height), opacity, and the pixel its colour is read at, then its grey: 9 floats. */
  ash: Float32Array;
};

/** The sparks and ash, from his random sequence and in his order: picked near the front on the burnt side, carried up and away. */
export function embersOf(fire: Fire, values: { edge: number; ash: number }, W: number, H: number, random: () => number): Embers {
  const { edge } = values, cnt = Math.round(values.ash * 3200 * (W / H)), u = H / 1000, reach = fire.span * 0.3, rw = H * 0.0045 + 0.6;
  const sparks: number[] = [], ash: number[] = [];
  for (let i = 0; i < cnt * 3 && sparks.length / 9 + ash.length / 9 < cnt; i++) {
    const X = random() * W, Y = random() * H, v = fireAt(fire, edge, H, X, Y);
    if (v < -rw || v > reach || random() > Math.exp(-Math.max(0, v) / (reach * 0.3))) continue;
    const fl = Math.min(1, Math.max(0, v) / reach), wind = (valueNoise((X / H) * 3 + fire.ox, (Y / H) * 3 + fire.oy) - 0.5) * 2, lift = H * (0.01 + 0.12 * random() ** 2) * (0.3 + fl);
    const px = X + wind * H * 0.04 * (0.3 + fl) - fire.ux * lift * 0.4, py = Y - lift * 0.8 - fire.uy * lift * 0.3;
    if (random() < 0.45) {
      const z = u * (0.8 + 2.4 * random() ** 2), a = 0.5 + 0.5 * random(), tail = z * (0.4 + 2.2 * a * a), hot = a > 0.8;
      sparks.push(px, py, px - wind * tail * 0.5 + fire.ux * tail * 0.3, py + tail, z, Math.round((hot ? a : a * 0.85) * 100) / 100, 255, hot ? 214 : (110 + 80 * a) | 0, hot ? 150 : 40);
    } else {
      const grey = 40 + 60 * random(), z = u * (0.8 + 2 * random() ** 2), a = 0.35 + 0.5 * random();
      ash.push(px, py - z * 0.15, z, z * 0.7, Math.round(a * 100) / 100, Math.min(W - 1, Math.max(0, X | 0)), Math.min(H - 1, Math.max(0, Y | 0)), grey, 0);
    }
  }
  return { sparks: Float32Array.from(sparks), ash: Float32Array.from(ash) };
}

const FIELD = `
uniform vec4 u_fire;     // the way it travels, where the frame starts along it, how far the front has come
uniform vec2 u_offset;
uniform float u_edge;
uniform vec2 u_full;
float N(float x, float y) { return vnoise(u_noise, vec2(x, y)); }
float fireAt(vec2 P) {
  float f1 = 2.2 / u_full.y, ox = u_offset.x, oy = u_offset.y;
  float g = N(P.x * f1 + ox, P.y * f1 + oy) * 0.5 + N(P.x * f1 * 3.1 + oy, P.y * f1 * 3.1 + ox) * 0.28 + N(P.x * f1 * 9.7 + 17.0, P.y * f1 * 9.7 + 31.0) * 0.14 + N(P.x * f1 * 31.0 + 5.0, P.y * f1 * 31.0 + 9.0) * 0.08;
  return u_fire.w - (P.x * u_fire.x + P.y * u_fire.y - u_fire.z) - (g - 0.5) * u_edge * u_full.y * 0.55;
}
// the ember rim's light at a pixel, on the front, flickering
vec3 rim(vec2 P, float v, float rw, float ember) {
  if (ember <= 0.0 || v <= -rw * 3.0 || v >= rw * 4.0) return vec3(0.0);
  float nh = 160.0 / u_full.y, e = exp(-pow((v - rw * 0.4) / rw, 2.0)) * ember * (0.55 + 0.9 * N(P.x * nh * 11.0 + 9.0, P.y * nh * 11.0 + 3.0));
  if (e <= 0.004) return vec3(0.0);
  float hot = clamp(e * 1.3, 0.0, 1.0);
  return vec3(255.0 * e * 1.5, (70.0 + 170.0 * hot * hot) * e * 1.3, (8.0 + 160.0 * pow(hot, 4.0)) * e);
}`;

// The ember rim's light summed over each 4 × 4 block of pixels, a sixteenth of it, for the haze
const EMBER = `
uniform sampler2D u_noise;
uniform float u_ember;
uniform vec2 u_code;
${FIELD}
void main() {
  ivec2 b = ivec2(gl_FragCoord.xy) * 4;
  float rw = u_full.y * 0.0045 + 0.6;
  vec3 sum = vec3(0.0);
  for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) {
    vec2 P = vec2(b + ivec2(i, j));
    sum += P.x < u_full.x && P.y < u_full.y ? rim(P, fireAt(P), rw, u_ember) : vec3(0.0);
  }
  o_col = vec4(sum / 16.0 * u_code.x + u_code.y, 1.0);
}`;

// The haze as the canvas held it: the blurred light, red and green lifted, in bytes
const HAZE = `
uniform sampler2D u_light;
uniform vec2 u_code;
void main() { o_col = vec4(roundEven(clamp((texelFetch(u_light, ivec2(gl_FragCoord.xy), 0).rgb - u_code.y) / u_code.x * vec3(2.2, 1.6, 1.0), 0.0, 255.0)) / 255.0, 1.0); }`;

// One pixel of the full render: gone to the backdrop behind the front, scorched and charred ahead of it, the rim on
// it, then the haze screened over
const BURN = `
uniform sampler2D u_noise;
uniform sampler2D u_pic;
uniform sampler2D u_haze;
uniform bool u_hazy;
uniform vec3 u_paper;
uniform float u_char;
uniform float u_ember;
${FIELD}
vec3 shade(vec2 at) {
  ivec2 Pi = clamp(ivec2(floor(at + 0.5)), ivec2(0), ivec2(u_full) - 1);
  vec2 P = vec2(Pi);
  float H = u_full.y, v = fireAt(P), cw = H * (0.015 + 0.11 * u_char), rw = H * 0.0045 + 0.6, nh = 160.0 / H;
  vec3 c = texelFetch(u_pic, Pi, 0).rgb * 255.0;
  if (v > rw * 2.0) c = u_paper;
  else if (v > -cw) {
    float t = clamp(1.0 + v / cw, 0.0, 1.0), t2 = t * t, cr = 0.5 + N(P.x * nh * 7.0 + 50.0, P.y * nh * 7.0 + 80.0) * 0.6; // scorched brown, then char, mottled
    c *= vec3((1.0 - 0.1 * t) * (1.0 - 0.45 * t2), (1.0 - 0.32 * t) * (1.0 - 0.5 * t2), (1.0 - 0.6 * t) * (1.0 - 0.55 * t2));
    c = mix(c, vec3(34.0, 20.0, 13.0) * cr, smooth01(0.5, 1.0, t) * min(1.0, cr + 0.3));
    if (v > 0.0) c = mix(c, u_paper, smooth01(0.0, rw * 2.0, v));
  }
  c = roundEven(clamp(c + rim(P, v, rw, u_ember), 0.0, 255.0));
  if (u_hazy) {
    vec3 h = texture(u_haze, (P + 0.5) / u_full).rgb * 255.0;
    c = c + h - c * h / 255.0;
  }
  return c / 255.0;
}
${averagedMain("shade")}`;

// The colour each piece of ash is read at
const ASH = `
uniform sampler2D u_pic;
uniform sampler2D u_from;
void main() { o_col = vec4(texelFetch(u_pic, ivec2(texelFetch(u_from, ivec2(gl_FragCoord.xy), 0).rg), 0).rgb, 1.0); }`;

const burnEffect: Effect = {
  shaders: [EMBER, HAZE, BURN, ASH, ...TONED_SHADERS],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values, colours } = input;
    const edge = num(values, "edge"), char = num(values, "char"), ember = num(values, "ember");
    let dir = FROM[choice(values, "from")] ?? FROM.corner, at = num(values, "at");
    if (choice(values, "aim") !== "point") {
      // the side or corner with the least subject, the burn as deep as the gap there allows (a fifth to two fifths)
      const S = subjectOf(gpu, input.source, input.full);
      const V = [dir, [-0.8, -1], [0.8, -1], [-0.8, 1], [0.8, 1], [0, -1], [0, 1], [1, 0], [-1, 0]].map(([a, b]) => {
        const l = Math.hypot(a * W, b * H);
        return [(a * W) / l, (b * H) / l] as const;
      });
      const p = bandPick(S, W, H, V, 0.2, 0.42, (H * (0.03 + 0.11 * char) + edge * H * 0.2) / Math.hypot(W, H));
      if (S.conf > 0.3) {
        dir = [V[p.i][0] / W, V[p.i][1] / H];
        at = 1 - p.w;
      } else at += (1 - p.w - at) * S.conf;
    }
    const random = mulberry32(input.seed * 71 + 3), fire = fireOf(dir, 1 - at, W, H, random);
    const field = { u_fire: [fire.ux, fire.uy, fire.p0, fire.cut], u_offset: [fire.ox, fire.oy], u_edge: edge, u_full: [W, H], u_noise: gpu.noise };
    const pic = tonedPicture(gpu, input, W, H);
    let haze: Surface | null = null;
    if (ember > 0) {
      // the ember haze: the rim's light on a grid of 4-pixel blocks, blurred wide, to be screened over
      const code = gpu.float === "rgba8" ? [1 / 600, 0] : [1, 0], ew = Math.ceil(W / 4), eh = Math.ceil(H / 4), light = gpu.target(ew, eh, gpu.float);
      gpu.draw(EMBER, light, { ...field, u_ember: ember, u_code: code });
      const soft = boxBlur(gpu, light, Math.max(1, Math.round((H * 0.01) / 4)), 3);
      gpu.release(light);
      haze = gpu.target(ew, eh);
      gpu.draw(HAZE, haze, { u_light: soft, u_code: code });
      gpu.release(soft);
    }
    const out = gpu.target(input.size.width, input.size.height);
    gpu.draw(BURN, out, { ...field, u_pic: pic, u_haze: haze ?? pic, u_hazy: haze !== null, u_paper: colours.paper, u_char: char, u_ember: ember });
    gpu.release(haze);
    const { sparks, ash } = embersOf(fire, { edge, ash: num(values, "ash") }, W, H, random), kx = input.size.width / W, ky = input.size.height / H;
    const pieces = ash.length / 9;
    if (pieces) {
      const rows = Math.ceil(pieces / WRAP), at4 = new Float32Array(WRAP * rows * 4);
      for (let i = 0; i < pieces; i++) at4.set([ash[i * 9 + 5], ash[i * 9 + 6]], i * 4);
      const from = gpu.upload(WRAP, rows, "rgba32f", at4), read = gpu.target(WRAP, rows);
      gpu.draw(ASH, read, { u_pic: pic, u_from: from });
      const rgb = gpu.read(read) as Uint8Array, laid = new Float32Array(pieces * 9);
      gpu.release(from, read);
      for (let i = 0; i < pieces; i++) {
        const a = i * 9, grey = ash[a + 7];
        laid.set([ash[a] * kx, ash[a + 1] * ky, ash[a + 2] * ky, ash[a + 3] * ky, 0, ash[a + 4], (rgb[i * 4] * 0.25 + grey) | 0, (rgb[i * 4 + 1] * 0.2 + grey * 0.92) | 0, (rgb[i * 4 + 2] * 0.18 + grey * 0.85) | 0], a);
      }
      gpu.marks(out, "rects", laid);
    }
    gpu.release(pic);
    if (sparks.length) {
      for (let i = 0; i < sparks.length; i += 9) {
        sparks[i] *= kx;
        sparks[i + 1] *= ky;
        sparks[i + 2] *= kx;
        sparks[i + 3] *= ky;
        sparks[i + 4] *= ky;
      }
      gpu.marks(out, "strokes", sparks, "add");
    }
    return out;
  },
};

export default burnEffect;
