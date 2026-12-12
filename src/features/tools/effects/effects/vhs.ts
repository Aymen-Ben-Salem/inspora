import { choice, type Effect, num } from "../engine/effect";
import { LUT8, lutUniform } from "../engine/gpu/glsl";
import type { Gpu, Surface } from "../engine/gpu/gpu";
import { steadyTone } from "../engine/grid";
import { monoFamily } from "../engine/helpers/fonts";
import { gridSurface } from "../engine/helpers/read";
import { ghash, mulberry32, valueNoise } from "../engine/random";

// VHS: the picture played back from a worn tape. Light (Y) goes a little soft and rings at its edges; colour (I, Q) is
// smeared along the line and lands to the right of it; rows slip sideways in a tracking band and shake at the head
// switch near the bottom; the oxide drops out in short white dashes; a crease is a band of snow; scanlines; and the
// deck's screen text over it. Ported from his `drawVHS` (effects.js at dd71277; no later patch). The sideways blurs and
// the per-pixel work run on the GPU at the full render's size; the CPU plays his random sequence out first, in his
// order, into a table of what each row does. His per-pixel noise came from one serial stream; ours is a seeded hash
// of the pixel, so it is noise of the same strength, not his grains.
//
// Light and colour are blurred apart, and both stay on the GPU between draws with the screen text. The light is blurred
// at the full size: its blurs are short. The colour's are long (a smear 50 px wide, twice, at 1536 px), so it is
// averaged first onto a grid a ninth of the smear to a texel, blurred there and read back between texels: the same
// smear for a fifth of the reading. Only the picture and its tone change the light, and those and Colour bleed the
// colour, so a drag of anything else shades them again and no more; the picture at the full render's size is kept
// too, so a drag of its tone doesn't sample it again.

/** The rows a field is laid out by: about 480, as tape is, so the smear and the slips keep their size at any export. */
const TAPE_ROWS = 480;

/** Rows of the per-row table a texture row holds (a texture can't be as long as an 8192-row picture on every device). */
const ROW_WRAP = 256;

export type Tape = {
  /** Four floats a row: its sideways slip in pixels, the start and end of its dropout (−1 when none), and 0. */
  rows: Float32Array;
  bandY: number;
  bandH: number;
  creaseY: number;
  creaseH: number;
};

/**
 * What each row of a W × H playback does, from his random sequence and in his order: where the tracking band sits,
 * each row's slip (smooth wobble, the band's pull and the head switch's shake below 95.5% of the height), the
 * dropouts, then where the crease runs.
 */
export function tapeOf(seed: number, values: { track: number; noise: number; crease: number }, W: number, H: number): Tape {
  const { track, noise, crease } = values, random = mulberry32(seed * 71 + 13), sc = H / TAPE_ROWS;
  const rows = new Float32Array(H * 4), bandY = H * (0.15 + random() * 0.5), bandH = H * (0.04 + 0.06 * track), ph = random() * 6.28;
  for (let y = 0; y < H; y++) {
    const inBand = Math.exp(-(((y - bandY) / bandH) ** 2)), v = y / H;
    const wobble = (valueNoise(y / (H * 0.01), 3.7) - 0.5) * sc * 4 * noise;
    const pull = inBand * track * W * 0.06 * (0.6 + 0.4 * Math.sin(y / (sc * 3) + ph));
    const shake = v > 0.955 ? ((v - 0.955) / 0.045) * W * 0.03 * (0.4 + random() * 0.6) * (0.3 + noise) : 0;
    rows[y * 4] = wobble + pull + shake;
    rows[y * 4 + 1] = rows[y * 4 + 2] = -1;
  }
  for (let i = 0, m = Math.round(noise * 40 * sc); i < m; i++) {
    const y = (random() * H) | 0, a = random() * W;
    rows[y * 4 + 1] = a;
    rows[y * 4 + 2] = a + W * (0.01 + random() * 0.06);
  }
  return { rows, bandY, bandH, creaseY: H * (0.55 + random() * 0.35), creaseH: H * 0.012 * crease };
}

const two = (n: number) => String(n).padStart(2, "0");
const MONTHS = ["JAN.", "FEB.", "MAR.", "APR.", "MAY", "JUN.", "JUL.", "AUG.", "SEP.", "OCT.", "NOV.", "DEC."];

/** The deck's clock and calendar for a tape: a time of day and a date in the late eighties or nineties, from the seed. */
export function stampOf(seed: number): { time: string; date: string } {
  const h = (k: number) => ghash(seed, k, 3301);
  const hour = 1 + Math.floor(h(1) * 12), minute = Math.floor(h(2) * 60), day = 1 + Math.floor(h(3) * 28);
  return { time: `${h(4) < 0.5 ? "AM" : "PM"} ${hour}:${two(minute)}`, date: `${MONTHS[Math.floor(h(5) * 12)]} ${two(day)} ${1987 + Math.floor(h(6) * 13)}` };
}

// A field stored in bytes on a device with no float targets: value × scale + offset, in 0..1
const BYTE_CODE: [number, number] = [1 / 420, 160 / 420];
const FLOAT_CODE: [number, number] = [1, 0];

// The picture, with Contrast, Light and Invert applied to its bytes, as Y, I, Q and Y again, in byte units
const YIQ = `
${LUT8}
uniform sampler2D u_pic;
uniform vec2 u_code;
void main() {
  vec3 c = lut8(floor(texelFetch(u_pic, ivec2(gl_FragCoord.xy), 0).rgb * 255.0 + 0.5));
  vec3 yiq = vec3(dot(c, vec3(0.299, 0.587, 0.114)), dot(c, vec3(0.596, -0.274, -0.322)), dot(c, vec3(0.211, -0.523, 0.312)));
  o_col = vec4(yiq, yiq.x) * u_code.x + u_code.y; // light again in alpha, to be blurred a second time
}`;

// A box blur along the rows, each channel's box its own number of texels across (1 keeps it), edges clamped: his
// blurX. A box that isn't a whole number of texels takes its share of the texel at each end.
const ALONG = `
uniform sampler2D u_src;
uniform vec4 u_box;
uniform int u_reach;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int w = textureSize(u_src, 0).x;
  vec4 acc = vec4(0.0);
  for (int t = -u_reach; t <= u_reach; t++) acc += texelFetch(u_src, ivec2(clamp(p.x + t, 0, w - 1), p.y), 0) * clamp((u_box + 1.0) * 0.5 - abs(float(t)), 0.0, 1.0);
  o_col = acc / u_box;
}`;

// Every u_q pixels of a row averaged into one texel
const SHRINK = `
uniform sampler2D u_src;
uniform int u_q;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int w = textureSize(u_src, 0).x;
  vec4 acc = vec4(0.0);
  for (int t = 0; t < u_q; t++) acc += texelFetch(u_src, ivec2(min(p.x * u_q + t, w - 1), p.y), 0);
  o_col = acc / float(u_q);
}`;

// One pixel of the full render: its row's slip read between two pixels for light, the colour from further left, the
// light's ringing, then the noise: snow, the crease, the band's hiss and a dropout's dash; then the scanline.
const SHADE = `
uniform sampler2D u_field;  // the soft light in x, and the light blurred again in w
uniform sampler2D u_colour; // the smeared I and Q in y and z, a texel u_q pixels of a row
uniform int u_q;
uniform sampler2D u_rows;
uniform vec2 u_code;
uniform vec2 u_full;
uniform vec4 u_band;       // band centre and height, crease centre and height
uniform vec2 u_amount;     // tracking, noise
uniform vec2 u_scan;       // scanlines: the period in rows, and the rows of it left lit
uniform int u_shift;
uniform int u_seed;
vec4 field(int x, int y) { return (texelFetch(u_field, ivec2(x, y), 0) - u_code.y) / u_code.x; }
vec2 colour(int x, int y) {
  float u = (float(x) + 0.5) / float(u_q) - 0.5, i = floor(u);
  int w = textureSize(u_colour, 0).x;
  vec4 c = mix(texelFetch(u_colour, ivec2(clamp(int(i), 0, w - 1), y), 0), texelFetch(u_colour, ivec2(clamp(int(i) + 1, 0, w - 1), y), 0), u - i);
  return (c.yz - u_code.y) / u_code.x;
}
vec3 shade(vec2 at) {
  ivec2 P = clamp(ivec2(floor(at + 0.5)), ivec2(0), ivec2(u_full) - 1);
  int W = int(u_full.x), x = P.x, y = P.y;
  vec4 row = texelFetch(u_rows, ivec2(y % ${ROW_WRAP}, y / ${ROW_WRAP}), 0);
  float fl = floor(row.x), fr = row.x - fl;
  int a = clamp(x - int(fl), 0, W - 1), b = clamp(x - int(fl) - 1, 0, W - 1), c = clamp(a - u_shift, 0, W - 1);
  vec4 fa = field(a, y);
  vec2 fc = colour(c, y);
  float yy = mix(fa.x, field(b, y).x, fr), fy = float(y);
  float inb = exp(-pow((fy - u_band.x) / u_band.y, 2.0)) * u_amount.x;
  float cr = u_band.w > 0.0 ? exp(-pow((fy - u_band.z) / u_band.w, 2.0)) : 0.0;
  float ring = yy + (yy - fa.w) * 0.9 + inb * 18.0, ii = fc.x * 1.15, qq = fc.y * 1.15;
  int k = u_seed * 3 + 1;
  float nz = (ghash(x, y, k * 4) - 0.5) * 90.0 * u_amount.y * (fy / u_full.y > 0.955 ? 2.2 : 1.0)
    + (cr > 0.3 ? (ghash(x, y, k * 4 + 1) - 0.3) * 255.0 * cr : 0.0)
    + (ghash(x, y, k * 4 + 2) - 0.45) * 260.0 * inb * inb
    + (float(x) > row.y && float(x) < row.z ? 140.0 : 0.0);
  float yv = ring + nz, scan = y % int(u_scan.x) < int(u_scan.y) ? 1.0 : 0.92;
  vec3 rgb = vec3(yv + 0.956 * ii + 0.621 * qq, yv - 0.272 * ii - 0.647 * qq, yv - 1.106 * ii + 1.703 * qq) * scan;
  return clamp(rgb, 0.0, 255.0) / 255.0;
}
// a draft pixel averages the full render's pixels it stands for (helpers/averaged.ts)
vec3 tape() {
  vec2 k = u_full / u_size;
  ivec2 n = ivec2(ceil(k - 0.001));
  vec3 sum = vec3(0.0);
  for (int j = 0; j < n.y; j++) for (int i = 0; i < n.x; i++) sum += shade((floor(gl_FragCoord.xy) + (vec2(i, j) + 0.5) / vec2(n)) * k - 0.5);
  return sum / float(n.x * n.y);
}
uniform sampler2D u_osd;   // the screen text, straight alpha: the top band, then the bottom band under it
uniform ivec2 u_bands;     // the two bands' heights, drawn pixels
uniform bool u_text;
void main() {
  vec3 c = tape();
  ivec2 p = ivec2(gl_FragCoord.xy);
  int h = int(u_size.y), t = p.y < u_bands.x ? p.y : p.y >= h - u_bands.y ? p.y - (h - u_bands.y) + u_bands.x : -1;
  vec4 o = u_text && t >= 0 ? texelFetch(u_osd, ivec2(p.x, t), 0) : vec4(0.0);
  o_col = vec4(mix(c, o.rgb, o.a), 1.0);
}`;

const WHITE = "#f1f1ee", RED = "#e8392b";

type Size = { width: number; height: number };

/** What the kept screen texts hang on (gpu.kept): nothing but their words and sizes. */
const TEXTS = {};

/** The screen text's size in the full render, and the heights of its top and bottom bands at the drawn size. */
function textBands(full: Size, size: Size) {
  const k = size.height / full.height, fs = Math.round(full.height * 0.045);
  return { k, fs, top: Math.ceil(fs * 2.2 * k), bottom: Math.ceil(fs * 2.4 * k) };
}

/**
 * The deck's screen text at the drawn size, white with a faint shadow, on a canvas holding the top band and the bottom
 * band under it: the mode at top left (PLAY with a drawn arrow, or a red dot and REC), SP at top right, the time and
 * the date along the bottom. The arrow and the dot are drawn, not typed: a mono font may lack them.
 */
function screenText(mode: "play" | "rec", seed: number, full: Size, size: Size, family: string): ImageBitmap {
  const { k, fs, top, bottom } = textBands(full, size), W = full.width, H = full.height;
  const canvas = new OffscreenCanvas(size.width, top + bottom), g = canvas.getContext("2d");
  if (!g) throw new Error("No 2D canvas to draw the screen text on.");
  g.font = `${fs}px ${family}`;
  g.textBaseline = "top";
  const put = (t: string, px: number, py: number) => {
    g.fillStyle = "rgba(0,0,0,0.45)";
    g.fillText(t, px + fs * 0.06, py + fs * 0.06);
    g.fillStyle = WHITE;
    g.fillText(t, px, py);
  };
  const { time, date } = stampOf(seed);
  g.setTransform(k, 0, 0, k, 0, 0);
  if (mode === "play") {
    put("PLAY", fs * 1.1, fs * 0.9);
    const tx = fs * 1.1 + g.measureText("PLAY ").width, ty = fs * 0.98, z = fs * 0.72;
    g.fillStyle = WHITE;
    g.beginPath();
    g.moveTo(tx, ty);
    g.lineTo(tx + z * 0.85, ty + z / 2);
    g.lineTo(tx, ty + z);
    g.fill();
  } else {
    put("REC", fs * 2, fs * 0.9);
    g.fillStyle = RED;
    g.beginPath();
    g.arc(fs * 1.45, fs * 1.32, fs * 0.3, 0, Math.PI * 2);
    g.fill();
  }
  put("SP", W - fs * 3.2, fs * 0.9);
  g.setTransform(k, 0, 0, k, 0, top - (size.height - bottom));
  put(time, fs * 1.1, H - fs * 2.1);
  put(date, W - fs * 1.1 - g.measureText(date).width, H - fs * 2.1);
  return canvas.transferToImageBitmap();
}

/**
 * Texture reads one draw of a blur along the rows may make: an export 8192 px tall reads about 300 a pixel, which in one
 * draw held the GPU, and the page's frames, for 280–400 ms on a laptop's integrated GPU.
 */
const STRIP_READS = 6e8;

/** Blurs `src` along its rows, a box's width a channel: a new surface the caller releases. Drawn in strips of rows when heavy. */
function along(gpu: Gpu, src: Surface, box: [number, number, number, number]): Surface {
  const out = gpu.target(src.width, src.height, src.format), reach = Math.ceil((Math.max(...box) - 1) / 2), strip = Math.max(1, Math.floor(STRIP_READS / (src.width * (2 * reach + 1))));
  for (let y = 0; y < src.height; y += strip) {
    gpu.draw(ALONG, out, { u_src: src, u_box: box, u_reach: reach }, undefined, [y, Math.min(src.height, y + strip)]);
    if (strip < src.height) gpu.flush();
  }
  return out;
}

const vhsEffect: Effect = {
  shaders: [YIQ, ALONG, SHRINK, SHADE],
  async render(gpu, input) {
    const { width: W, height: H } = input.full, { values } = input, tone = steadyTone(input.tone); // a redraw a hair apart keeps its light and colour
    const track = num(values, "track"), bleed = num(values, "bleed"), noise = num(values, "noise"), osd = choice(values, "osd");
    const sc = H / TAPE_ROWS, code = gpu.float === "rgba8" ? BYTE_CODE : FLOAT_CODE, fmt = gpu.float === "rgba32f" ? "rgba16f" : gpu.float; // 16 bits hold a byte's light to an eighth of a level
    // tape keeps about 250 lines of light, so it goes soft along the row; colour much more so, twice over
    const soft = Math.max(1, Math.round(sc * 0.8)), smear = Math.max(1, Math.round(sc * (2 + bleed * 12))), again = Math.max(1, Math.round(sc * 2.5));
    const anchor = input.source.surface, picture = `vhs|${input.source.key}|${W}x${H}|${fmt}|${tone.contrast}|${tone.light}|${tone.invert}`;
    let yiq: Surface | null = null; // made once a draw, when the light or the colour is made again
    const yiqOf = () => {
      if (yiq) return yiq;
      const pic = gridSurface(gpu, input.source, W, H);
      gpu.draw(YIQ, (yiq = gpu.target(W, H, fmt)), { u_pic: pic, u_code: code, u_lut: lutUniform(tone) });
      gpu.release(pic);
      return yiq;
    };
    const twice = (from: Surface, first: [number, number, number, number], second: [number, number, number, number]) => {
      const once = along(gpu, from, first), out = along(gpu, once, second);
      gpu.release(once);
      return out;
    };
    const field = gpu.kept(anchor, `${picture}|light|${soft}|${again}`, () => twice(yiqOf(), [2 * soft + 1, 1, 1, 2 * soft + 1], [1, 1, 1, 2 * again + 1]));
    // nine texels or more across the smear: blurred twice, it reads back between them as it would from every pixel
    const q = Math.max(1, Math.floor((2 * smear + 1) / 9)), box = (2 * smear + 1) / q;
    const colour = gpu.kept(anchor, `${picture}|colour|${smear}`, () => {
      const from = yiqOf(), coarse = q > 1 ? gpu.target(Math.ceil(W / q), H, fmt) : null;
      if (coarse) gpu.draw(SHRINK, coarse, { u_src: from, u_q: q });
      const smeared = twice(coarse ?? from, [1, box, box, 1], [1, box, box, 1]);
      if (coarse) gpu.release(coarse);
      return smeared;
    });
    if (yiq) gpu.release(yiq);
    const tape = tapeOf(input.seed, { track, noise, crease: num(values, "crease") }, W, H);
    const wrapped = new Float32Array(ROW_WRAP * Math.ceil(H / ROW_WRAP) * 4);
    wrapped.set(tape.rows);
    const rows = gpu.upload(ROW_WRAP, wrapped.length / 4 / ROW_WRAP, "rgba32f", wrapped);
    const text = osd === "off" ? null : textBands(input.full, input.size), family = text ? await monoFamily() : "";
    const osdTexture = !text ? null : gpu.kept(TEXTS, `${osd}|${input.seed}|${W}x${H}|${input.size.width}x${input.size.height}|${family}`, () => {
      const bitmap = screenText(osd === "rec" ? "rec" : "play", input.seed, input.full, input.size, family), surface = gpu.uploadImage(bitmap);
      bitmap.close();
      return surface;
    });
    const out = gpu.target(input.size.width, input.size.height);
    gpu.draw(SHADE, out, {
      u_field: field,
      u_colour: colour,
      u_q: q,
      u_rows: rows,
      u_code: code,
      u_full: [W, H],
      u_band: [tape.bandY, tape.bandH, tape.creaseY, tape.creaseH],
      u_amount: [track, noise],
      u_scan: [Math.max(2, Math.round(sc * 2)), Math.max(1, Math.round(sc))],
      u_shift: Math.round(sc * (3 + bleed * 9)),
      u_seed: input.seed,
      u_osd: osdTexture ?? field, // never read without the text
      u_bands: [text?.top ?? 0, text?.bottom ?? 0],
      u_text: text !== null,
    });
    gpu.release(rows);
    gpu.release(field, colour, osdTexture);
    return out;
  },
};

export default vhsEffect;
