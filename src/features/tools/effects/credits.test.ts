import { describe, expect, it } from "vitest";
import { creditLine } from "../credits/credit";
import type { Work, Works } from "../credits/works";
import { type Design, type Layer, initialDesign, presetLayer, setValue } from "./design";
import { designCredits, settleLayer } from "./credits";
import { WORK_PRESETS } from "./presets";

const work = (post: string, title: string, username: string): Work => ({ post, title, creator: { name: username.toUpperCase(), username }, avatar: null, media: null });
const [first, second] = WORK_PRESETS.filter((p) => p.effect === "halftone" && p.values.colour === "ink");
const PALETTE = { post: "palette", colours: ["#101820", "#3a5a8c", "#f0e6d2"] } as const;
const works: Works = { [first.post]: work(first.post, "First work", "one"), [second.post]: work(second.post, "Second work", "two"), palette: work("palette", "Colour work", "three") };
const design = (layers: Design["layers"]): Design => ({ ...initialDesign(), layers });
const kinds = (layers: Layer[]) => designCredits(design(layers), works).map((c) => [c.kind, c.post]);
/** A layer's colours from the palette, as the Colours panel gives them: darkest to the ink, lightest to the paper. */
const paletted = (layer: Layer): Layer => ({ ...layer, palette: PALETTE.post, values: { ...layer.values, colour: "ink", ink: PALETTE.colours[0], paper: PALETTE.colours[2] } });
const settled = (layer: Layer) => settleLayer(layer, (post) => (post === PALETTE.post ? PALETTE : undefined));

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
    expect(kinds([changed, kept])).toEqual([["After", second.post], ["Started from", first.post]]);
    // a layer's blend, opacity or mask leaves its look as it was
    expect(kinds([{ ...kept, opacity: 0.4, blend: "multiply" }])).toEqual([["After", second.post]]);
  });

  it("credits a hidden layer's work no more, without forgetting it", () => {
    const hidden = { ...presetLayer(first), hidden: true };
    expect(kinds([hidden])).toEqual([]);
    expect(kinds([{ ...hidden, hidden: false }])).toEqual([["After", first.post]]);
  });

  it("credits the palette a layer's colours came from, and each work once", () => {
    const layer = paletted(presetLayer(first));
    const credits = designCredits(design([layer, { ...layer, id: "again" }]), works);
    expect(credits.map((c) => [c.kind, c.post])).toEqual([["Started from", first.post], ["Colours from", "palette"]]);
    expect(creditLine(credits)).toBe("Started from First work by @one · Colours from Colour work by @three");
    // two layers with two palettes credit both
    expect(kinds([paletted(presetLayer(first)), { ...paletted(presetLayer(second)), palette: first.post }]).map(([k]) => k)).toEqual(["Started from", "Started from", "Colours from"]);
  });

  it("credits no work that isn't public", () => {
    expect(designCredits(design([{ ...presetLayer(first), palette: "gone" }]), { palette: works.palette })).toEqual([]);
  });
});

describe("a credit's survival", () => {
  it("keeps a preset's credit while the layer keeps its look or its colours, and the layer its preset", () => {
    const preset = presetLayer(first);
    expect(settled(preset)).toBe(preset);
    // the look changed, the colours are still the work's: Started from
    const look = setValue(preset, "detail", 30);
    expect(kinds([look])).toEqual([["Started from", first.post]]);
    // the colours changed (in any order is still theirs), the look is still the work's
    const reversed = { ...preset, values: { ...preset.values, ink: preset.values.paper, paper: preset.values.ink } };
    expect(kinds([reversed])).toEqual([["Started from", first.post]]);
    const recoloured = { ...preset, values: { ...preset.values, ink: "#ff0000" } };
    expect(kinds([recoloured])).toEqual([["Started from", first.post]]);
    // both changed: nothing of the work is left, though the layer still names the preset it came from
    const neither = setValue(recoloured, "detail", 30);
    expect(kinds([neither])).toEqual([]);
    expect(settled(neither)).toBe(neither);
    // the credit is judged as the layer is now: its look back, it's the work's again
    expect(kinds([setValue(neither, "detail", Number(preset.values.detail))])).toEqual([["Started from", first.post]]);
  });

  it("counts Custom or Original as part of the colours", () => {
    const preset = presetLayer(first);
    expect(kinds([setValue(setValue(preset, "colour", "image"), "detail", 30)])).toEqual([]);
  });

  it("keeps a preset with no colours of its own only while its look is the preset's", () => {
    // an effect with no colour roles (Lens): nothing but its look is the work's
    const lensPreset = WORK_PRESETS.find((p) => p.effect === "lens")!;
    const lens = presetLayer(lensPreset);
    const lensWorks: Works = { [lensPreset.post]: work(lensPreset.post, "Lens work", "four") };
    const lensKinds = (layers: Layer[]) => designCredits(design(layers), lensWorks).map((c) => [c.kind, c.post]);
    expect(lensKinds([lens])).toEqual([["After", lensPreset.post]]);
    expect(lensKinds([setValue(lens, "refract", 0.1)])).toEqual([]);
    const defaults = presetLayer({ effect: "lens" });
    expect(lensKinds([{ ...lens, values: defaults.values, tone: defaults.tone }])).toEqual([]);
    // a preset on the picture's Original colours: the colours are the picture's, not the work's
    const originalPreset = WORK_PRESETS.find((p) => p.effect === "halftone" && p.values.colour === "image")!;
    const original = presetLayer(originalPreset);
    const originalWorks: Works = { [originalPreset.post]: work(originalPreset.post, "Original work", "five") };
    const originalKinds = (layers: Layer[]) => designCredits(design(layers), originalWorks).map((c) => [c.kind, c.post]);
    expect(originalKinds([original])).toEqual([["After", originalPreset.post]]);
    expect(originalKinds([setValue(original, "detail", Number(original.values.detail) + 20)])).toEqual([]);
    // its look kept, a colour changed: still Started from
    expect(originalKinds([{ ...original, values: { ...original.values, paper: "#ff0000" } }])).toEqual([["Started from", originalPreset.post]]);
  });

  it("credits nothing for a preset's layer put back to its effect's defaults", () => {
    const preset = presetLayer(first);
    expect(kinds([{ ...preset, values: presetLayer({ effect: preset.effect }).values, tone: presetLayer({ effect: preset.effect }).tone }])).toEqual([]);
  });

  it("keeps a palette's credit while every colour the layer shows is one of the palette's", () => {
    const layer = paletted(presetLayer(first));
    expect(settled(layer)).toBe(layer);
    // reversed, or another of its colours on a role
    expect(settled({ ...layer, values: { ...layer.values, ink: PALETTE.colours[2], paper: PALETTE.colours[0] } }).palette).toBe(PALETTE.post);
    expect(settled({ ...layer, values: { ...layer.values, ink: PALETTE.colours[1] } }).palette).toBe(PALETTE.post);
    // a colour of its own, or the picture's colours: the palette is gone
    expect(settled({ ...layer, values: { ...layer.values, ink: "#ff0000" } }).palette).toBeNull();
    expect(settled(setValue(layer, "colour", "image")).palette).toBeNull();
    // a palette the pool doesn't hold
    expect(settled({ ...layer, palette: "not-in-the-pool" }).palette).toBeNull();
  });

  it("judges a palette by the colours the layer shows now, not a role its settings hide", () => {
    const pixel = presetLayer({ effect: "pixel" });
    const layer: Layer = { ...pixel, palette: PALETTE.post, values: { ...pixel.values, gap: 0, paper: "#ff0000", pal: PALETTE.colours.join(",") } };
    // Pixel's paper shows only with a gap: without one, its colours are the palette's
    expect(settled(layer).palette).toBe(PALETTE.post);
    expect(settled({ ...layer, values: { ...layer.values, gap: 0.2 } }).palette).toBeNull();
  });

  it("drops a palette once an effect that draws along one takes the picture's instead", () => {
    const pixel = presetLayer({ effect: "pixel" });
    const paper = PALETTE.colours[0];
    const layer: Layer = { ...pixel, palette: PALETTE.post, values: { ...pixel.values, gap: 0.2, paper, pal: PALETTE.colours.slice(1).join(",") } };
    expect(settled(layer).palette).toBe(PALETTE.post);
    // From the picture: the cells take the picture's colours, and only the paper is the palette's
    expect(settled({ ...layer, values: { ...layer.values, pal: "" } }).palette).toBeNull();
  });

  it("keeps a palette on Duotone with none between its ink and paper: that is two colours, not the picture's", () => {
    const duotone = presetLayer({ effect: "duotone" });
    const layer: Layer = { ...duotone, palette: PALETTE.post, values: { ...duotone.values, ink: PALETTE.colours[0], paper: PALETTE.colours[2], pal: "" } };
    expect(settled(layer).palette).toBe(PALETTE.post);
  });
});
