import { isObject, num, type Unknown } from "../read";

// A text block's look past its type: capitals, and four effects drawn round the letters: a shadow, a glow, an
// outline and a background. The engine draws them with the letters (engine/text.ts), so every export matches the
// stage; where the engine can't run, the page draws them with CSS (lookCss). Lengths are fractions of the type's size,
// so a block keeps its look at any size, on any frame and in any export.

export type TextShadow = { readonly on: boolean; readonly x: number; readonly y: number; readonly blur: number; readonly colour: string; readonly opacity: number };
export type TextGlow = { readonly on: boolean; readonly size: number; readonly strength: number; readonly colour: string };
export type TextOutline = { readonly on: boolean; readonly width: number; readonly colour: string };
export type TextBackground = { readonly on: boolean; readonly padding: number; readonly radius: number; readonly colour: string; readonly opacity: number };
export type TextLook = {
  /** Set in capitals, whatever was typed. */
  readonly upper: boolean;
  readonly shadow: TextShadow;
  readonly glow: TextGlow;
  readonly outline: TextOutline;
  readonly background: TextBackground;
};
export type TextEffect = "shadow" | "glow" | "outline" | "background";

type Range = { readonly min: number; readonly max: number };
/** Each effect's numbers' bounds: lengths in type sizes (an em), strengths and opacities from 0 to 1. */
export const LOOK_RANGES = {
  shadow: { x: { min: -0.5, max: 0.5 }, y: { min: -0.5, max: 0.5 }, blur: { min: 0, max: 1 }, opacity: { min: 0, max: 1 } },
  glow: { size: { min: 0, max: 1 }, strength: { min: 0, max: 1 } },
  outline: { width: { min: 0, max: 0.2 } },
  background: { padding: { min: 0, max: 1 }, radius: { min: 0, max: 1 }, opacity: { min: 0, max: 1 } },
} as const satisfies Record<TextEffect, Record<string, Range>>;

/** A new block's look: every effect off, each set to a look that reads well the moment it is switched on. */
export const LOOK_DEFAULTS: TextLook = {
  upper: false,
  shadow: { on: false, x: 0, y: 0.06, blur: 0.12, colour: "#000000", opacity: 0.5 },
  glow: { on: false, size: 0.35, strength: 0.8, colour: "#ffffff" },
  outline: { on: false, width: 0.04, colour: "#000000" },
  background: { on: false, padding: 0.3, radius: 0.15, colour: "#000000", opacity: 1 },
};

const HEX = /^#[0-9a-f]{6}$/i;
const colourOr = (value: unknown, fallback: string) => (typeof value === "string" && HEX.test(value) ? value.toLowerCase() : fallback);
const within = (value: unknown, range: Range, fallback: number) => num(value, range.min, range.max, fallback);
const part = (value: unknown): Unknown => (isObject(value) ? value : {});

/**
 * A block's look read from anything (a design being clamped, a link, a saved design, storage, the engine's worker):
 * each effect's numbers in their bounds and its colour a colour; what is missing or wrong takes its default, so a
 * design from before the effects comes back with them off.
 */
export function readLook(value: Unknown): TextLook {
  const s = part(value.shadow), g = part(value.glow), o = part(value.outline), b = part(value.background);
  const R = LOOK_RANGES, D = LOOK_DEFAULTS;
  return {
    upper: value.upper === true,
    shadow: {
      on: s.on === true,
      x: within(s.x, R.shadow.x, D.shadow.x),
      y: within(s.y, R.shadow.y, D.shadow.y),
      blur: within(s.blur, R.shadow.blur, D.shadow.blur),
      colour: colourOr(s.colour, D.shadow.colour),
      opacity: within(s.opacity, R.shadow.opacity, D.shadow.opacity),
    },
    glow: {
      on: g.on === true,
      size: within(g.size, R.glow.size, D.glow.size),
      strength: within(g.strength, R.glow.strength, D.glow.strength),
      colour: colourOr(g.colour, D.glow.colour),
    },
    outline: { on: o.on === true, width: within(o.width, R.outline.width, D.outline.width), colour: colourOr(o.colour, D.outline.colour) },
    background: {
      on: b.on === true,
      padding: within(b.padding, R.background.padding, D.background.padding),
      radius: within(b.radius, R.background.radius, D.background.radius),
      colour: colourOr(b.colour, D.background.colour),
      opacity: within(b.opacity, R.background.opacity, D.background.opacity),
    },
  };
}

/** Whether a block has an effect to draw round its letters. */
export const hasEffects = (look: TextLook) => look.shadow.on || look.glow.on || look.outline.on || look.background.on;

/** A colour as `#rrggbb` at an opacity, in a form every canvas and stylesheet reads. */
export function rgba(hex: string, alpha: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${Math.round(alpha * 1000) / 1000})`;
}

/**
 * The look as CSS, for where the page sets a block itself: on the box (`box`) and on the words' inline span
 * (`words`), with the type `px` pixels high. A canvas's shadow blur and a CSS one are the same measure.
 */
export function lookCss(look: TextLook, px: number): { box: Record<string, string>; words: Record<string, string> } {
  const box: Record<string, string> = {}, words: Record<string, string> = {};
  if (look.upper) box.textTransform = "uppercase";
  const shadows: string[] = [];
  if (look.glow.on && look.glow.strength > 0) {
    const glow = rgba(look.glow.colour, look.glow.strength);
    shadows.push(`0 0 ${look.glow.size * px}px ${glow}`, `0 0 ${(look.glow.size * px) / 3}px ${glow}`);
  }
  if (look.shadow.on && !look.background.on) shadows.push(`${look.shadow.x * px}px ${look.shadow.y * px}px ${look.shadow.blur * px}px ${rgba(look.shadow.colour, look.shadow.opacity)}`);
  if (shadows.length) words.textShadow = shadows.join(", ");
  if (look.outline.on && look.outline.width > 0) {
    words.WebkitTextStroke = `${look.outline.width * px * 2}px ${look.outline.colour}`;
    words.paintOrder = "stroke fill";
  }
  if (look.background.on) {
    // inline, so each line has its own background, as the engine draws it
    words.display = "inline";
    words.backgroundColor = rgba(look.background.colour, look.background.opacity);
    words.padding = `${look.background.padding * px}px`;
    words.borderRadius = `${look.background.radius * px}px`;
    words.boxDecorationBreak = "clone";
    words.WebkitBoxDecorationBreak = "clone";
    if (look.shadow.on) words.boxShadow = `${look.shadow.x * px}px ${look.shadow.y * px}px ${look.shadow.blur * px}px ${rgba(look.shadow.colour, look.shadow.opacity)}`;
  }
  return { box, words };
}
