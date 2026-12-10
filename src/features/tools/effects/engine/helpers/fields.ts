import { blur3 } from "../grid";

// Fields worked out on a coarse grid of cells (how much ink a cell needs, how deep a plate is pressed) and drawn at
// full size: read smoothly between the cells, then cut at a level with an edge one pixel soft. His `upscale` (a canvas
// enlargement at high quality, a cubic in Chrome) and `isoAt` (effects.js at dd71277), on the GPU. The field stays in
// floats, so its contours don't step as his bytes did. Mezzotint, Linocut, Letterpress, Screen print and Comic use it.

/**
 * GLSL: `fieldsSlope` reads a grid smoothly between its cells with its slope, `cutAt` turns a smooth field into an
 * antialiased edge, and `coverAbove` is the two together over an output pixel, as the full render's pixels have it.
 */
export const FIELDS_GLSL = `
// Mitchell and Netravali's cubic (B = C = 1/3): smooth, with little ringing, its slope continuous. Weights for the four
// texels round a sample, at -1, 0, 1 and 2 from the one below it (f is how far past that one the sample lies), and
// their slopes in f.
float mnNear(float x) { return ((7.0 * x - 12.0) * x * x + 16.0 / 3.0) / 6.0; }
float mnFar(float x) { return (((-7.0 / 3.0 * x + 12.0) * x - 20.0) * x + 32.0 / 3.0) / 6.0; }
float mnNearSlope(float x) { return (21.0 * x - 24.0) * x / 6.0; }
float mnFarSlope(float x) { return ((-7.0 * x + 24.0) * x - 20.0) / 6.0; }
vec4 mitchell(float f) { return vec4(mnFar(1.0 + f), mnNear(f), mnNear(1.0 - f), mnFar(2.0 - f)); }
vec4 mitchellSlope(float f) { return vec4(mnFarSlope(1.0 + f), mnNearSlope(f), -mnNearSlope(1.0 - f), -mnFarSlope(2.0 - f)); }
void cubicRow(sampler2D t, ivec4 xs, int y, vec4 wx, vec4 sx, float wy, float sy, inout vec4 v, inout vec4 gx, inout vec4 gy) {
  vec4 a = texelFetch(t, ivec2(xs.x, y), 0), b = texelFetch(t, ivec2(xs.y, y), 0), c = texelFetch(t, ivec2(xs.z, y), 0), d = texelFetch(t, ivec2(xs.w, y), 0);
  vec4 r = wx.x * a + wx.y * b + wx.z * c + wx.w * d;
  v += wy * r;
  gx += wy * (sx.x * a + sx.y * b + sx.z * c + sx.w * d);
  gy += sy * r;
}
// A grid read smoothly between its cells, every channel, and its slope across and down, a cell at a time: p in cells
// (a cell's centre at i + 0.5), edges clamped. Sixteen reads, no hardware filtering, so float grids read the same on
// every device. The rows are written out, not looped: Chrome's Direct3D 11 compiler on Windows builds loops over
// indexed locals slowly.
void fieldsSlope(sampler2D t, vec2 p, out vec4 v, out vec4 gx, out vec4 gy) {
  ivec2 last = textureSize(t, 0) - 1;
  vec2 q = p - 0.5, fl = floor(q), f = q - fl;
  ivec2 a = ivec2(fl);
  vec4 wx = mitchell(f.x), wy = mitchell(f.y), sx = mitchellSlope(f.x), sy = mitchellSlope(f.y);
  ivec4 xs = clamp(a.x + ivec4(-1, 0, 1, 2), 0, last.x), ys = clamp(a.y + ivec4(-1, 0, 1, 2), 0, last.y);
  v = vec4(0.0);
  gx = vec4(0.0);
  gy = vec4(0.0);
  cubicRow(t, xs, ys.x, wx, sx, wy.x, sy.x, v, gx, gy);
  cubicRow(t, xs, ys.y, wx, sx, wy.y, sy.y, v, gx, gy);
  cubicRow(t, xs, ys.z, wx, sx, wy.z, sy.z, v, gx, gy);
  cubicRow(t, xs, ys.w, wx, sx, wy.w, sy.w, v, gx, gy);
}
vec4 fieldsAt(sampler2D t, vec2 p) {
  vec4 v, gx, gy;
  fieldsSlope(t, p, v, gx, gy);
  return v;
}
// How much of a pixel lies above level t of a field whose value there is v and whose slope is g (field units a
// pixel): an edge a pixel soft. His byte fields gave a slope of at least 0.75/255 a pixel; so does this.
float cutAt(float v, float g, float t) { return clamp((v - t) / max(g, 0.75 / 255.0) + 0.5, 0.0, 1.0); }
// The share of this output pixel above level t of a grid's first channel laid out over the full render (full, in
// pixels): the full render's pixel itself, or in a draft the full render's pixels it stands for, averaged. A draft
// then shows the full render made smaller, even where the grid is finer than the draft's pixels.
float coverAbove(sampler2D t, float level, vec2 full) {
  vec2 k = full / u_size, s = vec2(textureSize(t, 0)) / full;
  ivec2 n = ivec2(ceil(k - 0.001));
  float acc = 0.0;
  for (int j = 0; j < n.y; j++) for (int i = 0; i < n.x; i++) {
    vec2 P = (floor(gl_FragCoord.xy) + (vec2(i, j) + 0.5) / vec2(n)) * k;
    vec4 v, gx, gy;
    fieldsSlope(t, P * s, v, gx, gy);
    acc += cutAt(v.x, length(vec2(gx.x, gy.x) * s), level);
  }
  return acc / float(n.x * n.y);
}
`;

/** A box blur along rows only, radius r, edges clamped. */
export function blurX(g: ArrayLike<number>, cols: number, rows: number, r: number): Float32Array {
  const o = new Float32Array(g.length), inv = 1 / (2 * r + 1), C1 = cols - 1;
  for (let y = 0; y < rows; y++) {
    const row = y * cols;
    let s = 0;
    for (let x = -r; x <= r; x++) s += g[row + (x < 0 ? 0 : x > C1 ? C1 : x)];
    for (let x = 0; x < cols; x++) {
      o[row + x] = s * inv;
      const a = x + r + 1, b = x - r;
      s += g[row + (a > C1 ? C1 : a)] - g[row + (b < 0 ? 0 : b)];
    }
  }
  return o;
}

/**
 * Values to their rank, 0..1, in place: a noise of any shape becomes an even threshold, so cutting it at a level
 * inks exactly that share. Ranked through a histogram of 4096 steps (ties take the middle of their step).
 */
export function equalise(N: Float32Array): Float32Array {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < N.length; i++) {
    const v = N[i];
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const B = 4096, h = new Float64Array(B + 1), s = B / (hi - lo || 1);
  for (let i = 0; i < N.length; i++) h[((N[i] - lo) * s) | 0]++;
  for (let i = 0, c = 0; i <= B; i++) {
    const v = h[i];
    h[i] = (c + v / 2) / N.length;
    c += v;
  }
  for (let i = 0; i < N.length; i++) N[i] = h[((N[i] - lo) * s) | 0];
  return N;
}

/** Slow random variation, 0..1, evenly spread: white noise from `random`, blurred (three boxes of radius r) and ranked. Ink mottle, hand wobble. */
export function softNoise(cols: number, rows: number, r: number, random: () => number): Float32Array {
  const white = new Float32Array(cols * rows); // filled in a loop: Float32Array.from with a map is ten times slower
  for (let i = 0; i < white.length; i++) white[i] = random();
  return equalise(blur3(white, cols, rows, Math.max(1, r)));
}
