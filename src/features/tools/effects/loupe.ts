// Loupe tiles (parity B10, user 2026-12-14): at tile size these effects' marks are about a pixel and read as the plain
// photo, so their tile in the effect browser shows a close-up instead, as his build does. The tile is drawn at 2.5
// times its size (marks follow the frame's size, so they come out 2.5 times bigger) and the window of the picture
// where it changes most is copied out at the tile's size: a flat patch would show the effect on a blank.

/** The effects whose tiles are close-ups: his eighteen, less Typeset, which we don't have. */
export const LOUPE_EFFECTS: ReadonlySet<string> = new Set([
  "ascii",
  "stipple",
  "halftone",
  "newsprint",
  "riso",
  "contour",
  "crosshatch",
  "mosaic",
  "stitch",
  "led",
  "banknote",
  "pointillism",
  "bricks",
  "embroidery",
  "comic",
  "knit",
  "gooey",
]);

/** The share of the frame a close-up shows, across and down. */
export const LOUPE_WINDOW = 0.4;

/** How wide the grid the busiest window is looked for on: the picture's frame at a tile's shape, this many pixels across. */
export const SPOT_GRID_WIDTH = 60;

/** Where a close-up's window sits, as a share (0 to 1) of the room it has to move in, across and down. */
export type LoupeSpot = { x: number; y: number };

export const CENTRE_SPOT: LoupeSpot = { x: 0.5, y: 0.5 };

/** The window's places tried: five across and five down, as in his build. */
const PLACES = [1 / 6, 2 / 6, 3 / 6, 4 / 6, 5 / 6];

/**
 * The window (`window` of the width and height) over the grid's RGBA pixels (`width` × `height`) where the light
 * varies most, by its variance; the middle wins a tie, then the first found.
 */
export function busiestSpot(rgba: ArrayLike<number>, width: number, height: number, window = LOUPE_WINDOW): LoupeSpot {
  const ww = Math.max(1, Math.round(width * window)), wh = Math.max(1, Math.round(height * window));
  let spot = CENTRE_SPOT, best = -1;
  for (const py of PLACES) {
    for (const px of PLACES) {
      const x0 = Math.round(px * (width - ww)), y0 = Math.round(py * (height - wh));
      let s1 = 0, s2 = 0;
      for (let y = y0; y < y0 + wh; y++) {
        for (let x = x0; x < x0 + ww; x++) {
          const i = (y * width + x) * 4;
          const l = 0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2];
          s1 += l;
          s2 += l * l;
        }
      }
      const n = ww * wh, variance = s2 / n - (s1 / n) ** 2;
      if (variance > best + 1e-9 || (Math.abs(variance - best) <= 1e-9 && px === 0.5 && py === 0.5)) {
        best = variance;
        spot = { x: px, y: py };
      }
    }
  }
  return spot;
}

/** The close-up's render size for a tile `width` × `height`. */
export const loupeRender = (width: number, height: number) => ({ width: Math.round(width / LOUPE_WINDOW), height: Math.round(height / LOUPE_WINDOW) });

/** Where the tile's window starts in the render (`render` big, the tile `width` × `height`), at `spot`. */
export function loupeOffset(render: { width: number; height: number }, width: number, height: number, spot: LoupeSpot) {
  return { x: Math.round(spot.x * Math.max(0, render.width - width)), y: Math.round(spot.y * Math.max(0, render.height - height)) };
}
