import { EFFECTS } from "../effects";
import { LOOKS } from "../looks";
import type { Catalog } from "./catalog";

/**
 * Every look and effect, in the Shape menu's and the stack's orders: what the editor's renderers draw from. Kept
 * apart from the renderer, so exported code that carries one design's shaders doesn't carry all of them.
 */
export const SITE_CATALOG: Catalog = { looks: LOOKS, effects: EFFECTS };
