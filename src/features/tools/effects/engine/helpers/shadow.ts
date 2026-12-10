import type { Size } from "../effect";
import type { Gpu, Surface, Uniforms } from "../gpu/gpu";
import { blur3 } from "../gpu/passes";

// A sheet's drop shadow (Receipt's roll, Stamp's stamp lying on the backdrop): the sheet's shape drawn small, holes
// and torn teeth too, then blurred as a canvas shadow is, a Gaussian of σ half its blur, and read back bilinear under
// the sheet, offset. A shadow is soft, so a small surface carries it at any size.

/** The σ the small surface is blurred to, in its own pixels: three box blurs of radius 4 (σ √20). */
const SMALL_SIGMA = Math.sqrt(20);

/** How a shadow of `blur` on a frame of `full` is drawn: the small surface's size, its scale and its blur's radius. */
export function shadowPlan(full: Size, blur: number) {
  const sigma = Math.max(0.5, blur / 2), scale = Math.max(1, sigma / SMALL_SIGMA);
  const radius = scale > 1 ? 4 : Math.max(1, Math.round((Math.sqrt(1 + 4 * sigma * sigma) - 1) / 2)); // σ² = r(r + 1)
  return { width: Math.max(1, Math.ceil(full.width / scale)), height: Math.max(1, Math.ceil(full.height / scale)), scale, radius };
}

export type Shadow = { readonly surface: Surface; readonly scale: number };

/**
 * A sheet's shadow on a frame of `full`: `shape`, a fragment shader declaring `uniform float u_shadowScale` and writing
 * the sheet's cover of the frame's point gl_FragCoord.xy * u_shadowScale (full pixels) into .r, drawn at 1/scale of the
 * frame and blurred to σ = blur / 2 full pixels. The caller reads it with SHADOW_GLSL and releases the surface.
 */
export function sheetShadow(gpu: Gpu, full: Size, blur: number, shape: string, uniforms: Uniforms): Shadow {
  const plan = shadowPlan(full, blur), small = gpu.target(plan.width, plan.height);
  gpu.draw(shape, small, { ...uniforms, u_shadowScale: plan.scale });
  const surface = blur3(gpu, small, plan.radius);
  gpu.release(small);
  return { surface, scale: plan.scale };
}

/** GLSL: `shadowAt(p)`, the shadow's strength 0..1 at a point of the frame in full pixels. Set u_shadow and u_shadowScale from sheetShadow. */
export const SHADOW_GLSL = `
uniform sampler2D u_shadow;
uniform float u_shadowScale;
float shadowAt(vec2 p) { return texture(u_shadow, p / u_shadowScale / vec2(textureSize(u_shadow, 0))).r; }`;
