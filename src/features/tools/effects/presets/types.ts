import type { Tone } from "../table";

/** What a layer holds for its effect: its settings and colours, by key (as the effect table names them). */
export type LayerValues = Readonly<Record<string, number | string>>;

/** A ready-made look after a catalog work: one effect with its settings, colours and tone. */
export type EffectPreset = {
  /** The work it is after, by its catalog slug: credited "After <title> by <creator>", hidden while the work isn't public. */
  post: string;
  /** The library picture its tile is drawn on. */
  image: string;
  effect: string;
  values: LayerValues;
  tone?: Partial<Tone>;
};
