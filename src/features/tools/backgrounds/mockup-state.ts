// Editor state for the mockup. A typed reducer with undo/redo: a slider drag previews live and lands as one history
// step when it is committed. Ticket 05 brings the real presets, the OKLab colour model and the credit rules (the
// design's origin settles after every change); ticket 06 replaces the design shape with the real renderer's
// settings, and the history mechanics are meant to carry over.
import { ARCHIVE_PALETTES, type ArchivePalette } from "./color/archive-palettes";
import { swatches } from "./color/palette";
import { shuffleColours } from "./color/shuffle";
import { type Origin, settleOrigin } from "./credits";
import { EFFECTS, LOOKS } from "./mockup-data";
import { DEFAULT_PRESET, normaliseEffects, presetById } from "./presets";
import type { BackgroundDesign } from "./renderer/design";

export type Frame = "fill" | "16:9" | "4:3" | "1:1" | "4:5" | "9:16" | "hero" | "card" | "phone" | "xhead" | "signin" | "desktop" | `${number}:${number}`;
export type StackedEffect = { id: string; a: number; b: number; modes: number[] };
export type Design = {
  presetSlug: string;
  look: string;
  cols: string[];
  locks: boolean[];
  size: number;
  warp: number;
  speed: number;
  extra: number;
  effects: StackedEffect[];
  mirrorX: boolean;
  mirrorY: boolean;
  centre: [number, number];
  frame: Frame;
  seed: number;
  /** The preset and archive palette it came from, settled after every change: what its credits are for. */
  origin: Origin;
};

export type History = {
  past: Design[];
  present: Design;
  future: Design[];
  /** Where a live drag (a slider, the stage's centre) began: it lands as one step when committed. */
  draftBase: Design | null;
  /** Where the visit to a colour in the picker began: its changes are held as one step until the picker closes. */
  colourBase: Design | null;
};

export type Action =
  | { type: "edit"; patch: Partial<Design>; live?: boolean }
  /** A change made in the colour picker: the colour, its lock, or the colour just added. */
  | { type: "pick"; patch: Partial<Design> }
  /** Lands a live drag, or the picker's visit when the picker closes. */
  | { type: "commit" }
  /** Escape in the picker: the visit's changes go, leaving no step behind. */
  | { type: "cancel" }
  | { type: "undo" }
  | { type: "redo" };

export const effectById = (id: string) => EFFECTS.find((effect) => effect.id === id) ?? EFFECTS[0];

export function stackEffect(id: string, a?: number, b?: number): StackedEffect {
  const effect = effectById(id);
  return { id, a: a ?? effect.a.value, b: b ?? effect.b?.value ?? 0, modes: effect.modes.map(() => 0) };
}

// Effects always apply in the catalogue order (Glass … Screen), whatever order they were added in.
export const sortEffects = (effects: StackedEffect[]) =>
  [...effects].sort((x, y) => EFFECTS.findIndex((e) => e.id === x.id) - EFFECTS.findIndex((e) => e.id === y.id));

/** A preset as the mockup's design: its settings, the mirror off, the frame kept. */
export function presetDesign(id: string, keep?: Pick<Design, "frame">): Design {
  const preset = presetById(id) ?? DEFAULT_PRESET;
  const { design } = preset;
  return {
    presetSlug: preset.id,
    look: design.look,
    cols: [...design.colours],
    locks: design.colours.map(() => false),
    size: design.size,
    warp: design.warp,
    speed: design.speed,
    extra: design.extra,
    effects: sortEffects(normaliseEffects(design.effects).map((e) => ({ ...e, modes: [...e.modes] }))),
    mirrorX: false,
    mirrorY: false,
    centre: [design.centre[0], design.centre[1]],
    frame: keep?.frame ?? "fill",
    seed: design.seed,
    origin: { preset: preset.id, palette: null },
  };
}

/** The design as the renderer and the credit rules see it. */
export function backgroundDesign(design: Design): BackgroundDesign {
  return {
    look: design.look as BackgroundDesign["look"],
    colours: design.cols,
    size: design.size,
    warp: design.warp,
    speed: design.speed,
    extra: design.extra,
    seed: design.seed,
    centre: design.centre,
    mirror: [design.mirrorX, design.mirrorY],
    effects: design.effects,
  };
}

export const initialHistory = (): History => ({ past: [], present: presetDesign(DEFAULT_PRESET.id), future: [], draftBase: null, colourBase: null });

const LIMIT = 100;

// A credit lasts while the look or colours are still the work's; once gone it stays gone (undo brings it back).
function changed(design: Design, patch: Partial<Design>): Design {
  const merged = { ...design, ...patch };
  return { ...merged, origin: settleOrigin({ look: merged.look as BackgroundDesign["look"], colours: merged.cols }, merged.origin) };
}

const sameSwatches = (a: Design, b: Design) => a.cols.length === b.cols.length && a.cols.every((c, i) => c === b.cols[i] && a.locks[i] === b.locks[i]);

/** Lands what is held (the picker's visit, then a drag), each as its own step. */
function land(state: History): History {
  // A visit that changed nothing in the end leaves nothing behind, not even a credit it dropped on the way.
  const from = state.colourBase && sameSwatches(state.colourBase, state.present) ? { ...state, present: state.colourBase, colourBase: null } : state;
  const held = [from.colourBase, from.draftBase].filter((d): d is Design => d !== null);
  if (!held.length) return from;
  return { past: [...from.past, ...held].slice(-LIMIT), present: from.present, future: [], draftBase: null, colourBase: null };
}

export function historyReducer(state: History, action: Action): History {
  switch (action.type) {
    case "edit": {
      // Any other change ends the picker's visit: what it held lands first, as its own step.
      const from = state.colourBase ? land(state) : state;
      const next = changed(from.present, action.patch);
      if (action.live) return { ...from, present: next, draftBase: from.draftBase ?? from.present };
      const base = from.draftBase ?? from.present;
      return { past: [...from.past, base].slice(-LIMIT), present: next, future: [], draftBase: null, colourBase: null };
    }
    case "pick": {
      const from = state.draftBase ? land(state) : state;
      return { ...from, present: changed(from.present, action.patch), colourBase: from.colourBase ?? from.present };
    }
    case "commit":
      return land(state);
    case "cancel":
      return state.colourBase ? { ...state, present: state.colourBase, colourBase: null } : state;
    case "undo": {
      const landed = land(state);
      const previous = landed.past.at(-1);
      if (!previous) return landed;
      return { past: landed.past.slice(0, -1), present: previous, future: [landed.present, ...landed.future], draftBase: null, colourBase: null };
    }
    case "redo": {
      // Held changes clear what could be redone when they land, so there's nothing to redo while they're held.
      const [next, ...rest] = state.future;
      if (!next || state.draftBase || state.colourBase) return state;
      return { past: [...state.past, state.present], present: next, future: rest, draftBase: null, colourBase: null };
    }
  }
}

// ---- the stand-in stage's text contrast (ticket 06 brings the real one) ----
export function hexToRgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export function luminance(hex: string) {
  const [r, g, b] = hexToRgb(hex);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}
export const isLightPalette = (cols: string[]) => cols.reduce((sum, c) => sum + luminance(c), 0) / cols.length > 0.62;

/** Shuffle: new colours for the unlocked swatches (OKLab, light palettes kept light). The palette's credit settles. */
export function shuffledColours(design: Design, random = Math.random): Pick<Design, "cols" | "locks"> {
  const next = shuffleColours({ colours: design.cols, locks: design.locks }, random);
  return { cols: [...next.colours], locks: [...next.locks] };
}

/** An archive palette's colours, unlocked, credited to its work while they stay. */
export function palettePatch(palette: ArchivePalette, design: Design): Partial<Design> {
  const { colours, locks } = swatches(palette.colours);
  return { cols: [...colours], locks: [...locks], origin: { preset: design.origin.preset, palette: palette.post } };
}

/** Remix: a new shape, an archive palette (of the public ones) and effects. */
export function remixDesign(design: Design, palettes: readonly ArchivePalette[] = ARCHIVE_PALETTES, random = Math.random): Design {
  const palette = palettes.length ? palettes[Math.floor(random() * palettes.length)] : null;
  const look = LOOKS[Math.floor(random() * LOOKS.length)];
  const extras = ["grain", "bloom", "vignette", "halation", "reeds"];
  const extra = extras[Math.floor(random() * extras.length)];
  return {
    ...design,
    ...(palette ? palettePatch(palette, design) : shuffledColours(design, random)),
    look: look.id,
    extra: look.extra?.value ?? 0.5,
    warp: Math.round((0.2 + random() * 0.6) * 100) / 100,
    effects: sortEffects(extra === "grain" ? [stackEffect("grain")] : [stackEffect(extra), stackEffect("grain", 0.2)]),
    seed: Math.floor(random() * 32),
  };
}
