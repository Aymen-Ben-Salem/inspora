import { describe, expect, it } from "vitest";
import { creditLine } from "../credits/credit";
import type { Work, Works } from "../credits/works";
import { type Design, initialDesign, presetLayer, setValue } from "./design";
import { designCredits } from "./credits";
import { WORK_PRESETS } from "./presets";

const work = (post: string, title: string, username: string): Work => ({ post, title, creator: { name: username.toUpperCase(), username }, avatar: null, media: null });
const [first, second] = WORK_PRESETS.filter((p) => p.effect === "halftone");
const works: Works = { [first.post]: work(first.post, "First work", "one"), [second.post]: work(second.post, "Second work", "two"), palette: work("palette", "Colour work", "three") };
const design = (layers: Design["layers"], palette: string | null = null): Design => ({ ...initialDesign(), layers, origin: { palette } });

describe("a design's credits", () => {
  it("credits nothing for the effects at their own settings", () => {
    expect(designCredits(initialDesign(), works)).toEqual([]);
  });

  it("credits each preset's work, top layer first, After while the layer keeps its look", () => {
    const credits = designCredits(design([presetLayer(first), presetLayer(second)]), works);
    expect(credits.map((c) => [c.kind, c.post])).toEqual([["After", second.post], ["After", first.post]]);
    expect(credits[0]).toEqual({ kind: "After", post: second.post, title: "Second work", creator: { name: "TWO", username: "two" }, href: `/posts/${second.post}` });
  });

  it("says Started from once the layer's look has changed, judged layer by layer", () => {
    const changed = setValue(presetLayer(first), "detail", 30);
    const kept = presetLayer(second);
    expect(designCredits(design([changed, kept]), works).map((c) => c.kind)).toEqual(["After", "Started from"]);
    // a layer's blend, opacity or mask leaves its look as it was
    expect(designCredits(design([{ ...kept, opacity: 0.4, blend: "multiply" }]), works).map((c) => c.kind)).toEqual(["After"]);
  });

  it("credits the palette its colours came from, and each work once", () => {
    const layer = presetLayer(first);
    const credits = designCredits(design([layer, { ...layer, id: "again" }], "palette"), works);
    expect(credits.map((c) => [c.kind, c.post])).toEqual([["After", first.post], ["Colours from", "palette"]]);
    expect(creditLine(credits)).toBe("After First work by @one · Colours from Colour work by @three");
  });

  it("credits no work that isn't public", () => {
    expect(designCredits(design([presetLayer(first)], "gone"), { palette: works.palette })).toEqual([]);
  });
});
