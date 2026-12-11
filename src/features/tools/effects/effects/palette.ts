import type { Rgb } from "../engine/colour";
import { choice, type Effect, type EffectInput, num } from "../engine/effect";
import type { Gpu } from "../engine/gpu/gpu";
import { windowOf } from "../engine/gpu/passes";
import { tunedColours } from "../engine/grid";
import { averagedMain } from "../engine/helpers/averaged";
import { monoFamily } from "../engine/helpers/fonts";
import { OKLAB_GLSL, oklabOfBytes } from "../engine/helpers/oklab";
import { quantise } from "../engine/helpers/quantise";
import { readGrid } from "../engine/helpers/read";
import { TONED_SHADERS, tonedPicture } from "../engine/helpers/toned";

// Palette: a colour study of the picture. Its few main colours, picked from a k-means of the picture at twice the
// count (the biggest first, then those farthest from the picked ones, a vivid accent ahead of another grey), laid out
// as labelled swatches under the picture (Strip), as printed colour chips beside it (Chips), or under the picture
// rebuilt from those colours alone (Bands: nearest colour, then a mode filter against speckle). Ported from his
// `paletteOf` and `drawPalette` (effects.js at dd71277); the labels are set in the effects' own type, DM Mono.

/** One colour of the study: its sRGB bytes, its OKLab and its share of the picture. */
export type Swatch = { c: Rgb; lab: [number, number, number]; share: number };

const hypot = Math.hypot;

/** The picture's colours as the study shows them: `px` is sRGB 0..255, three a cell (tunedColours of a grid). */
export function studyColours(px: ArrayLike<number>, count: number, order: string): Swatch[] {
  const K = Math.round(count), Q = quantise(px, Math.min(16, K * 2 + 2)), n = Q.lab.length;
  const cnt = new Float64Array(Q.cols.length);
  for (let i = 0; i < n; i++) cnt[Q.lab[i]]++;
  const all: Swatch[] = Q.cols
    .map((col, j) => {
      const c = col.map((v) => Math.round(Math.max(0, Math.min(255, v)))) as unknown as Rgb;
      return { c, share: cnt[j] / n, lab: oklabOfBytes(c[0], c[1], c[2]) };
    })
    .filter((e) => e.share > 0.004);
  const dist = (a: Swatch, b: Swatch) => hypot(a.lab[0] - b.lab[0], a.lab[1] - b.lab[1], a.lab[2] - b.lab[2]);
  let list = [all.reduce((a, b) => (b.share > a.share ? b : a))];
  while (list.length < Math.min(K, all.length)) {
    let best: Swatch | null = null, bs = -1;
    for (const e of all) {
      if (list.includes(e)) continue;
      const sc = Math.min(...list.map((q) => dist(e, q))) * (e.share + 0.01) ** 0.35 * (1 + 2.5 * hypot(e.lab[1], e.lab[2]));
      if (sc > bs) {
        bs = sc;
        best = e;
      }
    }
    list.push(best!);
  }
  // every colour's share goes to its nearest pick
  const picked = list;
  list = picked.map((e) => ({ ...e, share: 0 }));
  for (const e of all) {
    let q = list[0], d = 9;
    for (const l of list) {
      const dd = dist(e, l);
      if (dd < d) {
        d = dd;
        q = l;
      }
    }
    q.share += e.share;
  }
  const grey = (e: Swatch) => (hypot(e.lab[1], e.lab[2]) < 0.03 ? 1 : 0);
  if (order === "light") list.sort((a, b) => b.lab[0] - a.lab[0]);
  else if (order === "hue") list.sort((a, b) => grey(a) - grey(b) || Math.atan2(a.lab[2], a.lab[1]) - Math.atan2(b.lab[2], b.lab[1])); // greys last
  else list.sort((a, b) => b.share - a.share);
  return list;
}

type Box = { x: number; y: number; w: number; h: number };
type Label = { text: string; x: number; y: number; size: number; weight: number; fill: string };
/** Where everything goes, in the full render's pixels. */
type Plan = { pic: Box; swatches: Box[]; chips: boolean; shadow: [number, number]; labels: Label[] };

const hexOf = (c: readonly number[]) => `#${c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("")}`;

/** The layout of a study of `pal` on a W × H frame, as his: the picture, the swatches or chips, their labels. */
export function planOf(W: number, H: number, pal: readonly Swatch[], layout: string, codes: string, margin: number, ink: Rgb, paper: Rgb): Plan {
  const m = Math.min(W, H), pad = m * (0.035 + 0.075 * margin), gap = pad * 0.45, k = pal.length, inkHex = hexOf(ink), grey = hexOf(ink.map((v, i) => v + (paper[i] - v) * 0.5));
  const code = (c: Rgb) => (codes === "rgb" ? c.join(" ") : codes === "hex" ? hexOf(c).toUpperCase() : "");
  const labels: Label[] = [], label = (text: string, x: number, y: number, size: number, weight: number, fill: string) => text && labels.push({ text, x, y, size, weight, fill });
  if (layout === "chips") { // the picture on the long side, the chips in a grid beside or under it
    const side = W >= H, aw = side ? (W - 2 * pad - gap) * 0.4 : W - 2 * pad, ah = side ? H - 2 * pad : (H - 2 * pad - gap) * 0.38;
    let best = { c: 1, r: k, g: pad * 0.3, cw: -Infinity };
    for (let c = 1; c <= k; c++) {
      const r = Math.ceil(k / c), g = pad * 0.3, cw = Math.min((aw - (c - 1) * g) / c, ((ah - (r - 1) * g) / r) * 0.78);
      if (cw > best.cw) best = { c, r, g, cw };
    }
    const { c: nc, r: nr, g, cw } = best, ch = cw / 0.78;
    const gx0 = side ? W - pad - (nc * cw + (nc - 1) * g) : pad + (aw - (nc * cw + (nc - 1) * g)) / 2, gy0 = side ? pad + (ah - (nr * ch + (nr - 1) * g)) / 2 : H - pad - (nr * ch + (nr - 1) * g);
    const pic = side ? { x: pad, y: pad, w: W - 2 * pad - gap - aw, h: H - 2 * pad } : { x: pad, y: pad, w: W - 2 * pad, h: H - 2 * pad - gap - (nr * ch + (nr - 1) * g) };
    const swatches = pal.map((e, i) => {
      const cx = gx0 + (i % nc) * (cw + g), cy = gy0 + Math.floor(i / nc) * (ch + g), fz = cw * 0.085;
      label("INSPORA", cx + cw * 0.08, cy + ch * 0.7 + fz * 1.7, fz, 700, "#111111");
      label(code(e.c) || `${Math.round(e.share * 100)}%`, cx + cw * 0.08, cy + ch * 0.7 + fz * 3.1, fz * 0.92, 500, "#6b6b6b");
      return { x: cx, y: cy, w: cw, h: ch };
    });
    return { pic, swatches, chips: true, shadow: [cw * 0.03, cw * 0.02], labels };
  }
  const coded = codes !== "none", rowH = Math.min(H * 0.13, ((W - 2 * pad) / k) * 0.9) + (coded ? m * 0.05 : 0), sw = (W - 2 * pad - (k - 1) * gap * 0.5) / k, sh = rowH - (coded ? m * 0.05 : 0), ty = H - pad - rowH;
  const swatches = pal.map((e, i) => {
    const sx = pad + i * (sw + gap * 0.5), fz = Math.min(m * 0.024, sw * 0.13);
    label(code(e.c), sx, ty + sh + fz * 1.5, fz, 500, inkHex);
    if (coded) label(`${Math.round(e.share * 100)}%`, sx, ty + sh + fz * 2.85, fz * 0.9, 500, grey);
    return { x: sx, y: ty, w: sw, h: sh };
  });
  return { pic: { x: pad, y: pad, w: W - 2 * pad, h: H - 2 * pad - gap - rowH }, swatches, chips: false, shadow: [0, 0], labels };
}

/** The part of the frame the picture's box shows: the middle of it, at the box's shape. */
function partFor(box: Box, W: number, H: number) {
  const af = W / H, a = box.w / box.h;
  return a < af ? { x: (1 - a / af) / 2, y: 0, w: a / af, h: 1 } : { x: 0, y: (1 - af / a) / 2, w: 1, h: af / a };
}

/** The labels drawn on clear in their colours, on a canvas covering them: its bitmap and where it lies. */
type Drawn = { bitmap: ImageBitmap; x: number; y: number; w: number; h: number };
function drawLabels(labels: readonly Label[], family: string): Drawn | null {
  if (!labels.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const l of labels) {
    x0 = Math.min(x0, l.x - l.size);
    y0 = Math.min(y0, l.y - l.size * 1.2);
    x1 = Math.max(x1, l.x + l.size * l.text.length * 0.7 + l.size);
    y1 = Math.max(y1, l.y + l.size * 0.5);
  }
  x0 = Math.floor(x0);
  y0 = Math.floor(y0);
  const canvas = new OffscreenCanvas(Math.max(1, Math.ceil(x1 - x0)), Math.max(1, Math.ceil(y1 - y0))), g = canvas.getContext("2d");
  if (!g) throw new Error("No 2D canvas to draw the palette's labels on.");
  g.translate(-x0, -y0);
  g.textBaseline = "alphabetic";
  g.textAlign = "left";
  for (const l of labels) {
    g.font = `${l.weight} ${l.size}px ${family}`;
    g.fillStyle = l.fill;
    g.fillText(l.text, l.x, l.y);
  }
  return { bitmap: canvas.transferToImageBitmap(), x: x0, y: y0, w: canvas.width, h: canvas.height };
}

const drawings = new Map<string, Drawn | null>();
function keptLabels(labels: readonly Label[], family: string): Drawn | null {
  const key = `${family}|${JSON.stringify(labels)}`;
  let found = drawings.get(key);
  if (found !== undefined) drawings.delete(key);
  else found = drawLabels(labels, family);
  drawings.set(key, found);
  if (drawings.size > 6) {
    const [oldest, old] = drawings.entries().next().value!;
    old?.bitmap.close();
    drawings.delete(oldest);
  }
  return found;
}

const MAX = 8;

const PALETTE = `
uniform vec2 u_full;
uniform vec3 u_paper;
uniform sampler2D u_pic;
uniform vec4 u_box;
uniform int u_n;
uniform vec4 u_sw[${MAX}];
uniform vec3 u_col[${MAX}];
uniform int u_chips;
uniform vec2 u_shadow; // the chips' shadow: its blur (a Gaussian's sigma) and its drop
uniform sampler2D u_text;
uniform vec4 u_textAt;
float rectCover(vec2 s, vec2 a, vec2 b) { vec2 c = clamp(min(s - a, b - s) + 0.5, 0.0, 1.0); return c.x * c.y; }
float erfA(float x) { float x2 = x * x, a = 0.147; return sign(x) * sqrt(1.0 - exp(-x2 * (1.2732395 + a * x2) / (1.0 + a * x2))); }
// a rectangle blurred by a Gaussian, as a canvas draws a shadow
float blurredRect(vec2 p, vec2 a, vec2 b, float sigma) {
  vec2 k = vec2(0.70710678 / sigma);
  return 0.25 * (erfA((p.x - a.x) * k.x) - erfA((p.x - b.x) * k.x)) * (erfA((p.y - a.y) * k.y) - erfA((p.y - b.y) * k.y));
}
vec3 palette(vec2 at) {
  vec2 p = at + 0.5;
  vec3 c = u_paper;
  float inPicture = rectCover(p, u_box.xy, u_box.xy + u_box.zw);
  if (inPicture > 0.0) c = mix(c, texture(u_pic, (p - u_box.xy) / u_box.zw).rgb, inPicture);
  for (int i = 0; i < ${MAX}; i++) {
    if (i >= u_n) break;
    vec4 r = u_sw[i];
    if (u_chips == 1) { // a white card on its shadow, the colour on its top 70%
      c *= 1.0 - 0.12 * blurredRect(p - vec2(0.0, u_shadow.y), r.xy, r.xy + r.zw, u_shadow.x);
      c = mix(c, vec3(1.0), rectCover(p, r.xy, r.xy + r.zw));
      c = mix(c, u_col[i], rectCover(p, r.xy, r.xy + vec2(r.z, r.w * 0.7)));
    } else c = mix(c, u_col[i], rectCover(p, r.xy, r.xy + r.zw));
  }
  vec2 uv = (p - u_textAt.xy) / u_textAt.zw;
  if (uv.x >= 0.0 && uv.y >= 0.0 && uv.x <= 1.0 && uv.y <= 1.0) {
    vec4 t = texture(u_text, uv);
    c = mix(c, t.rgb, t.a);
  }
  return c;
}
${averagedMain("palette")}`;

// Bands: each pixel of the picture the nearest of the colours in OKLab, as an index…
const NEAREST = `
${OKLAB_GLSL}
uniform sampler2D u_pic;
uniform int u_n;
uniform vec3 u_lab[${MAX}];
void main() {
  vec3 o = oklabOfBytes(floor(texelFetch(u_pic, ivec2(gl_FragCoord.xy), 0).rgb * 255.0 + 0.5));
  int best = 0;
  float bd = 9.0;
  for (int j = 0; j < ${MAX}; j++) {
    if (j >= u_n) break;
    vec3 d = o - u_lab[j];
    float dd = dot(d, d);
    if (dd < bd) { bd = dd; best = j; }
  }
  o_col = vec4(float(best) / 255.0, 0.0, 0.0, 1.0);
}`;

// …then the colour most common in the 5 × 5 round it: flat areas, no speckle. A tie goes to the colour that reached
// the count first, reading the square row by row, as his did.
const MODE = `
uniform sampler2D u_label;
uniform int u_n;
uniform vec3 u_col[${MAX}];
int labelAt(ivec2 p, ivec2 last) { return int(texelFetch(u_label, clamp(p, ivec2(0), last), 0).r * 255.0 + 0.5); }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), last = textureSize(u_label, 0) - 1;
  int best = labelAt(p, last), bc = 0, bt = 99;
  for (int j = 0; j < ${MAX}; j++) {
    if (j >= u_n) break;
    int cnt = 0, at = 0;
    for (int t = 0; t < 25; t++) if (labelAt(p + ivec2(t % 5 - 2, t / 5 - 2), last) == j) { cnt++; at = t; }
    if (cnt > bc || (cnt == bc && cnt > 0 && at < bt)) { bc = cnt; bt = at; best = j; }
  }
  o_col = vec4(u_col[best], 1.0);
}`;

function bandsPicture(gpu: Gpu, input: EffectInput, box: Box, part: ReturnType<typeof partFor>, pal: readonly Swatch[], cols: number[]) {
  const gh = Math.max(16, Math.min(720, Math.round(box.h))), gw = Math.max(16, Math.round((gh * box.w) / box.h));
  const pic = tonedPicture(gpu, { ...input, source: windowOf(input.source, part) }, gw, gh);
  const label = gpu.target(gw, gh), out = gpu.target(gw, gh);
  gpu.draw(NEAREST, label, { u_pic: pic, u_n: pal.length, u_lab: pal.flatMap((e) => e.lab) });
  gpu.draw(MODE, out, { u_label: label, u_n: pal.length, u_col: cols });
  gpu.release(pic, label);
  return out;
}

const palette: Effect = {
  shaders: [PALETTE, NEAREST, MODE, ...TONED_SHADERS],
  async render(gpu, input) {
    const { width: W, height: H } = input.full, { values, colours, tone } = input, layout = choice(values, "layout");
    const h = 160, w = Math.max(16, Math.round((h * W) / H));
    const pal = studyColours(tunedColours(readGrid(gpu, input.source, w, h), tone), num(values, "colours"), choice(values, "order"));
    const plan = planOf(W, H, pal, layout, choice(values, "codes"), num(values, "margin"), colours.ink, colours.paper);
    const cols = Array.from({ length: MAX * 3 }, (_, i) => (pal[(i / 3) | 0]?.c[i % 3] ?? 0) / 255);
    const part = partFor(plan.pic, W, H);
    const picture = layout === "bands" ? bandsPicture(gpu, input, plan.pic, part, pal, cols) : tonedPicture(gpu, { ...input, source: windowOf(input.source, part) }, Math.max(1, Math.round(plan.pic.w)), Math.max(1, Math.round(plan.pic.h)));
    const text = keptLabels(plan.labels, await monoFamily());
    const textTexture = text ? gpu.uploadImage(text.bitmap) : gpu.upload(1, 1, "rgba8", new Uint8Array(4));
    const out = gpu.target(input.size.width, input.size.height);
    gpu.draw(PALETTE, out, {
      u_full: [W, H],
      u_paper: colours.paper.map((v) => v / 255),
      u_pic: picture,
      u_box: [plan.pic.x, plan.pic.y, plan.pic.w, plan.pic.h],
      u_n: pal.length,
      u_sw: Array.from({ length: MAX * 4 }, (_, i) => {
        const b = plan.swatches[(i / 4) | 0];
        return b ? [b.x, b.y, b.w, b.h][i % 4] : 0;
      }),
      u_col: cols,
      u_chips: plan.chips ? 1 : 0,
      u_shadow: plan.shadow,
      u_text: textTexture,
      u_textAt: text ? [text.x, text.y, text.w, text.h] : [0, 0, 1, 1],
    });
    gpu.release(picture, textTexture);
    return out;
  },
};

export default palette;
