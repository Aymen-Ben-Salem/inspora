import type { FrameRect } from "../framing";
import type { Format, Gpu, Surface } from "./gpu";

// The passes effects share: sampling the picture down to a grid, resizing, our own blurs (ADR 0001: no canvas filter,
// which Safari lacks), and the last pass to the screen.

/** What a layer works on: a surface (the picture, or the layers under it), the part of it the frame shows, and a name for caches. */
export type Source = { readonly surface: Surface; readonly rect: FrameRect; readonly key: string };

/**
 * A part of a source, in fractions of its frame (x and y from the top left), as a source of its own: the picture in a
 * window of a sheet (Receipt's roll, Stamp's stamp), sampled and cached like any source.
 */
export function windowOf(source: Source, part: FrameRect): Source {
  const { rect } = source;
  return {
    surface: source.surface,
    rect: { x: rect.x + part.x * rect.w, y: rect.y + part.y * rect.h, w: part.w * rect.w, h: part.h * rect.h },
    key: `${source.key}|${part.x},${part.y},${part.w},${part.h}`,
  };
}

const SAMPLE = `
uniform sampler2D u_src;
uniform vec4 u_rect;
uniform float u_level;
uniform int u_taps;
void main() {
  vec2 cell = u_rect.zw / u_size;
  vec2 origin = u_rect.xy + floor(gl_FragCoord.xy) * cell;
  vec4 acc = vec4(0.0);
  for (int j = 0; j < u_taps; j++) for (int i = 0; i < u_taps; i++) acc += textureLod(u_src, origin + (vec2(i, j) + 0.5) / float(u_taps) * cell, u_level);
  o_col = acc / float(u_taps * u_taps);
}`;

/**
 * The source averaged down (or read up) to cols × rows: each cell the mean of the part of the frame it covers. Reads
 * 4 × 4 taps a cell from the mip level where they cover it, so a 6000-pixel photo sampled to 90 rows still averages
 * every pixel. The same grid at any output size: a draft and a full render sample it alike.
 */
export function sample(gpu: Gpu, source: Source, cols: number, rows: number, format: Format = "rgba8"): Surface {
  const { surface, rect } = source;
  const fp = Math.max((rect.w * surface.width) / cols, (rect.h * surface.height) / rows); // a cell's width in source texels
  const taps = fp <= 1 ? 1 : 4;
  if (fp > 2) gpu.mipmaps(surface);
  const level = fp > 2 ? Math.max(0, Math.floor(Math.log2(fp / taps))) : 0;
  const out = gpu.target(cols, rows, format);
  gpu.draw(SAMPLE, out, { u_src: surface, u_rect: [rect.x, rect.y, rect.w, rect.h], u_level: level, u_taps: taps });
  return out;
}

const RESIZE = `
uniform sampler2D u_src;
void main() { o_col = texture(u_src, gl_FragCoord.xy / u_size); }`;

/** A surface read bilinear into a new size (byte and 16-bit float surfaces). */
export function resize(gpu: Gpu, src: Surface, width: number, height: number, format: Format = src.format): Surface {
  const out = gpu.target(width, height, format);
  gpu.draw(RESIZE, out, { u_src: src });
  return out;
}

const CONVOLVE = `
uniform sampler2D u_src;
uniform sampler2D u_kernel;
uniform int u_half;
uniform ivec2 u_dir;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), s = textureSize(u_src, 0);
  vec4 acc = vec4(0.0);
  for (int t = -u_half; t <= u_half; t++) acc += texelFetch(u_src, clamp(p + u_dir * t, ivec2(0), s - 1), 0) * texelFetch(u_kernel, ivec2(t + u_half, 0), 0);
  o_col = acc;
}`;

/** `boxes` box blurs of radius r as one kernel: 2 × boxes × r + 1 weights, the box convolved with itself. */
export function boxKernel(r: number, boxes: number): Float64Array {
  let k = Float64Array.from({ length: 2 * r + 1 }, () => 1 / (2 * r + 1));
  for (let pass = 1; pass < boxes; pass++) {
    const next = new Float64Array(k.length + 2 * r);
    for (let i = 0; i < k.length; i++) for (let j = 0; j <= 2 * r; j++) next[i + j] += k[i] / (2 * r + 1);
    k = next;
  }
  return k;
}

const kernels = new WeakMap<Gpu, Map<string, { surface: Surface; half: number }>>();
function kernelFor(gpu: Gpu, radii: readonly number[], boxes: number) {
  let byRadii = kernels.get(gpu);
  if (!byRadii) kernels.set(gpu, (byRadii = new Map()));
  const key = `${boxes}|${radii.join(",")}`;
  const found = byRadii.get(key);
  if (found) return found;
  const half = boxes * Math.max(...radii), width = 2 * half + 1, data = new Float32Array(width * 4);
  radii.forEach((r, c) => boxKernel(r, boxes).forEach((w, i) => (data[(i - boxes * r + half) * 4 + c] = w)));
  const kernel = { surface: gpu.upload(width, 1, "rgba32f", data), half };
  byRadii.set(key, kernel);
  return kernel;
}

/**
 * `boxes` box blurs of radius r, edges clamped, each channel at its own radius when given four: two passes with the
 * exact combined kernel. Kernels up to 397 taps (three boxes of radius 66); past that, shrink the surface first.
 */
export function boxBlur(gpu: Gpu, src: Surface, radius: number | readonly [number, number, number, number], boxes: number, format: Format = src.format): Surface {
  const radii = (typeof radius === "number" ? [radius, radius, radius, radius] : radius).map((r) => Math.max(0, Math.round(r)));
  if (boxes * Math.max(...radii) > 198) throw new Error("boxBlur: a kernel past 397 taps; shrink the surface first");
  const { surface: kernel, half } = kernelFor(gpu, radii, boxes);
  // the pass between holds floats, so a byte result is rounded once, as his blurs on float arrays were
  const between: Format = format !== "rgba8" || gpu.float === "rgba8" ? format : "rgba16f";
  const across = gpu.target(src.width, src.height, between);
  gpu.draw(CONVOLVE, across, { u_src: src, u_kernel: kernel, u_half: half, u_dir: [1, 0] });
  const out = gpu.target(src.width, src.height, format);
  gpu.draw(CONVOLVE, out, { u_src: across, u_kernel: kernel, u_half: half, u_dir: [0, 1] });
  gpu.release(across);
  return out;
}

/** His three box blurs (a near-Gaussian of σ = √(r(r + 1))): `boxBlur` with three boxes, radii up to 66. */
export function blur3(gpu: Gpu, src: Surface, radius: number | readonly [number, number, number, number], format: Format = src.format): Surface {
  return boxBlur(gpu, src, radius, 3, format);
}

const PRESENT = `
uniform sampler2D u_src;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  o_col = vec4(texelFetch(u_src, ivec2(p.x, int(u_size.y) - 1 - p.y), 0).rgb, 1.0);
}`;

/** Draws a surface onto the canvas (the default framebuffer, whose rows run up), opaque. */
export function present(gpu: Gpu, src: Surface) {
  gpu.draw(PRESENT, null, { u_src: src }, { width: src.width, height: src.height });
}

export const SHADERS = [SAMPLE, RESIZE, CONVOLVE, PRESENT];
