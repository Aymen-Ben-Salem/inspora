import type { Crop } from "./types";

type Size = { width: number; height: number };

/**
 * Where to put a work's picture (its full size `media`) so that its `crop` fills a `box`: scaled until the crop
 * covers the box, the crop's middle in the box's middle. Pixels, relative to the box's top left; what falls
 * outside the box is cut off (the box hides its overflow).
 */
export function cropPlacement(crop: Crop, media: Size, box: Size): { width: number; height: number; left: number; top: number } {
  const [x, y, w, h] = crop;
  const scale = Math.max(box.width / Math.max(1e-6, w * media.width), box.height / Math.max(1e-6, h * media.height));
  const width = media.width * scale;
  const height = media.height * scale;
  return {
    width,
    height,
    left: -(x * width) + (box.width - w * width) / 2,
    top: -(y * height) + (box.height - h * height) / 2,
  };
}

/** The whole picture, for a work shown without a crop. */
export const WHOLE: Crop = [0, 0, 1, 1];
