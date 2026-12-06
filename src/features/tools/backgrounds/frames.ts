// The frame a design is shown in: Fill (the stage's own shape), a ratio, a placement (the background where it will
// live, with neutral text over it) or a custom size in pixels. The frame is part of the design: links carry it,
// history steps through it, and export sizes follow it. Server-safe (links are decoded on the server too).

/** Fill and the ratios, in the Frame menu's order. */
export const RATIO_FRAMES = ["fill", "16:9", "4:3", "1:1", "4:5", "9:16"] as const;
/** The placements, in the Frame menu's order. */
export const PLACEMENTS = ["hero", "card", "phone", "xhead", "signin", "desktop"] as const;

export type RatioFrame = (typeof RATIO_FRAMES)[number];
export type Placement = (typeof PLACEMENTS)[number];
/** A custom size, width:height in pixels ("1600:900"). */
export type CustomFrame = `${number}:${number}`;
export type Frame = RatioFrame | Placement | CustomFrame;

/** A custom side is 64 to 8192 pixels, and the longer side at most 8 times the shorter. */
export const MIN_SIDE = 64;
export const MAX_SIDE = 8192;
export const MAX_RATIO = 8;

/** The placements' shapes, width over height: a 16:9 hero, an ID-1 card, a 19.5:9 phone, X's 3:1 header, 16:10 screens. */
const PLACEMENT_RATIO: Record<Placement, number> = { hero: 16 / 9, card: 1.586, phone: 9 / 19.5, xhead: 3, signin: 1.6, desktop: 1.6 };

export const isPlacement = (frame: string): frame is Placement => (PLACEMENTS as readonly string[]).includes(frame);
const isRatioFrame = (frame: string): frame is RatioFrame => (RATIO_FRAMES as readonly string[]).includes(frame);

/** A custom size's width and height, or null when it isn't a valid one. */
export function customSize(frame: string): [width: number, height: number] | null {
  const match = /^([1-9]\d{1,3}):([1-9]\d{1,3})$/.exec(frame);
  if (!match) return null;
  const width = Number(match[1]);
  const height = Number(match[2]);
  return validCustom(width, height) ? [width, height] : null;
}

/** Whether a width and height make a custom frame: whole pixels, 64 to 8192 a side, at most 8:1. */
export function validCustom(width: number, height: number): boolean {
  return (
    Number.isInteger(width) &&
    Number.isInteger(height) &&
    width >= MIN_SIDE &&
    height >= MIN_SIDE &&
    width <= MAX_SIDE &&
    height <= MAX_SIDE &&
    Math.max(width, height) <= MAX_RATIO * Math.min(width, height)
  );
}

/** The custom frame for this size, or null when it isn't a valid one. */
export const customFrame = (width: number, height: number): CustomFrame | null => (validCustom(width, height) ? `${width}:${height}` : null);

/** Whether a string is a frame this version knows. */
export function isFrame(value: unknown): value is Frame {
  return typeof value === "string" && (isRatioFrame(value) || isPlacement(value) || customSize(value) !== null);
}

/** The frame's shape, width over height; null for Fill, which takes the stage's. */
export function frameRatio(frame: Frame): number | null {
  if (frame === "fill") return null;
  if (isPlacement(frame)) return PLACEMENT_RATIO[frame];
  const [width, height] = frame.split(":").map(Number);
  return width > 0 && height > 0 ? width / height : null;
}
