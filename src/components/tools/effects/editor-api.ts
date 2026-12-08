import type { Works } from "@/features/tools/backgrounds/presets/catalog-work";
import type { Design, Layer } from "@/features/tools/effects/design";
import type { Picture } from "./render";

/** What every panel gets from the editor: the design, ways to change it, and the pictures to draw tiles with. */
export type EditorApi = {
  design: Design;
  /** A new design: `live` while a drag runs (one undo step when it ends). */
  set: (next: Design, live?: boolean) => void;
  commit: () => void;
  /** The layer whose settings the panels show. */
  layer: Layer | null;
  pickLayer: (id: string | null) => void;
  setLayer: (change: (layer: Layer) => Layer, live?: boolean) => void;
  /** Hovering a choice tries it on the stage; leaving ends the try. */
  tryOn: (name: string, next: Design) => void;
  leaveTrial: () => void;
  endTrial: () => void;
  say: (text: string, undo?: () => void) => void;
  /** A control the mockup doesn't wire yet says so. */
  mockup: (what: string) => void;
  phone: boolean;
  /** Your picture, small (tiles) and at working size (the stage). */
  tilePicture: Picture | null;
  stagePicture: Picture | null;
  works: Works;
};
