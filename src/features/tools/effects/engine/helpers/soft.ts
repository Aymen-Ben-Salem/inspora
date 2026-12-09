import type { EffectInput } from "../effect";
import type { Gpu, Surface } from "../gpu/gpu";
import { blur3 } from "../gpu/passes";
import { tonedPicture } from "./toned";

/**
 * The toned picture softened by about `q` pixels of the full render, as his `softCopy`: shrunk to three cells per q
 * pixels, three box blurs of 2 there, and read back up bilinear (sample it with linear filtering at the full frame's
 * coordinates). Laid out at the full render's size, so a draft and the full render soften alike. Under 1.5 pixels,
 * the toned picture itself at the drawn size.
 */
export function softened(gpu: Gpu, input: EffectInput, q: number): Surface {
  const { width: W, height: H } = input.full;
  if (Math.max(1, q) < 1.5) return tonedPicture(gpu, input);
  const small = tonedPicture(gpu, input, Math.max(2, Math.ceil((W / q) * 3)), Math.max(2, Math.ceil((H / q) * 3)));
  const soft = blur3(gpu, small, 2);
  gpu.release(small);
  return soft;
}
