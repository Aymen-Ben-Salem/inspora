import type { TextBlock } from "../design";
import type { Effect, Size } from "./effect";
import { WHOLE } from "./framing";
import { compose, type Placement, placementKey } from "./gpu/compose";
import type { Gpu, Surface } from "./gpu/gpu";
import { sample, type Source } from "./gpu/passes";
import { post } from "./gpu/tone";
import { type CacheBackend, type createLayerCache, hash, type StackLayer } from "./layers";
import type { LayerLook } from "./values";

// How a design is drawn, once its effects are loaded and its layers settled: the picture, any In text drawn into it,
// the layers through the cache, then the Inside and Over text. The engine's worker (runtime.ts) and the script the Code
// export carries (standalone/core.ts) both draw with this, so a site shows what the stage shows.

/** Puts a picture on white where it is see-through. */
export const FLATTEN = `
uniform sampler2D u_src;
void main() {
  vec4 c = texelFetch(u_src, ivec2(gl_FragCoord.xy), 0);
  o_col = vec4(c.rgb * c.a + (1.0 - c.a), 1.0); // a see-through picture sits on white
}`;

/** A decoded picture on the GPU: flattened on white, with its mip levels for sampling it down. */
export function pictureSurface(gpu: Gpu, bitmap: ImageBitmap): Surface {
  const raw = gpu.uploadImage(bitmap), flat = gpu.target(bitmap.width, bitmap.height);
  gpu.draw(FLATTEN, flat, { u_src: raw });
  gpu.release(raw);
  gpu.mipmaps(flat);
  return flat;
}

/** A layer as the stack draws it: its effect's module, its settled look and how it sits over what is under it. */
export type DrawLayer = StackLayer & LayerLook & { readonly id: string; readonly effect: Effect; readonly placement: Placement };

/** A layer ready to draw, from its effect's id and module, whether it keeps the picture's colours, and its settled look. */
export function drawLayer(id: string, effect: Effect, ownColours: boolean, look: LayerLook, placement: Placement): DrawLayer {
  return {
    ...look,
    look: JSON.stringify([id, look.values, look.tone, look.post, look.seed]), // the colours follow from the values
    ownColours,
    blend: placement.blend,
    sits: placementKey(placement),
    id,
    effect,
    placement,
  };
}

/** How text blocks are set (engine/text.ts): kept apart so a design with no text needs none of it. */
export type TextDrawing = {
  /** Blocks set on a see-through plate the frame's size; all in `ink` for the Inside letters. */
  plate(gpu: Gpu, blocks: readonly TextBlock[], size: Size, ink?: string): Surface;
  /** The plates put over `below`: the plain ground round the Inside letters, then the Over plate. */
  place(gpu: Gpu, below: Surface, plates: { ground?: Surface | null; inside?: Surface | null; over?: Surface | null }): Surface;
};

/** The text's plates: the picture with its In text, the Inside letters, the Over letters. */
export type PlateKind = "in" | "inside" | "over";

export type StackRequest = {
  /** The framed picture. */
  readonly source: Source;
  /** The size drawn now, and the full render's (a draft is the full one made smaller). */
  readonly size: Size;
  readonly full: Size;
  /** Bottom first: hidden layers and those at opacity 0 already left out. */
  readonly layers: readonly DrawLayer[];
  /** Already read (text/words.ts readTexts). */
  readonly texts: readonly TextBlock[];
  /** More that the text's look depends on (the fonts not in yet), so the plates are set again when it changes. */
  readonly textKey?: string;
  /** Wait for the GPU after each effect, for its timing. */
  readonly timed?: boolean;
};

export type StackTools = {
  readonly gpu: Gpu;
  readonly cache: ReturnType<typeof createLayerCache<Surface, DrawLayer>>;
  /** Null where the design has no text. */
  readonly text: TextDrawing | null;
  /** A plate of a kind, kept while its key stays the same; `make` sets it. */
  plate(kind: PlateKind, key: string, make: () => Surface): Surface;
  /** Gives back the plates of the kinds not in `used`. */
  dropPlates(used: ReadonlySet<PlateKind>): void;
  /** Between steps: lets a newer request or a Cancel in, with how far the stack has got, 0..1. */
  checkpoint(progress?: number): Promise<void>;
  /** Each effect's own drawing time, the first time it is drawn. */
  onEffect?(id: string, ms: number): void;
};

export type Stacked = {
  /** The stack with its text: a surface of its own when there is Inside or Over text (the caller gives it back), else `stack`. */
  final: Surface;
  /** The layers' stack, which stays the cache's. */
  stack: Surface;
  /** The Over blocks, and the key their plate is kept under (an image export's before-and-after sets them again). */
  over: readonly TextBlock[];
  overKey: string;
};

/** Draws a design's stack: its layers through the cache, its text where each block's placement says. */
export async function drawStack(tools: StackTools, request: StackRequest): Promise<Stacked> {
  const { gpu, cache, text } = tools;
  const { source, size, full, layers } = request;
  const texts = text ? request.texts : [];
  const said = (blocks: readonly TextBlock[]) => hash(JSON.stringify([blocks, size.width, size.height, request.textKey ?? ""]));
  const ins = texts.filter((t) => t.placement === "in" && t.text.trim());
  const inside = texts.filter((t) => t.placement === "inside"); // an emptied Inside block still keeps the layers to its (no) letters
  const over = texts.filter((t) => t.placement === "over" && t.text.trim());
  const used = new Set<PlateKind>([...(ins.length ? ["in" as const] : []), ...(inside.length ? ["inside" as const] : []), ...(over.length ? ["over" as const] : [])]);
  tools.dropPlates(used);
  let from = source;
  if (ins.length && text) {
    const key = `${source.key}|in ${said(ins)}`;
    const surface = tools.plate("in", key, () => {
      const ground = sample(gpu, source, size.width, size.height);
      let letters: Surface | null = null;
      try {
        letters = text.plate(gpu, ins, size);
        return text.place(gpu, ground, { over: letters });
      } finally {
        gpu.release(ground, letters);
      }
    });
    from = { surface, rect: WHOLE, key };
  }
  const backend: CacheBackend<Surface, DrawLayer> = {
    ground: () => sample(gpu, from, size.width, size.height),
    async effect(layer, input, progress) {
      const t0 = performance.now();
      const on: Source = input ? { surface: input.surface, rect: WHOLE, key: input.key } : from;
      const drawn = await layer.effect.render(gpu, { source: on, size, full, values: layer.values, colours: layer.colours, tone: layer.tone, grain: layer.post.grain, seed: layer.seed, checkpoint: progress });
      const out = post(gpu, drawn, layer.post, layer.colours.paper, layer.seed, !layer.effect.ownGrain);
      if (request.timed) gpu.sync(out);
      tools.onEffect?.(layer.id, performance.now() - t0);
      return out;
    },
    composite: (below, top, layer, ground) => compose(gpu, below, top, ground, layer.placement),
    release: (s) => gpu.release(s),
    bytes: (s) => s.bytes,
  };
  const stack = await cache.render(`${from.key}|${size.width}x${size.height}|${full.width}x${full.height}`, layers, backend, (p) => tools.checkpoint(p));
  // Inside, then Over: a new surface, given back once shown (the stack stays the cache's)
  const overKey = `over ${said(over)}`;
  let final = stack;
  if (text && (inside.length || over.length)) {
    const ground = inside.length ? sample(gpu, from, size.width, size.height) : null;
    try {
      final = text.place(gpu, stack, {
        ground,
        inside: inside.length ? tools.plate("inside", `inside ${said(inside)}`, () => text.plate(gpu, inside, size, "#000000")) : null,
        over: over.length ? tools.plate("over", overKey, () => text.plate(gpu, over, size)) : null,
      });
    } finally {
      gpu.release(ground);
    }
  }
  return { final, stack, over, overKey };
}
