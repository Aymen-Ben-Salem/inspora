import type { EffectModule } from "./types";

export type { EffectModule, EffectSetting } from "./types";

/** The effects, in the order they stack. Ticket 04 adds the 29 here, each after its origin check. */
export const EFFECTS: readonly EffectModule[] = [];
