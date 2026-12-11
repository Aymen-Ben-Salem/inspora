import { choice, type Effect, type EffectInput, num } from "../engine/effect";
import type { Gpu } from "../engine/gpu/gpu";
import { blur3, smooth } from "../engine/grid";
import { averagedMain } from "../engine/helpers/averaged";
import { readGrid } from "../engine/helpers/read";
import { TONED_SHADERS, tonedPicture } from "../engine/helpers/toned";
import { mulberry32 } from "../engine/random";

// Wet plate: a 19th-century collodion photograph. Collodion saw mostly blue (Y = 0.06 R + 0.24 G + 0.70 B), so skies
// burn white and reds go dark. The tone is stretched, then mapped from the plate's own black through its mid tone to a
// creamy (tintype, ambrotype) or silver (daguerreotype) light. The lens is sharp in the middle and soft and swirling
// toward the edges (a blurred copy read at a point turned round the centre); silver grain is strongest in the mid
// tones; the hand-poured emulsion stops short of a ragged edge with flow marks along it; a daguerreotype tarnishes
// amber, magenta and blue from its edges in. Age adds scratches and spots. Ported from his `drawPlate` (effects.js at
// dd71277), drawn pixel by pixel of the full render; the scratches and spots are drawn on a canvas as his were.

/** Each plate's shadow, mid tone and light, sRGB. */
const PLATES: Readonly<Record<string, readonly (readonly [number, number, number])[]>> = {
  tintype: [[18, 17, 15], [84, 80, 70], [226, 220, 200]], // near neutral: iron under a dark varnish, creamy only in the lights
  ambrotype: [[20, 13, 9], [118, 92, 62], [240, 220, 182]],
  daguerreotype: [[30, 32, 36], [138, 142, 144], [232, 233, 228]],
};

const PLATE = `
uniform sampler2D u_pic;
uniform sampler2D u_soft;
uniform sampler2D u_lut;
uniform sampler2D u_noise;
uniform sampler2D u_marks;
uniform vec2 u_full;
uniform vec2 u_stretch; // the blue light's 1st percentile and span
uniform vec2 u_tone; // contrast, light (0..1)
uniform float u_focus;
uniform vec2 u_o; // the plate's offsets into the noise
uniform int u_hash;
uniform float u_grain;
uniform int u_dag;
uniform vec4 u_edge; // poured edge's strength, band, base, the frame's short side
uniform float u_age;
uniform vec3 u_plate;
float G(vec2 p) { return vnoise(u_noise, p); }
float edgeNoise(float t, float i) { float m = u_edge.w; return 0.7 * G(vec2(t / m * 7.0 + i * 31.0 + u_o.x, u_o.y)) + 0.3 * G(vec2(t / m * 22.0 + i * 17.0, u_o.x + 5.0)); }
vec3 tarnish(int i) { return i == 0 ? vec3(230.0, 190.0, 120.0) : i == 1 ? vec3(200.0, 120.0, 170.0) : i == 2 ? vec3(110.0, 130.0, 210.0) : vec3(70.0, 70.0, 120.0); }
vec3 plate(vec2 at) {
  float W = u_full.x, H = u_full.y, x = at.x, y = at.y, m = u_edge.w;
  vec3 px = texelFetch(u_pic, ivec2(at), 0).rgb * 255.0;
  float v = ((0.06 * px.r + 0.24 * px.g + 0.7 * px.b) / 255.0 - u_stretch.x) / u_stretch.y;
  vec2 c = u_full * 0.5, d = at - c;
  float rr = length(d) / length(c), f = smooth01(0.25, 1.0, rr) * u_focus; // the soft, swirling edge of an old portrait lens
  if (f > 0.01) {
    float a = u_focus * 0.12 * rr * rr, ca = cos(a), sa = sin(a);
    vec2 q = c + vec2(d.x * ca - d.y * sa, d.x * sa + d.y * ca);
    v += (bilin(u_soft, q / u_full * vec2(textureSize(u_soft, 0))).r - v) * min(1.0, f * 1.4);
  }
  v = clamp((v - 0.5) * u_tone.x + 0.5 + u_tone.y, 0.0, 1.0);
  v *= 1.0 - 0.35 * smooth01(0.45, 1.05, rr); // the light falls off toward the corners
  uint k = uint(int(y) * int(W) + int(x));
  float h = float((k ^ uint(u_hash)) * 2246822519u) / 4294967296.0 - 0.5, gn = G(vec2(x, y) * 0.45 + u_o) - 0.5; // silver grain, coarse and fine
  v = clamp(v + (h * 0.35 + gn) * u_grain * 4.0 * v * (1.0 - v), 0.0, 1.0);
  vec3 o = texelFetch(u_lut, ivec2(int(v * 1024.0), 0), 0).rgb * 255.0;
  if (u_dag == 1) { // tarnish, a thin film thickening toward the edges, multiplied so the picture shows through
    float e = min(min(x, W - x), min(y, H - y)) / m + (G(vec2(x, y) / m * 4.0 + u_o) - 0.5) * 0.09 + (G(vec2(x, y) / m * 13.0 + u_o.yx) - 0.5) * 0.03;
    float tf = 1.0 - smooth01(0.0, 0.1 + 0.14 * u_age, e);
    if (tf > 0.0) {
      float j = min(3.0, tf * 3.2);
      int i = min(2, int(j));
      float u = j - float(i), al = 0.75 * pow(tf, 0.7);
      vec3 a = tarnish(i), b = tarnish(i + 1);
      o *= 1.0 + ((a + (b - a) * u) / 200.0 - 1.0) * al;
    }
  } else if (u_edge.x > 0.0) { // the poured edge: emulsion stops at a ragged line, thinner and streaked near it
    float band = u_edge.y, base = u_edge.z;
    float ins = min(min(y - base - band * edgeNoise(x, 0.0), H - 1.0 - y - base - band * edgeNoise(x, 1.0)), min(x - base - band * edgeNoise(y, 2.0), W - 1.0 - x - base - band * edgeNoise(y, 3.0)));
    float cov = clamp(ins / (band * 0.15) + 0.5, 0.0, 1.0);
    float flow = (1.0 - smooth01(0.0, band * 1.6, ins)) * (G(vec2(x / m * 40.0 + u_o.x, y / m * 3.0 + u_o.y)) * 0.6 + G(vec2(x / m * 3.0 + u_o.y, y / m * 40.0 + u_o.x)) * 0.4); // streaks where the collodion ran
    o = u_plate + (o - u_plate) * cov * (1.0 - 0.55 * flow);
  }
  vec3 col = roundEven(clamp(o, 0.0, 255.0)) / 255.0;
  vec4 s = texture(u_marks, (at + 0.5) / u_full);
  return mix(col, s.rgb, s.a);
}
${averagedMain("plate")}`;

/** The plate's tone scale: 1025 colours from its shadow through its mid tone to its light, warmed or cooled. RGBA bytes. */
export function plateScale(kind: string, warm: number): Uint8Array {
  const st = PLATES[kind] ?? PLATES.tintype, wm = (warm - 0.5) * 2, lut = new Uint8Array(1025 * 4);
  for (let i = 0; i <= 1024; i++) {
    const t = i / 1024, u = t < 0.5 ? smooth(0, 0.5, t) : smooth(0.5, 1, t), a = t < 0.5 ? st[0] : st[1], b = t < 0.5 ? st[1] : st[2];
    const c = [0, 1, 2].map((j) => a[j] + (b[j] - a[j]) * u);
    lut[i * 4] = Math.round(Math.min(255, c[0] * (1 + 0.08 * wm * t)));
    lut[i * 4 + 1] = Math.round(Math.min(255, c[1] * (1 + 0.01 * wm * t)));
    lut[i * 4 + 2] = Math.round(Math.min(255, Math.max(0, c[2] * (1 - 0.1 * wm * t))));
    lut[i * 4 + 3] = 255;
  }
  return lut;
}

/** The toned blue light's 1st and 99.5th percentiles, from a grid of the picture (bytes), as its stretch: start and span. */
export function stretchOf(grid: Uint8Array, tone: EffectInput["tone"]): [number, number] {
  const lut = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const v = (i - 128) * tone.contrast + 128 + tone.light * 255;
    lut[i] = Math.round(Math.max(0, Math.min(255, tone.invert ? 255 - v : v)));
  }
  const n = grid.length / 4, hist = new Uint32Array(256);
  for (let k = 0; k < n; k++) hist[Math.min(255, ((0.06 * lut[grid[k * 4]] + 0.24 * lut[grid[k * 4 + 1]] + 0.7 * lut[grid[k * 4 + 2]]) / 255) * 255) | 0]++;
  let lo = 0, hi = 255;
  for (let c = 0; lo < 255 && (c += hist[lo]) < n * 0.01; ) lo++;
  for (let c = 0; hi > 0 && (c += hist[hi]) < n * 0.005; ) hi--;
  return [lo / 255, Math.max(0.15, (hi - lo) / 255)];
}

/** The scratches and spots of age, light and dark on clear, drawn on a canvas the full render's size, as his. */
function drawMarks(W: number, H: number, seed: number, age: number): ImageBitmap {
  const canvas = new OffscreenCanvas(W, H), g = canvas.getContext("2d");
  if (!g) throw new Error("No 2D canvas to draw the plate's scratches on.");
  const r = mulberry32(seed * 97 + 13), m = Math.min(W, H);
  r(); // the plate's offsets into the noise come first
  r();
  g.lineCap = "round";
  for (let i = 0; i < 4 + 26 * age; i++) {
    const x0 = r() * W, y0 = r() * H, a = r() * 6.283, l = m * (0.04 + 0.35 * r() ** 2);
    g.strokeStyle = `rgba(236,228,210,${0.12 + 0.3 * r() * age})`;
    g.lineWidth = Math.max(0.5, m * 0.0012 * (0.5 + r()));
    g.beginPath();
    g.moveTo(x0, y0);
    g.quadraticCurveTo(x0 + Math.cos(a) * l * 0.5 + (r() - 0.5) * l * 0.2, y0 + Math.sin(a) * l * 0.5, x0 + Math.cos(a) * l, y0 + Math.sin(a) * l);
    g.stroke();
  }
  for (let i = 0; i < 30 + 160 * age; i++) {
    const rad = m * 0.0025 * (0.3 + r() ** 3 * 4);
    g.fillStyle = r() < 0.6 ? `rgba(12,9,7,${0.3 + 0.5 * r()})` : `rgba(240,232,214,${0.2 + 0.4 * r()})`;
    g.beginPath();
    g.arc(r() * W, r() * H, rad, 0, 6.283);
    g.fill();
  }
  return canvas.transferToImageBitmap();
}

const marks = new Map<string, ImageBitmap>(); // a drag of anything but Age or Plate draws the same marks
function keptMarks(W: number, H: number, seed: number, age: number): ImageBitmap {
  const key = `${W}x${H}|${seed}|${age}`;
  let found = marks.get(key);
  if (found) marks.delete(key);
  else found = drawMarks(W, H, seed, age);
  marks.set(key, found);
  if (marks.size > 2) {
    const [oldest, old] = marks.entries().next().value!;
    old.close();
    marks.delete(oldest);
  }
  return found;
}

/** The soft copy the edges fall into: the picture's blue light (before the tone), stretched, small and blurred. */
function softCopy(gpu: Gpu, input: EffectInput, stretch: [number, number]) {
  const { width: W, height: H } = input.full, sw = Math.max(8, Math.round(W / 6)), sh = Math.max(8, Math.round(H / 6)), grid = readGrid(gpu, input.source, sw, sh);
  const Y = new Float32Array(sw * sh);
  for (let i = 0; i < Y.length; i++) Y[i] = ((0.06 * grid[i * 4] + 0.24 * grid[i * 4 + 1] + 0.7 * grid[i * 4 + 2]) / 255 - stretch[0]) / stretch[1];
  return gpu.upload(sw, sh, "r32f", blur3(Y, sw, sh, Math.max(1, Math.round(sh / 90))));
}

const wetPlate: Effect = {
  shaders: [PLATE, ...TONED_SHADERS],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values, tone, seed } = input, kind = choice(values, "kind"), age = num(values, "age");
    // the stretch from a grid no taller than 720 rows, the same for a draft and the full render
    const rows = Math.min(H, 720), stretch = stretchOf(readGrid(gpu, input.source, Math.max(1, Math.round((W * rows) / H)), rows), tone);
    const pic = tonedPicture(gpu, input, W, H), soft = softCopy(gpu, input, stretch);
    const lut = gpu.upload(1025, 1, "rgba8", plateScale(kind, num(values, "warm")));
    const markings = age > 0 ? gpu.uploadImage(keptMarks(W, H, seed, age)) : gpu.upload(1, 1, "rgba8", new Uint8Array(4));
    const r = mulberry32(seed * 97 + 13), ox = r() * 90, oy = r() * 90, m = Math.min(W, H), dag = kind === "daguerreotype", pe = dag ? 0 : num(values, "edge");
    const st = PLATES[kind] ?? PLATES.tintype, out = gpu.target(input.size.width, input.size.height);
    gpu.draw(PLATE, out, {
      u_pic: pic,
      u_soft: soft,
      u_lut: lut,
      u_noise: gpu.noise,
      u_marks: markings,
      u_full: [W, H],
      u_stretch: stretch,
      u_tone: [tone.contrast, tone.light],
      u_focus: num(values, "focus"),
      u_o: [ox, oy],
      u_hash: Math.imul(seed, 2654435761) | 0, // his seed * 2654435761 as a 32-bit integer
      u_grain: 0.13 + 0.1 * age,
      u_dag: dag ? 1 : 0,
      u_edge: [pe, m * (0.01 + 0.07 * pe), m * (0.012 + 0.03 * pe), m],
      u_age: age,
      u_plate: st[0].map((v) => v * 0.7),
    });
    gpu.release(pic, soft, lut, markings);
    return out;
  },
};

export default wetPlate;
