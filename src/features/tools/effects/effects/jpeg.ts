import { choice, type Effect, num } from "../engine/effect";
import { RenderError } from "../engine/errors";
import type { Gpu, Surface } from "../engine/gpu/gpu";
import { TONED_SHADERS, tonedPicture } from "../engine/helpers/toned";
import { mulberry32 } from "../engine/random";

// JPEG: compression gone wrong. A real JPEG round trip on a grid of about 480 rows, so the blocks keep their size at
// any export: YCbCr with 4:2:0 colour, an 8 × 8 DCT, the standard tables scaled by Quality, and back, enlarged with
// hard edges. Corrupt sends runs of blocks wrong along their row, as a broken stream does; Datamosh drags rows of blocks
// sideways. Ported from his `drawJPEG` with its Nov 29 fix (effects.js at dd71277). The blocks go through the DCT on
// the GPU, in float targets; the seeded damage doesn't depend on the picture, so the CPU plays the random sequence
// out first, in his order, into tables of what each block and row of blocks does.

/** The example tables of the JPEG standard (ITU-T T.81, Annex K): light, then colour. */
export const QY = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99];
export const QC = [17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99, ...Array<number>(32).fill(99)];

/** The grid's rows: about 480, so a block is about 1.7% of the height at any size; fewer for a smaller render. */
export const GRID_ROWS = 480;

/**
 * Quality to the tables' scale, in percent: from 2500 at 0 (every block one flat tone) falling smoothly to 98 at 1,
 * about 12% a 0.01 step near 0 (his Nov 29 curve, which has no jump at the bottom).
 */
export const tableScale = (quality: number) => Math.exp(Math.log(98) + Math.log(2500 / 98) * (1 - Math.min(1, Math.max(0, quality))) ** 3.89);

/** A table's quantisers at a scale: 64 values, row v, column u. */
export const quantisers = (table: readonly number[], scale: number) => Float32Array.from(table, (t) => Math.max(1, Math.floor((t * scale + 50) / 100)));

/** No edit: a coefficient that keeps its value. */
export const KEEP = 1e9;

/**
 * Corrupt's edits, in his order and from his random sequence: the light plane's blocks, then the two colour planes'.
 * For each plane, blocks across × down; a block on a broken run gets its DC slipped by the run's amount and a tenth of
 * its other coefficients replaced, and now and then a lone block goes wrong harder. Each coefficient's edit: the value
 * that replaces it (KEEP for none) and what is added to it. Returns one array a plane, two floats a coefficient, laid
 * out as the plane's coefficients are (blocks × 8 across).
 */
export function corruptEdits(seed: number, damage: number, planes: readonly { across: number; down: number }[]): Float32Array[] {
  const random = mulberry32(seed * 97 + 5);
  return planes.map(({ across, down }) => {
    const wide = across * 8, edits = new Float32Array(wide * down * 8 * 2);
    for (let i = 0; i < edits.length; i += 2) edits[i] = KEEP;
    let run = 0, dc = 0;
    const at = (bx: number, by: number, k: number) => ((by * 8 + (k >> 3)) * wide + bx * 8 + (k & 7)) * 2;
    for (let by = 0; by < down; by++)
      for (let bx = 0; bx < across; bx++) {
        // a broken stream: once a block goes wrong the next ones in the row stay wrong (one DC slip carried on) until a restart
        if (bx === 0) run = 0;
        if (!run && random() < damage * 0.016) {
          run = 2 + ((random() * random() * 40 * (0.4 + damage)) | 0);
          dc = (random() - 0.5) * 1100 * (0.3 + damage);
        }
        if (run) {
          run--;
          edits[at(bx, by, 0) + 1] += dc;
          for (let k = 1; k < 64; k++) if (random() < 0.1) edits[at(bx, by, k)] = (random() - 0.5) * 360 * damage;
        } else if (random() < damage * 0.03) {
          edits[at(bx, by, 0) + 1] += (random() - 0.5) * 900 * damage;
          for (let k = 1; k < 64; k++) if (random() < 0.3) edits[at(bx, by, k)] = (random() - 0.5) * 300 * damage;
        }
      }
    return edits;
  });
}

/**
 * Datamosh's rows of blocks, in his order and from his random sequence: for each row of blocks, whether it is dragged,
 * and if so the block it starts from, its drift and its length, all in grid pixels. Four floats a row.
 */
export function moshRows(seed: number, damage: number, width: number, height: number): Float32Array {
  const random = mulberry32(seed * 97 + 5), rows = Math.ceil(height / 8), out = new Float32Array(rows * 4);
  for (let r = 0; r < rows; r++) {
    if (random() > 0.15 + damage * 0.5) continue;
    out[r * 4] = 1;
    out[r * 4 + 1] = Math.floor((random() * width) / 8) * 8;
    out[r * 4 + 2] = (random() - 0.3) * 6;
    out[r * 4 + 3] = Math.floor((0.2 + random() * 0.8) * width);
  }
  return out;
}

const DCT_BASIS = Float32Array.from({ length: 64 }, (_, i) => {
  const u = i >> 3, x = i & 7;
  return (u ? Math.sqrt(2 / 8) : Math.sqrt(1 / 8)) * Math.cos(((2 * x + 1) * u * Math.PI) / 16);
});

const PLANES_Y = `
uniform sampler2D u_pic;
void main() { o_col = vec4(dot(texelFetch(u_pic, ivec2(gl_FragCoord.xy), 0).rgb * 255.0, vec3(0.299, 0.587, 0.114)), 0.0, 0.0, 1.0); }`;

// the colour planes at half size each way (4:2:0), averaging the pixels each covers
const PLANES_C = `
uniform sampler2D u_pic;
void main() {
  ivec2 s = textureSize(u_pic, 0), p = ivec2(gl_FragCoord.xy) * 2;
  vec2 acc = vec2(0.0);
  for (int dy = 0; dy < 2; dy++) for (int dx = 0; dx < 2; dx++) {
    vec3 c = texelFetch(u_pic, min(p + ivec2(dx, dy), s - 1), 0).rgb * 255.0;
    acc += vec2(128.0 - 0.168736 * c.r - 0.331264 * c.g + 0.5 * c.b, 128.0 + 0.5 * c.r - 0.418688 * c.g - 0.081312 * c.b);
  }
  o_col = vec4(acc / 4.0, 0.0, 1.0);
}`;

// Each texel of a plane's coefficients (its block's 8 × 8 laid out as the pixels are): the forward DCT of its block,
// quantised, then Corrupt's edit. A block past the plane's edge reads its last row and column, as his did.
const FORWARD = `
uniform sampler2D u_plane;
uniform sampler2D u_basis; // texel (x, u): the DCT's basis
uniform sampler2D u_q;     // texel (u, v): the quantiser
uniform sampler2D u_edit;  // replace (KEEP: none) and add, for two planes in rg
uniform bool u_corrupt;
const float KEEP = 1e9;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), b = (p >> 3) << 3, f = p & 7, s = textureSize(u_plane, 0);
  vec2 a = vec2(0.0);
  for (int j = 0; j < 8; j++) {
    vec2 row = vec2(0.0);
    for (int i = 0; i < 8; i++) row += texelFetch(u_basis, ivec2(i, f.x), 0).r * (texelFetch(u_plane, min(b + ivec2(i, j), s - 1), 0).rg - 128.0);
    a += texelFetch(u_basis, ivec2(j, f.y), 0).r * row;
  }
  float q = texelFetch(u_q, f, 0).r;
  a = floor(a / q + 0.5) * q;
  if (u_corrupt) {
    vec4 e = texelFetch(u_edit, p, 0);
    a = vec2(e.r < KEEP ? e.r : a.x, e.g < KEEP ? e.g : a.y) + e.ba;
  }
  o_col = vec4(a, 0.0, 1.0);
}`;

// Each pixel of a plane back from its block's coefficients
const INVERSE = `
uniform sampler2D u_coef;
uniform sampler2D u_basis;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), b = (p >> 3) << 3, f = p & 7;
  vec2 a = vec2(0.0);
  for (int v = 0; v < 8; v++) {
    vec2 row = vec2(0.0);
    for (int u = 0; u < 8; u++) row += texelFetch(u_basis, ivec2(f.x, u), 0).r * texelFetch(u_coef, b + ivec2(u, v), 0).rg;
    a += texelFetch(u_basis, ivec2(f.y, v), 0).r * row;
  }
  o_col = vec4(a + 128.0, 0.0, 1.0);
}`;

// The planes back to colour, as bytes (a canvas's bytes round halves to even)
const DECODE = `
uniform sampler2D u_y;
uniform sampler2D u_c;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  float Y = texelFetch(u_y, p, 0).r;
  vec2 c = texelFetch(u_c, p >> 1, 0).rg - 128.0;
  vec3 rgb = vec3(Y + 1.402 * c.y, Y - 0.344136 * c.x - 0.714136 * c.y, Y + 1.772 * c.x);
  o_col = vec4(roundEven(clamp(rgb, 0.0, 255.0)) / 255.0, 1.0);
}`;

// The grid enlarged with hard edges, Datamosh's rows dragged: a pixel past a row's start block copies one of the
// start block's columns, drifting; one that lands on a pixel already dragged copies what that pixel copied.
const SHOW = `
uniform sampler2D u_grid;
uniform sampler2D u_mosh;
uniform bool u_moshed;
void main() {
  ivec2 s = textureSize(u_grid, 0);
  ivec2 g = min(ivec2(floor(gl_FragCoord.xy * vec2(s) / u_size)), s - 1);
  if (u_moshed) {
    vec4 m = texelFetch(u_mosh, ivec2(g.y >> 3, 0), 0);
    int start = int(m.y), end_ = min(s.x, start + int(m.w));
    // each pass follows the smear one step back, by select and without a break: D3D11 has miscompiled a value set
    // after a conditional break in a loop and read after it
    bool live = m.x >= 0.5;
    for (int step = 0; step < 32; step++) {
      int t = g.x - start;
      live = live && t >= 8 && g.x < end_;
      g.x = live ? clamp(start + t % 8 + int(floor(m.z * float(t) / 64.0 + 0.5)), 0, s.x - 1) : g.x;
    }
  }
  o_col = vec4(texelFetch(u_grid, g, 0).rgb, 1.0);
}`;

/** A plane's coefficients through the DCT, quantised and edited, then back: a new surface the caller releases. */
function roundTrip(gpu: Gpu, plane: Surface, q: Float32Array, basis: Surface, edits: Float32Array | null): Surface {
  const across = Math.ceil(plane.width / 8), down = Math.ceil(plane.height / 8), fmt = gpu.float;
  const quant = gpu.upload(8, 8, "r32f", q), edit = edits ? gpu.upload(across * 8, down * 8, "rgba32f", edits) : null;
  const coef = gpu.target(across * 8, down * 8, fmt);
  gpu.draw(FORWARD, coef, { u_plane: plane, u_basis: basis, u_q: quant, u_edit: edit ?? quant, u_corrupt: edit !== null });
  gpu.release(quant, edit);
  const back = gpu.target(plane.width, plane.height, fmt);
  gpu.draw(INVERSE, back, { u_coef: coef, u_basis: basis });
  gpu.release(coef);
  return back;
}

/** Edits for two channels in one texture: the colour planes' replace in rg and add in ba. */
function pairEdits(cb: Float32Array, cr: Float32Array): Float32Array {
  const n = cb.length / 2, out = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    out[i * 4] = cb[i * 2];
    out[i * 4 + 1] = cr[i * 2];
    out[i * 4 + 2] = cb[i * 2 + 1];
    out[i * 4 + 3] = cr[i * 2 + 1];
  }
  return out;
}

/** One plane's edits in r (replace) and b (add). */
function soloEdits(e: Float32Array): Float32Array {
  const n = e.length / 2, out = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    out[i * 4] = e[i * 2];
    out[i * 4 + 1] = KEEP;
    out[i * 4 + 2] = e[i * 2 + 1];
  }
  return out;
}

const jpegEffect: Effect = {
  shaders: [PLANES_Y, PLANES_C, FORWARD, INVERSE, DECODE, SHOW, ...TONED_SHADERS],
  render(gpu, input) {
    if (gpu.float === "rgba8") throw new RenderError("This device can’t draw JPEG. Try another effect."); // the DCT needs float targets
    const { width: W, height: H } = input.full, { values } = input;
    const h = Math.min(H, GRID_ROWS), w = Math.max(8, Math.round((W * h) / H)), w2 = Math.ceil(w / 2), h2 = Math.ceil(h / 2);
    const mode = choice(values, "mode"), damage = num(values, "damage"), scale = tableScale(num(values, "quality"));
    const pic = tonedPicture(gpu, input, w, h), fmt = gpu.float;
    const yPlane = gpu.target(w, h, fmt), cPlane = gpu.target(w2, h2, fmt);
    gpu.draw(PLANES_Y, yPlane, { u_pic: pic });
    gpu.draw(PLANES_C, cPlane, { u_pic: pic });
    gpu.release(pic);
    const edits = mode === "corrupt" ? corruptEdits(input.seed, damage, [{ across: Math.ceil(w / 8), down: Math.ceil(h / 8) }, ...Array(2).fill({ across: Math.ceil(w2 / 8), down: Math.ceil(h2 / 8) })]) : null;
    const basis = gpu.upload(8, 8, "r32f", DCT_BASIS);
    // colour a little finer than light, so a coloured ground keeps its colour
    const yBack = roundTrip(gpu, yPlane, quantisers(QY, scale), basis, edits && soloEdits(edits[0]));
    const cBack = roundTrip(gpu, cPlane, quantisers(QC, Math.max(scale / 2.4, 1)), basis, edits && pairEdits(edits[1], edits[2]));
    gpu.release(yPlane, cPlane, basis);
    const grid = gpu.target(w, h);
    gpu.draw(DECODE, grid, { u_y: yBack, u_c: cBack });
    gpu.release(yBack, cBack);
    const mosh = mode === "mosh" ? gpu.upload(Math.ceil(h / 8), 1, "rgba32f", moshRows(input.seed, damage, w, h)) : null;
    const out = gpu.target(input.size.width, input.size.height);
    gpu.draw(SHOW, out, { u_grid: grid, u_mosh: mosh ?? grid, u_moshed: mosh !== null });
    gpu.release(grid, mosh);
    return out;
  },
};

export default jpegEffect;
