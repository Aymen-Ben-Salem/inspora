import type { Works } from "@/features/tools/credits/works";
import type { Design, Layer } from "@/features/tools/effects/design";
import type { Change } from "@/features/tools/effects/editor-state";
import type { EnginePicture } from "./pictures";

/** What every panel gets from the editor: the design, ways to change it, and its picture to draw tiles on. */
export type EditorApi = {
  design: Design;
  /** A change to the design: one step, or with `live` part of a drag that lands as one step when committed. */
  change: (change: Change, live?: boolean) => void;
  commit: () => void;
  /** Takes back the drag running, leaving no step: Escape in the colour picker. */
  cancel: () => void;
  /** The layer whose settings the panels show. */
  layer: Layer | null;
  pickLayer: (id: string | null) => void;
  /**
   * Undo in a "Removed …" message: the layers taken out (each with its place in the stack, bottom first) put back,
   * keeping what changed since, and `pick` picked.
   */
  putBackLayers: (removed: readonly { layer: Layer; at: number }[], pick: string | null) => void;
  /** Hovering a choice tries it on the stage; leaving ends the try. */
  tryOn: (name: string, next: Design) => void;
  leaveTrial: () => void;
  endTrial: () => void;
  say: (text: string, undo?: () => void) => void;
  phone: boolean;
  /** The design's picture, small: tiles drawn on it (the layers' thumbnails, Variations, the preset viewer). */
  tilePicture: EnginePicture | null;
  works: Works;
};
