import type { Framing } from "../design";

/** The part of the picture a frame shows: its top-left corner and size, as fractions of the picture (x right, y down). */
export type FrameRect = { readonly x: number; readonly y: number; readonly w: number; readonly h: number };

/**
 * Where the frame falls on the picture: the picture covers a width × height frame, zoomed by the framing and moved so
 * its centre sits framing.x and framing.y (fractions of the picture) off the frame's centre. The same maths as the
 * stage's drawing of the picture, so the engine draws exactly what the stage shows.
 */
export function frameRect(picture: { w: number; h: number }, width: number, height: number, framing: Framing): FrameRect {
  const cover = Math.max(width / picture.w, height / picture.h) * framing.zoom;
  const w = width / (picture.w * cover), h = height / (picture.h * cover);
  return { x: 0.5 + framing.x - w / 2, y: 0.5 + framing.y - h / 2, w, h };
}

/** The whole of something: a surface used as a source as it is. */
export const WHOLE: FrameRect = { x: 0, y: 0, w: 1, h: 1 };
