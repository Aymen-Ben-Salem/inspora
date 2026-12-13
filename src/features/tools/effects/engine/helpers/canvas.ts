import type { Gpu, Surface } from "../gpu/gpu";

/**
 * A drawing on a 2D canvas as a surface, kept between renders while it is spare (gpu.kept, so it counts against the
 * engine's memory budget): `tag` names everything the drawing depends on, and `draw` makes the canvas only when no kept
 * surface fits. It is sent from the canvas itself, its alpha straight (gpu.uploadCanvas), so a shader that mixes it in
 * by its alpha mixes once: a canvas's ImageBitmap comes premultiplied, which darkened every soft edge and faint mark.
 * Give it back with release(); never draw into it.
 */
export function keptCanvas(gpu: Gpu, anchor: object, tag: string, draw: () => OffscreenCanvas): Surface {
  return gpu.kept(anchor, tag, () => gpu.uploadCanvas(draw()));
}
