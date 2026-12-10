import type { EffectInput } from "../effect";
import type { Gpu, Surface } from "../gpu/gpu";
import { blur3, sample } from "../gpu/passes";
import { tonedPicture } from "./toned";

// The picture softened, for effects that see it through mist or glass: his `softCopy` (effects.js at dd71277). Lens,
// Foggy window and Glass's Blinds use it, and Veil (Light and colour) will, so no effect keeps its own copy.

/**
 * The toned picture softened by about `q` pixels of the full render, as his `softCopy`: shrunk to three cells per q
 * pixels, three box blurs of 2 there, and read back up bilinear (sample it with linear filtering at the full frame's
 * coordinates). Laid out at the full render's size, so a draft and the full render soften alike. Under 1.5 pixels,
 * the toned picture itself at the drawn size. `toned` false softens the picture as it comes, for an effect that tones
 * what it reads.
 */
export function softened(gpu: Gpu, input: EffectInput, q: number, toned = true): Surface {
  const { width: W, height: H } = input.full;
  const picture = (width: number, height: number) => (toned ? tonedPicture(gpu, input, width, height) : sample(gpu, input.source, width, height));
  if (Math.max(1, q) < 1.5) return picture(input.size.width, input.size.height);
  const small = picture(Math.max(2, Math.ceil((W / q) * 3)), Math.max(2, Math.ceil((H / q) * 3)));
  const soft = blur3(gpu, small, 2);
  gpu.release(small);
  return soft;
}
