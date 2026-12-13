// The layer cache: each layer's drawing and each step of the stack is kept, keyed by everything it depends on, so a
// change to one layer draws only that layer again and puts the ones above it back over it. A layer above is drawn
// again only when it works on what is under it: an effect that keeps the picture's own colours, at Normal, over other
// layers (his stack.js, Nov 26: Glass over Dither works on the dots, not the photo).
//
// Generic over the surface, so the tests run it with fake effects; the worker runs it with GPU textures.

/** A layer as the cache sees it. Hidden layers and layers at opacity 0 are left out before it is asked. */
export type StackLayer = {
  /** Everything the layer's own drawing depends on (effect, settings, colours, tone, seed), as a stable string. */
  readonly look: string;
  /** Its effect keeps the picture's colours: at Normal, over other layers, it works on them. */
  readonly ownColours: boolean;
  readonly blend: string;
  /** How it is put over what is under it (blend, opacity and mask), as a stable string. */
  readonly sits: string;
};

export interface CacheBackend<S, L extends StackLayer> {
  /** The framed picture, the ground under every layer. */
  ground(base: string): S;
  /**
   * Draws a layer's effect, on the picture (input null) or on what is under it, named by its key for caches. A slow
   * effect calls `progress` between steps with how far it is, 0..1: the render's checkpoint, which throws once the
   * render is dropped.
   */
  effect(layer: L, input: { surface: S; key: string } | null, progress: (share: number) => Promise<void>): Promise<S>;
  /** Puts a layer's drawing over what is under it, with its blend, opacity and mask (a Tone mask reads the ground). */
  composite(below: S, top: S, layer: L, ground: S): S;
  release(surface: S): void;
  bytes(surface: S): number;
}

/** Whether a layer works on what is under it rather than on the picture. */
export const worksOnBelow = (layer: StackLayer, index: number) => index > 0 && layer.ownColours && layer.blend === "source-over";

/** A short, stable name for a long key (cyrb53). */
export function hash(text: string): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export function createLayerCache<S, L extends StackLayer>(budgetBytes: number) {
  type Entry = { surface: S; bytes: number; used: number };
  const entries = new Map<string, Entry>();
  let clock = 0;

  const take = (key: string): S | null => {
    const entry = entries.get(key);
    if (!entry) return null;
    entry.used = clock;
    return entry.surface;
  };
  const keep = (key: string, surface: S, backend: CacheBackend<S, L>) => {
    entries.set(key, { surface, bytes: backend.bytes(surface), used: clock });
    return surface;
  };

  /** Gives back the oldest surfaces until the cache fits its memory; never those this render used. */
  const trim = (backend: CacheBackend<S, L>) => {
    let total = 0;
    for (const entry of entries.values()) total += entry.bytes;
    if (total <= budgetBytes) return;
    const old = [...entries].filter(([, e]) => e.used < clock).sort((a, b) => a[1].used - b[1].used);
    for (const [key, entry] of old) {
      if (total <= budgetBytes) break;
      entries.delete(key);
      backend.release(entry.surface);
      total -= entry.bytes;
    }
  };

  return {
    /**
     * The stack drawn: the picture under the layers, bottom first. `base` names the picture, its framing and the
     * size (a draft and a full render keep apart). The surface it returns stays the cache's.
     */
    async render(base: string, layers: readonly L[], backend: CacheBackend<S, L>, checkpoint: (progress: number) => Promise<void>): Promise<S> {
      clock++;
      const groundKey = `ground|${base}`;
      // each step's key: the layer's own drawing, then the stack up to it
      const steps: { layer: L; own: string; stack: string; onBelow: boolean }[] = [];
      let below = groundKey;
      layers.forEach((layer, i) => {
        const onBelow = worksOnBelow(layer, i);
        const own = hash(`${layer.look}|on|${onBelow ? below : groundKey}`);
        const stack = hash(`${below}|${own}|${layer.sits}`);
        steps.push({ layer, own, stack, onBelow });
        below = stack;
      });
      // start from the highest step already drawn
      let from = steps.length - 1;
      while (from >= 0 && !entries.has(steps[from].stack)) from--;
      const ground = () => take(groundKey) ?? keep(groundKey, backend.ground(base), backend);
      // trimmed however the render ends: one dropped or failed part way has still kept what it drew
      try {
        let surface = from >= 0 ? take(steps[from].stack)! : ground();
        for (let i = from + 1; i < steps.length; i++) {
          const { layer, own, stack, onBelow } = steps[i];
          const progress = (share: number) => checkpoint((i + Math.min(1, Math.max(0, share))) / steps.length);
          const drawn = take(own) ?? keep(own, await backend.effect(layer, onBelow ? { surface, key: steps[i - 1].stack } : null, progress), backend);
          surface = keep(stack, backend.composite(surface, drawn, layer, ground()), backend);
          await checkpoint((i + 1) / steps.length);
        }
        return surface;
      } finally {
        trim(backend);
      }
    },
    /** Gives back every surface (a new picture, a lost context). */
    clear(backend: Pick<CacheBackend<S, L>, "release">) {
      for (const entry of entries.values()) backend.release(entry.surface);
      entries.clear();
    },
  };
}
