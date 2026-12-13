// The editor's state: the Image Effects tool design on the stage and its history, in a typed reducer, as Moving
// Backgrounds keeps its own. A change is one undo step. A drag (a slider, the framing, a mask stroke, a visit to a
// colour in the picker) sends its changes `live`: they show at once and land as one step when the drag is committed,
// or go when it is cancelled. Each change is worked out from the design as it is when it applies, so quick drags never
// build on a design that is out of date.
import {
  type Blend,
  type Design,
  type Frame,
  type Framing,
  type Layer,
  type LayerSource,
  type Mask,
  type PictureRef,
  type Stroke,
  type TextBlock,
  CENTRED,
  MASK_LEVELS,
  MAX_TEXTS,
  clampFraming,
  moveLayer,
  paintStroke,
  removeLayer,
  removeText,
  resetLayer,
  restoreLayers,
  restoreText,
  sameData,
  setValue,
  swapPreset,
  toggleSource,
  updateText,
} from "./design";
import { settleCredits } from "./credits";
import type { PresetId } from "./presets";
import type { Tone } from "./table";

/** How many steps undo keeps. */
export const HISTORY_LIMIT = 100;

export type EditorState = {
  past: readonly Design[];
  present: Design;
  future: readonly Design[];
  /** Where the running drag began: it lands as one step when committed, and cancelling it goes back here. */
  dragBase: Design | null;
};

/** A change to the design. Changes that name a layer or a text block by id do nothing once it is gone. */
export type Change =
  | { kind: "frame"; frame: Frame }
  /** Kept in bounds: a zoom from 1 to 4, the picture's centre never past its edge. */
  | { kind: "framing"; framing: Framing }
  /**
   * Another picture, centred again. On a phone (`phone`), a picture of your own taken in while the frame is Fill turns it to
   * Original, as in his build: the phone's stage is a wide band, and Fill would crop a portrait photo to it.
   */
  | { kind: "picture"; picture: PictureRef; phone?: boolean }
  /**
   * A tile in the sidebar: its layer in on top, or out when the design has it (nothing when the stack is full). The
   * layer it adds takes `id`, made by the caller: the editor picks it, and the change gives the same design each time.
   */
  | { kind: "source"; source: LayerSource; id: string }
  /** Another preset's settings on a layer, for stepping through the presets. */
  | { kind: "swap-preset"; layer: string; preset: PresetId }
  | { kind: "remove"; layer: string }
  | { kind: "hide"; layer: string; hidden: boolean }
  /** Up the stack (toward the top) for a positive `by`; the list is bottom first. */
  | { kind: "move"; layer: string; by: number }
  /** One of the effect's settings; a kind brings its own defaults. */
  | { kind: "value"; layer: string; key: string; value: number | string }
  /** The effect's settings and tone back at its defaults; a preset's layer back at the preset's, keeping its colours. */
  | { kind: "reset"; layer: string }
  | { kind: "tone"; layer: string; tone: Partial<Tone> }
  | { kind: "blend"; layer: string; blend: Blend }
  | { kind: "opacity"; layer: string; opacity: number }
  /**
   * Colours: the roles' colours and the Custom or Original switch (`colour`), and where the colours came from: a
   * palette taken from a work (its post), null for none, or left as it is when absent.
   */
  | { kind: "colours"; layer: string; values: Readonly<Record<string, string>>; palette?: string | null }
  | { kind: "mask"; layer: string; mask: Partial<Mask> }
  /** A brush stroke on the layer's painted mask, from one point of the frame to another. */
  | { kind: "stroke"; layer: string; stroke: Stroke }
  /** A text block on top; nothing when four are there. */
  | { kind: "add-text"; text: TextBlock }
  | { kind: "text"; text: string; patch: Partial<TextBlock> }
  | { kind: "remove-text"; text: string }
  /**
   * Undo in a "Removed …" or "Deleted …" message: what was taken out put back at its place (`at`, in the list as it was),
   * keeping every change made since. Nothing when it is back already or there's no room for it.
   */
  | { kind: "restore-layers"; layers: readonly { layer: Layer; at: number }[] }
  | { kind: "restore-text"; text: TextBlock; at: number }
  /** A whole design: a take, a remix, a saved design, Undo in a message. */
  | { kind: "design"; design: Design };

export type Action =
  /** A change: one step, or with `live` part of a drag that lands as one step when it is committed. */
  | { type: "change"; change: Change; live?: boolean }
  /** Lands the running drag as one step. */
  | { type: "commit" }
  /** Drops the running drag, leaving no step behind: Escape in the colour picker, a pinch while painting a mask. */
  | { type: "cancel" }
  | { type: "undo" }
  | { type: "redo" }
  /** Opens on a design (the last draft, a link) with no history behind it. */
  | { type: "load"; design: Design };

export const startEditor = (design: Design): EditorState => ({ past: [], present: design, future: [], dragBase: null });

/** Whether Undo has a step to take: one taken, or a drag still running. */
export const canUndo = (state: EditorState) => state.past.length > 0 || state.dragBase !== null;
/** Whether Redo has a step to take: one undone, with no drag running (one that lands clears what could be redone). */
export const canRedo = (state: EditorState) => state.future.length > 0 && state.dragBase === null;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** The design with one layer changed; the same design when there's no such layer or the change makes none. */
function onLayer(design: Design, id: string, change: (layer: Layer) => Layer): Design {
  const at = design.layers.findIndex((layer) => layer.id === id);
  if (at < 0) return design;
  const next = change(design.layers[at]);
  if (sameData(next, design.layers[at])) return design;
  const layers = [...design.layers];
  layers[at] = next;
  return { ...design, layers };
}

const onText = (design: Design, id: string, change: (design: Design) => Design) => (design.texts.some((t) => t.id === id) ? change(design) : design);

/**
 * What a change makes of the design, its layers' credits settled (credits.ts): a credit goes once nothing of its
 * work is left. The same object when it changes nothing, so it makes no step.
 */
export function applyChange(design: Design, change: Change): Design {
  const next = changed(design, change);
  return next === design ? design : settleCredits(next);
}

function changed(design: Design, change: Change): Design {
  switch (change.kind) {
    case "frame":
      return design.frame === change.frame ? design : { ...design, frame: change.frame };
    case "framing": {
      const framing = clampFraming(change.framing);
      return sameData(framing, design.framing) ? design : { ...design, framing };
    }
    case "picture": {
      const frame = change.phone && change.picture.kind === "own" && design.frame === "fill" ? "original" : design.frame;
      return sameData(change.picture, design.picture) && sameData(design.framing, CENTRED) && frame === design.frame ? design : { ...design, picture: change.picture, framing: CENTRED, frame };
    }
    case "source": {
      const { design: next, added, removed } = toggleSource(design, change.source, change.id);
      return added || removed.length ? next : design;
    }
    case "swap-preset":
      return onLayer(design, change.layer, (layer) => swapPreset(layer, change.preset));
    case "remove":
      return removeLayer(design, change.layer);
    case "hide":
      return onLayer(design, change.layer, (layer) => ({ ...layer, hidden: change.hidden }));
    case "move":
      return moveLayer(design, change.layer, change.by);
    case "value":
      return onLayer(design, change.layer, (layer) => setValue(layer, change.key, change.value));
    case "reset":
      return onLayer(design, change.layer, resetLayer);
    case "tone":
      return onLayer(design, change.layer, (layer) => ({ ...layer, tone: { ...layer.tone, ...change.tone } }));
    case "blend":
      return onLayer(design, change.layer, (layer) => ({ ...layer, blend: change.blend }));
    case "opacity":
      return onLayer(design, change.layer, (layer) => ({ ...layer, opacity: clamp(change.opacity, 0, 1) }));
    case "colours":
      return onLayer(design, change.layer, (layer) => ({ ...layer, values: { ...layer.values, ...change.values }, palette: change.palette === undefined ? layer.palette : change.palette }));
    case "mask":
      return onLayer(design, change.layer, (layer) => ({ ...layer, mask: { ...layer.mask, ...change.mask } }));
    case "stroke": {
      const { from, to, brush, erase, aspect } = change.stroke;
      return onLayer(design, change.layer, (layer) => ({ ...layer, mask: { ...layer.mask, paint: paintStroke(layer.mask.paint, from, to, brush, erase ? 0 : MASK_LEVELS - 1, aspect) } }));
    }
    case "add-text":
      return design.texts.length >= MAX_TEXTS || design.texts.some((t) => t.id === change.text.id) ? design : { ...design, texts: [...design.texts, change.text] };
    case "text":
      return onText(design, change.text, (d) => updateText(d, change.text, change.patch));
    case "remove-text":
      return onText(design, change.text, (d) => removeText(d, change.text));
    case "restore-layers":
      return restoreLayers(design, change.layers);
    case "restore-text":
      return restoreText(design, change.text, change.at);
    case "design":
      return change.design;
  }
}

const remember = (past: readonly Design[], ...steps: Design[]) => [...past, ...steps].slice(-HISTORY_LIMIT);

/** Lands the running drag as one step; a drag that ended where it began leaves none. */
function land(state: EditorState): EditorState {
  const base = state.dragBase;
  if (!base) return state;
  if (sameData(base, state.present)) return { ...state, present: base, dragBase: null };
  return { past: remember(state.past, base), present: state.present, future: [], dragBase: null };
}

export function editorReducer(state: EditorState, action: Action): EditorState {
  switch (action.type) {
    case "change": {
      const next = applyChange(state.present, action.change);
      if (next === state.present) return state;
      // While a drag runs, what could be redone stays until it lands: a cancelled drag leaves it.
      if (action.live) return { ...state, present: next, dragBase: state.dragBase ?? state.present };
      const from = land(state);
      return { past: remember(from.past, from.present), present: next, future: [], dragBase: null };
    }
    case "commit":
      return land(state);
    case "cancel":
      return state.dragBase ? { ...state, present: state.dragBase, dragBase: null } : state;
    case "undo": {
      // a drag still running lands first, so Redo can bring it back
      const from = land(state);
      const previous = from.past.at(-1);
      if (!previous) return from;
      return { past: from.past.slice(0, -1), present: previous, future: [from.present, ...from.future].slice(0, HISTORY_LIMIT), dragBase: null };
    }
    case "redo": {
      const [next, ...rest] = state.future;
      if (!next || state.dragBase) return state;
      return { past: remember(state.past, state.present), present: next, future: rest, dragBase: null };
    }
    case "load":
      return startEditor(action.design);
  }
}
