import type { EffectInput } from "../effect";
import { LUT8, lutUniform } from "../gpu/glsl";
import type { Gpu, Surface } from "../gpu/gpu";
import { sample } from "../gpu/passes";

// The picture through the frame at the size drawn, with Contrast, Light and Invert applied to its bytes: what his
// `framePx` gave the effects that move the picture's pixels about (warps, lenses, streaks, mirrors). It is filtered
// between its texels, so a shader reads it at a point of the full render with texture(u_pic, point / u_full).

const TONED = `
${LUT8}
uniform sampler2D u_src;
void main() { o_col = vec4(lut8(floor(texelFetch(u_src, ivec2(gl_FragCoord.xy), 0).rgb * 255.0 + 0.5)) / 255.0, 1.0); }`;

/**
 * The toned picture at `input.size`, or at a size of its own (finer, for an effect that magnifies part of it): a new
 * rgba8 surface the caller releases.
 */
export function tonedPicture(gpu: Gpu, input: EffectInput, width = input.size.width, height = input.size.height): Surface {
  const base = sample(gpu, input.source, width, height);
  const { contrast, light, invert } = input.tone;
  if (contrast === 1 && light === 0 && !invert) return base;
  const out = gpu.target(width, height);
  gpu.draw(TONED, out, { u_lut: lutUniform(input.tone), u_src: base });
  gpu.release(base);
  return out;
}

/** The shaders tonedPicture draws with, for an effect's `shaders`. */
export const TONED_SHADERS = [TONED];
