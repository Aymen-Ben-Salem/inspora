// The editor's state: the design on the stage and its history. A typed reducer with undo and redo, in which a
// drag (a slider, the stage's centre) shows every change at once and lands as one step when it is committed,
// and a visit to a colour in the picker is one step when the picker closes. Every change settles the design's
// origin, so its credits are right after any step, undo included.
import { type ArchivePalette, isRichPalette } from "../color/archive-palettes";
import { swatches } from "../color/palette";
import { shuffleColours } from "../color/shuffle";
import { type Origin, settleOrigin } from "./credits";
import { EFFECT_IDS, effectById, effectDefaults } from "./effects";
import type { EffectId, EffectSetting } from "./effects/types";
import type { Frame } from "./frames";
import { LOOKS, defaultExtra, lookById } from "./looks";
import type { LookId } from "./looks/types";
import type { LinkDesign } from "./code/link";
import { DEFAULT_PRESET, type Preset, presetDesign } from "./presets";

/** The design as the editor holds it: what the renderer draws, the colours' locks, the frame and where it came from. */
export type Design = {
  look: LookId;
  colours: readonly string[];
  /** One for each colour: Shuffle keeps a locked colour. The editor's own; links don't carry them. */
  locks: readonly boolean[];
  size: number;
  warp: number;
  speed: number;
  extra: number;
  seed: number;
  /** -1..1 across the frame, y downwards. */
  centre: readonly [number, number];
  mirror: readonly [boolean, boolean];
  /** In the order they stack (EFFECT_IDS). */
  effects: readonly EffectSetting[];
  frame: Frame;
  /** The preset and archive palette it came from, settled after every change: what its credits are for. */
  origin: Origin;
};

export type History = {
  past: readonly Design[];
  present: Design;
  future: readonly Design[];
  /** Where a live drag (a slider, the stage's centre) began: it lands as one step when committed. */
  draftBase: Design | null;
  /** Where the visit to a colour in the picker began: its changes are held as one step until the picker closes. */
  colourBase: Design | null;
};

export type Action =
  /** A change: one step, or with `live` part of a drag that lands as one step when committed. */
  | { type: "edit"; patch: Partial<Design>; live?: boolean }
  /** A change made in the colour picker: the colour, its lock, or the colour just added. */
  | { type: "pick"; patch: Partial<Design> }
  /** Lands a live drag, or the picker's visit when the picker closes. */
  | { type: "commit" }
  /** Escape in the picker: the visit's changes go, leaving no step behind. */
  | { type: "cancel" }
  | { type: "undo" }
  | { type: "redo" }
  /** Opens on a design (a link, the last draft) with no history behind it. */
  | { type: "load"; design: Design }
  /** Opens on the draft with the steps this tab kept around it, after a reload. */
  | { type: "resume"; past: readonly Design[]; present: Design; future: readonly Design[] };

/** How many steps undo keeps. */
const LIMIT = 100;

const stackIndex = (id: string) => (EFFECT_IDS as readonly string[]).indexOf(id);

/** Effects in the order they stack, whatever order they were added in. */
export const sortEffects = (effects: readonly EffectSetting[]): EffectSetting[] => [...effects].sort((x, y) => stackIndex(x.id) - stackIndex(y.id));

/** An effect as it comes on, for these colours (ASCII on a light palette is ink on paper). */
export function stackEffect(id: EffectId, colours: readonly string[]): EffectSetting {
  return effectDefaults(effectById(id)!, colours);
}

/** The effects with `id` taken off, or put on (in its place in the stack). */
export function toggledEffects(design: Pick<Design, "effects" | "colours">, id: EffectId): EffectSetting[] {
  return design.effects.some((e) => e.id === id) ? design.effects.filter((e) => e.id !== id) : sortEffects([...design.effects, stackEffect(id, design.colours)]);
}

/** A preset as the editor's design: its settings, the mirror off, its colours unlocked, in the frame given. */
export function fromPreset(preset: Preset, frame: Frame = "fill"): Design {
  const design = presetDesign(preset);
  return {
    ...design,
    locks: design.colours.map(() => false),
    mirror: [false, false],
    effects: sortEffects(design.effects ?? []),
    frame,
    origin: { preset: preset.id, palette: null },
  };
}

/** A link's design in the editor: its colours unlocked, its effects in their order. */
export function fromLink(link: LinkDesign): Design {
  return { ...link, locks: link.colours.map(() => false), effects: sortEffects(link.effects) };
}

/** Folio, where the editor opens. */
export const DEFAULT_DESIGN: Design = fromPreset(DEFAULT_PRESET);

export const initialHistory = (design: Design = DEFAULT_DESIGN): History => ({ past: [], present: design, future: [], draftBase: null, colourBase: null });

/** Whether Undo has a step to take: one taken, or a drag or a colour's visit still held. */
export const canUndo = (state: History) => state.past.length > 0 || state.draftBase !== null || state.colourBase !== null;
/** Whether Redo has a step to take: one undone, with nothing held (what is held clears it when it lands). */
export const canRedo = (state: History) => state.future.length > 0 && state.draftBase === null && state.colourBase === null;

/** Another look: its own setting starts where the look's does; colours and the rest stay. */
export const lookPatch = (look: LookId): Pick<Design, "look" | "extra"> => ({ look, extra: defaultExtra(lookById(look)) });

// A credit lasts while the look or colours are still the work's; once gone it stays gone (undo brings it back).
function changed(design: Design, patch: Partial<Design>): Design {
  const merged = { ...design, ...patch };
  return { ...merged, origin: settleOrigin(merged, merged.origin) };
}

const sameSwatches = (a: Design, b: Design) => a.colours.length === b.colours.length && a.colours.every((c, i) => c === b.colours[i] && a.locks[i] === b.locks[i]);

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
    case "load":
      return initialHistory(changed(action.design, {}));
    case "resume":
      return { past: action.past.slice(-LIMIT), present: changed(action.present, {}), future: action.future.slice(0, LIMIT), draftBase: null, colourBase: null };
  }
}

/** Shuffle: new colours for the unlocked swatches (OKLab, light palettes kept light). The palette's credit settles. */
export function shuffledColours(design: Pick<Design, "colours" | "locks">, random = Math.random): Pick<Design, "colours" | "locks"> {
  return shuffleColours({ colours: design.colours, locks: design.locks }, random);
}

/** An archive palette's colours, unlocked, credited to its work while they stay. */
export function palettePatch(palette: ArchivePalette, design: Pick<Design, "origin">): Pick<Design, "colours" | "locks" | "origin"> {
  const { colours, locks } = swatches(palette.colours);
  return { colours, locks, origin: { preset: design.origin.preset, palette: palette.post } };
}

/** The effect mixes Remix draws from, each as likely as the others: none, one, or two that go together. */
export const REMIX_MIXES: readonly (readonly EffectId[])[] = [
  [], [], ["grain"], ["grain"], ["bloom"], ["bloom", "grain"], ["reeds"], ["reeds", "bloom"], ["card"], ["card", "grain"],
  ["halftone"], ["ascii"], ["dither"], ["prism", "vignette"], ["ripple"], ["drops"], ["drops", "grain"], ["rain"],
  ["shatter"], ["blocks"], ["halation", "grain"], ["shade"], ["shade", "grain"], ["motes"], ["mercury"], ["soap"],
  ["relief"], ["engrave"], ["misprint"], ["isolines"], ["droste"], ["torch"], ["scan"], ["lenticular"],
];

const pick = <T>(items: readonly T[], random: () => number): T => items[Math.min(items.length - 1, Math.floor(random() * items.length))];
const hundredth = (value: number) => Math.round(value * 100) / 100;

/**
 * Remix: a new design from a colourful archive palette (one in three the other way round, for light grounds as well
 * as dark), a random look and an effect mix at its settings with random modes; a new size, warp and arrangement,
 * centred and unmirrored. The speed stays (1 if it was 0), and so does the frame. Credited to the palette's work.
 * `palettes` are the ones whose work is public; with no colourful one, the colours are shuffled instead.
 */
export function remixDesign(design: Design, palettes: readonly ArchivePalette[], random = Math.random): Design {
  const rich = palettes.filter((p) => isRichPalette(p.colours));
  const palette = rich.length ? pick(rich, random) : null;
  let colours: readonly string[];
  if (palette) colours = random() < 0.35 ? [...palette.colours].reverse() : [...palette.colours];
  else colours = shuffledColours({ colours: design.colours, locks: design.colours.map(() => false) }, random).colours;
  const look = pick(LOOKS, random);
  const effects = pick(REMIX_MIXES, random).map((id) => {
    const effect = effectById(id)!;
    return { ...effectDefaults(effect, colours), modes: effect.modes.map((mode) => Math.floor(random() * mode.options.length)) };
  });
  const remixed: Design = {
    ...design,
    look: look.id,
    extra: defaultExtra(look),
    colours,
    locks: colours.map(() => false),
    size: hundredth(0.85 + random() * 0.5),
    warp: hundredth(0.25 + random() * 0.6),
    speed: design.speed || 1,
    seed: Math.floor(random() * 256),
    centre: [0, 0],
    mirror: [false, false],
    effects: sortEffects(effects),
    origin: { preset: null, palette: palette?.post ?? null },
  };
  return { ...remixed, origin: settleOrigin(remixed, remixed.origin) };
}
