import type { Blend, Framing, Mask, TextBlock } from "../design";
import type { LayerLook } from "../engine/values";

// The design as the exported script takes it: everything the editor works out from the effects table done already
// (each layer's settings checked and put on their steps, its colours and tone), so the script needs none of the table.
// Types only: the script holds no code from here.

export type StandaloneLayer = {
  /** The effect's id, as the effects table and the registry name it. */
  readonly effect: string;
  /** It keeps the picture's colours: at Normal, over other layers, it works on them. */
  readonly ownColours: boolean;
  readonly look: LayerLook;
  readonly blend: Blend;
  readonly opacity: number;
  /** Its mask, a painted one's 64 × 64 cells included. */
  readonly mask: Mask;
};

export type StandaloneDesign = {
  /** The frame's width over its height; null for the picture's own shape. */
  readonly frame: number | null;
  /** How the picture sits in the frame: its centre's offset (fractions of the picture) and a zoom from 1 to 4. */
  readonly framing: Framing;
  /** Bottom first: the visible layers only. */
  readonly layers: readonly StandaloneLayer[];
  /** The text blocks, already read; sizes and places are fractions of the frame. */
  readonly texts: readonly TextBlock[];
};

/** A text font's file the script carries: its family's id, the weights the file covers, and the file as a data: URL. */
export type StandaloneFontFile = { readonly font: string; readonly weight: string; readonly url: string };

/** The fonts the script carries as data: URLs, so it loads none from anywhere. */
export type StandaloneFonts = {
  /** The effects' own type (DM Mono, weights 400 and 500), for an effect that sets type. */
  readonly mono?: { readonly 400: string; readonly 500: string };
  /** The text blocks' fonts. */
  readonly text?: readonly StandaloneFontFile[];
};
