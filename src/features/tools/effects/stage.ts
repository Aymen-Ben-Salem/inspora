import { type Framing, type Layer, SPLIT_GAP, clampFraming } from "./design";
import { frameRect } from "./engine/framing";

// The stage's geometry: what the frame on screen needs drawn, how a drag or a pinch moves the picture in it, and where
// Split for X's seams and a spot mask's ring fall. The engine frames the picture with the same maths
// (engine/framing.ts), so the stage shows exactly what it draws.

type Box = { w: number; h: number };

/** How sharp the stage draws at most: twice the CSS pixels, as Backgrounds does. */
export const MAX_SHARPNESS = 2;

/** The size to draw a frame of `box` CSS pixels at: the screen's sharpness (at most twice), the long side at most `maxSide`. */
export function renderSize(box: Box, devicePixelRatio: number, maxSide: number): { width: number; height: number } {
  const k = Math.min(Math.min(MAX_SHARPNESS, devicePixelRatio || 1), maxSide / Math.max(1, box.w, box.h));
  return { width: Math.max(1, Math.round(box.w * k)), height: Math.max(1, Math.round(box.h * k)) };
}

/**
 * The framing as a frame of `box`'s shape can show it over `picture`: a zoom from 1 to 4, and the picture's centre only
 * as far off the frame's as the part of the picture the frame leaves out, so the frame never shows past its edge. A
 * frame of another shape than the picture's crops it, and leaves room to move it even at zoom 1.
 */
export function fitFraming(framing: Framing, box: Box, picture: Box): Framing {
  const { zoom } = clampFraming(framing);
  // a frame or a picture not measured yet shows nothing to fit to
  if (!(box.w > 0 && box.h > 0 && picture.w > 0 && picture.h > 0)) return { zoom, x: 0, y: 0 };
  const shown = frameRect(picture, box.w, box.h, { x: 0, y: 0, zoom });
  const room = { x: Math.max(0, (1 - shown.w) / 2), y: Math.max(0, (1 - shown.h) / 2) };
  // + 0: no -0 where there's no room either way
  return { zoom, x: Math.min(room.x, Math.max(-room.x, framing.x)) + 0, y: Math.min(room.y, Math.max(-room.y, framing.y)) + 0 };
}

/**
 * The framing after the picture is dragged by (dx, dy) CSS pixels from where it was at `start`, on a frame of `box`
 * pixels: the picture follows the pointer, and stays in bounds.
 */
export function panFraming(start: Framing, dx: number, dy: number, box: Box, picture: Box): Framing {
  // the frame shows shown.w of the picture's width across its box.w pixels
  const shown = frameRect(picture, box.w, box.h, start);
  return fitFraming({ ...start, x: start.x - (dx * shown.w) / box.w, y: start.y - (dy * shown.h) / box.h }, box, picture);
}

/** The framing zoomed by `factor` about the frame's centre (a pinch, the wheel), from 1 to 4. */
export const zoomFraming = (start: Framing, factor: number, box: Box, picture: Box): Framing => fitFraming({ ...start, zoom: start.zoom * factor }, box, picture);

/**
 * The CSS transform that frames the picture's still, an image covering the frame (object-fit: cover), as the engine
 * frames the picture: zoomed about the frame's centre, its centre moved off the frame's.
 */
export function stillTransform(framing: Framing, box: Box, picture: Box): string {
  if (!(box.w > 0 && box.h > 0 && picture.w > 0 && picture.h > 0)) return "none";
  // translate() moves by shares of the frame, and the frame shows shown.w of the picture's width at zoom 1
  const shown = frameRect(picture, box.w, box.h, { x: 0, y: 0, zoom: 1 });
  return `scale(${framing.zoom}) translate(${(-framing.x / shown.w) * 100}%, ${(-framing.y / shown.h) * 100}%)`;
}

/** Split for X's seams, as fractions of the frame's width: X's gap between parts of the same width. */
export function splitSeams(parts: number): { left: number; width: number }[] {
  const part = 1 / (parts + (parts - 1) * SPLIT_GAP);
  return Array.from({ length: Math.max(0, parts - 1) }, (_, i) => ({ left: (i + 1) * part + i * part * SPLIT_GAP, width: part * SPLIT_GAP }));
}

/** A spot mask's radius in CSS pixels on a frame of `box`: its size is a share of half the frame's diagonal. */
export const spotRadius = (r: number, box: Box) => (r * Math.hypot(box.w, box.h)) / 2;

const drawnKeys = new WeakMap<readonly Layer[], string>();
/**
 * What layers draw, as a key: a hover's try and the layer a click then adds draw the same, though their ids differ, so
 * neither draws again nor crossfades. The preset a layer came from draws nothing either; its settings do.
 */
export function drawnKey(layers: readonly Layer[]): string {
  // Kept for each list of layers (a design's lists are never changed, only replaced), so the ~150 tiles drawn again
  // with the editor don't write theirs, painted masks and all, again at each tick of a slider.
  let key = drawnKeys.get(layers);
  if (key === undefined) {
    key = JSON.stringify(layers.map((l) => [l.effect, l.values, l.tone, l.blend, l.opacity, l.mask, l.hidden]));
    drawnKeys.set(layers, key);
  }
  return key;
}
