import type { EffectModule, EffectSetting } from "../effects/types";
import type { Look } from "../looks/types";

// What a renderer can draw: its looks and effects as the GPU needs them, nothing of the editor's words, palettes
// or tiles. The editor hands every renderer the site's full catalog (site-catalog.ts); exported code carries only
// its design's look and effects, so a page with one background ships one look's shaders. The renderer and the
// player import nothing else of the looks and effects, which keeps the exported runtime small.

/** A look as the renderer runs it. */
export type LookProgram = Pick<Look, "glsl" | "prePass"> & { id: string };

/** An effect as the renderer runs it. */
export type EffectProgram = Pick<EffectModule, "id" | "stage" | "glsl" | "blur" | "glyphs" | "everyFrame">;

/**
 * The looks and effects a renderer can draw. Effects are in the order they stack (the effects list's order): the
 * renderer runs a design's effects in this order, whatever order the design lists them in.
 */
export type Catalog = { looks: readonly LookProgram[]; effects: readonly EffectProgram[] };

/** The look with this id, or the catalog's first (the editor's is Folio) for an id it doesn't have. */
export function lookIn(catalog: Catalog, id: string): LookProgram {
  return catalog.looks.find((look) => look.id === id) ?? catalog.looks[0];
}

/** The effect with this id, or undefined. */
export function effectIn(catalog: Catalog, id: string): EffectProgram | undefined {
  return catalog.effects.find((effect) => effect.id === id);
}

/** Whether a design changes on every frame even when its loop stands still (an effect such as grain is on). */
export function changesEveryFrameIn(catalog: Catalog, effects: readonly EffectSetting[] | undefined): boolean {
  return Boolean(effects?.some((setting) => effectIn(catalog, setting.id)?.everyFrame));
}

/** Only what the renderer runs of a look, as plain data: what an export writes out. */
export function lookProgram(look: LookProgram): LookProgram {
  return { id: look.id, glsl: look.glsl, ...(look.prePass ? { prePass: { height: look.prePass.height } } : {}) };
}

/** Only what the renderer runs of an effect, as plain data. */
export function effectProgram(effect: EffectProgram): EffectProgram {
  return {
    id: effect.id,
    stage: effect.stage,
    ...(effect.blur ? { blur: effect.blur } : {}),
    ...(effect.glyphs ? { glyphs: true } : {}),
    ...(effect.everyFrame ? { everyFrame: true } : {}),
    glsl: effect.glsl,
  };
}
