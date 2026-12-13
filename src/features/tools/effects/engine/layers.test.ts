import { describe, expect, it } from "vitest";
import { type CacheBackend, createLayerCache, type StackLayer } from "./layers";

type Surface = { name: string; released: boolean };
type Layer = StackLayer & { name: string };

/** A fake engine: each surface is a name saying how it was made; every call is logged. */
function backend(log: string[]): CacheBackend<Surface, Layer> {
  return {
    ground: (base) => {
      log.push(`ground ${base}`);
      return { name: "picture", released: false };
    },
    effect: async (layer, input) => {
      log.push(`draw ${layer.name} on ${input ? input.surface.name : "picture"}`);
      return { name: `${layer.name}(${input ? input.surface.name : "picture"})`, released: false };
    },
    composite: (below, top, layer) => {
      log.push(`put ${top.name} over ${below.name} as ${layer.sits}`);
      return { name: `[${below.name} + ${top.name}]`, released: false };
    },
    release: (s) => {
      if (s.released) throw new Error(`${s.name} released twice`);
      s.released = true;
    },
    bytes: () => 10,
  };
}

const layer = (name: string, look = name, more: Partial<Layer> = {}): Layer => ({ name, look, ownColours: false, blend: "source-over", sits: "normal", ...more });
const checkpoint = async () => {};

describe("the layer cache", () => {
  it("reports a slow layer's own progress as its share of the stack, and stops it when the render is dropped", async () => {
    const log: string[] = [], reported: number[] = [], fake = backend(log);
    // the second of two layers reports halfway through its own drawing
    const slow: CacheBackend<Surface, Layer> = {
      ...fake,
      effect: async (l, input, progress) => {
        if (l.name === "B") await progress(0.5);
        return fake.effect(l, input, progress);
      },
    };
    const cache = createLayerCache<Surface, Layer>(1000);
    await cache.render("s", [layer("A"), layer("B")], slow, async (p) => void reported.push(p));
    expect(reported).toEqual([0.5, 0.75, 1]);

    const dropped = createLayerCache<Surface, Layer>(1000);
    const stop = async (p: number) => {
      if (p > 0.5) throw new Error("render superseded");
    };
    await expect(dropped.render("s", [layer("A"), layer("B")], slow, stop)).rejects.toThrow("superseded");
    expect(log.filter((l) => l === "draw B on picture")).toHaveLength(1); // B was never drawn: it stopped at its checkpoint
  });

  it("draws each layer once, then only what changed and what is above it", async () => {
    const log: string[] = [];
    const cache = createLayerCache<Surface, Layer>(1000), fake = backend(log);
    const a = layer("A"), b = layer("B"), c = layer("C");
    const first = await cache.render("1536x1024", [a, b, c], fake, checkpoint);
    expect(first.name).toBe("[[[picture + A(picture)] + B(picture)] + C(picture)]");
    expect(log.filter((l) => l.startsWith("draw"))).toEqual(["draw A on picture", "draw B on picture", "draw C on picture"]);

    log.length = 0;
    const again = await cache.render("1536x1024", [a, layer("B", "B, Detail 120"), c], fake, checkpoint);
    // layer 2 changed: it alone is drawn again; layer 3's own drawing is kept and only put back over the new layer 2
    expect(log).toEqual(["draw B on picture", "put B(picture) over [picture + A(picture)] as normal", "put C(picture) over [[picture + A(picture)] + B(picture)] as normal"]);
    expect(again.released).toBe(false);
  });

  it("redraws an own-colour layer at Normal when what is under it changes, since it works on it", async () => {
    const log: string[] = [];
    const cache = createLayerCache<Surface, Layer>(1000), fake = backend(log);
    const glass = layer("Glass", "Glass", { ownColours: true });
    await cache.render("s", [layer("Dither"), glass], fake, checkpoint);
    expect(log).toContain("draw Glass on [picture + Dither(picture)]");
    log.length = 0;
    await cache.render("s", [layer("Dither", "Dither, Bayer"), glass], fake, checkpoint);
    expect(log.filter((l) => l.startsWith("draw"))).toEqual(["draw Dither on picture", "draw Glass on [picture + Dither(picture)]"]);
    // at another blend, or with nothing under it, it works on the picture
    log.length = 0;
    await cache.render("s", [layer("Dither"), layer("Glass", "Glass", { ownColours: true, blend: "screen", sits: "screen" })], fake, checkpoint);
    expect(log.filter((l) => l.startsWith("draw"))).toEqual(["draw Glass on picture"]);
    log.length = 0;
    await cache.render("s2", [glass], fake, checkpoint);
    expect(log.filter((l) => l.startsWith("draw"))).toEqual(["draw Glass on picture"]);
  });

  it("changing a blend, an opacity or a mask redraws no effect", async () => {
    const log: string[] = [];
    const cache = createLayerCache<Surface, Layer>(1000), fake = backend(log);
    await cache.render("s", [layer("A"), layer("B")], fake, checkpoint);
    log.length = 0;
    await cache.render("s", [layer("A"), layer("B", "B", { sits: "multiply, 60%, fade" })], fake, checkpoint);
    expect(log).toEqual(["put B(picture) over [picture + A(picture)] as multiply, 60%, fade"]);
  });

  it("keeps drafts and full renders apart, and nothing is drawn twice when going back", async () => {
    const log: string[] = [];
    const cache = createLayerCache<Surface, Layer>(1000), fake = backend(log);
    const full = [layer("A"), layer("B")];
    await cache.render("full", full, fake, checkpoint);
    await cache.render("draft", [layer("A"), layer("B", "B2")], fake, checkpoint);
    log.length = 0;
    await cache.render("full", full, fake, checkpoint);
    expect(log).toEqual([]);
  });

  it("draws just the picture when no layer shows", async () => {
    const log: string[] = [];
    const out = await createLayerCache<Surface, Layer>(1000).render("s", [], backend(log), checkpoint);
    expect(out.name).toBe("picture");
  });

  it("stays within its memory, giving back the oldest surfaces first, never those of the last render", async () => {
    const log: string[] = [];
    const fake = backend(log), made: Surface[] = [];
    const tracked: CacheBackend<Surface, Layer> = { ...fake, effect: async (l, i, p) => { const s = await fake.effect(l, i, p); made.push(s); return s; } };
    const cache = createLayerCache<Surface, Layer>(50); // five surfaces of 10: one render's worth
    for (let i = 0; i < 6; i++) await cache.render("s", [layer(`L${i}`), layer("top")], tracked, checkpoint);
    const last = await cache.render("s", [layer("L5"), layer("top")], tracked, checkpoint);
    expect(last.released).toBe(false);
    // the top layer's own drawing never changed, so every render used it
    expect(made.filter((s) => s.released).map((s) => s.name)).toEqual(["L0(picture)", "L1(picture)", "L2(picture)", "L3(picture)", "L4(picture)"]);
    cache.clear(tracked);
    expect(made.every((s) => s.released)).toBe(true);
  });

  it("stays within its memory when a render is dropped or fails part way", async () => {
    const log: string[] = [];
    const fake = backend(log), made: Surface[] = [];
    const tracked: CacheBackend<Surface, Layer> = { ...fake, effect: async (l, i, p) => { const s = await fake.effect(l, i, p); made.push(s); return s; } };
    const cache = createLayerCache<Surface, Layer>(50); // five surfaces of 10: one render's worth
    await cache.render("s", [layer("L0"), layer("top")], tracked, checkpoint);
    // dropped after its last layer: it kept three more surfaces, so the cache gives back the last render's
    const dropped = async (p: number) => {
      if (p >= 1) throw new Error("dropped");
    };
    await expect(cache.render("s", [layer("L1"), layer("top")], tracked, dropped)).rejects.toThrow("dropped");
    expect(made.filter((s) => s.released).map((s) => s.name)).toEqual(["L0(picture)"]);
  });

  it("stops between layers when the render is dropped", async () => {
    const log: string[] = [];
    let calls = 0;
    const stop = async () => {
      if (++calls === 2) throw new Error("dropped");
    };
    await expect(createLayerCache<Surface, Layer>(1000).render("s", [layer("A"), layer("B"), layer("C")], backend(log), stop)).rejects.toThrow("dropped");
    expect(log.filter((l) => l.startsWith("draw"))).toEqual(["draw A on picture", "draw B on picture"]);
  });
});
