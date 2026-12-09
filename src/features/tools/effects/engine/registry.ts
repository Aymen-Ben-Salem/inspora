import type { Effect } from "./effect";

// The registry: every built effect's module, each its own download (its own chunk), fetched the first time a layer
// uses it. Worker code only: the page never imports an effect. An effect is built when its table row has no
// `unbuilt` mark; registry.test.ts holds the two lists together.

const MODULES: Readonly<Record<string, () => Promise<{ default: Effect }>>> = {
  halftone: () => import("../effects/halftone"),
  dither: () => import("../effects/dither"),
  paint: () => import("../effects/paint"),
  reeded: () => import("../effects/glass"),
  focus: () => import("../effects/focus"),
};

/** The ids the registry can load, in no particular order. */
export const registeredIds = (): readonly string[] => Object.keys(MODULES);

const loading = new Map<string, Promise<Effect>>();

/** An effect's module, downloaded on first use; null for an id with none (an effect not built yet). */
export function loadEffect(id: string): Promise<Effect> | null {
  const load = Object.hasOwn(MODULES, id) ? MODULES[id] : undefined;
  if (!load) return null;
  let found = loading.get(id);
  if (!found) {
    found = load().then((m) => m.default);
    found.catch(() => loading.delete(id)); // a failed download can be tried again
    loading.set(id, found);
  }
  return found;
}
