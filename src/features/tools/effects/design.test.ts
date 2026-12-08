import { describe, expect, it } from "vitest";
import {
  type Design,
  addLayer,
  addText,
  applyPreset,
  clampFraming,
  clampText,
  DEFAULT_MASK,
  defaultValues,
  EMPTY_PAINT,
  frameRatio,
  initialDesign,
  isShown,
  MAX_LAYERS,
  MAX_TEXTS,
  moveLayer,
  newLayer,
  paintMask,
  setValue,
  SPLIT_GAP,
  swapEffect,
} from "./design";
import { canRedo, canUndo, historyReducer, startHistory } from "./history";
import { readDesign } from "./stored";
import { HOUSE_PRESETS, WORK_PRESETS, presetById } from "./presets";
import { effectById } from "./table";
import { FONT_GROUPS, FONTS } from "./text/fonts";

describe("a design's layers", () => {
  it("stacks up to four, bottom first, and moves them", () => {
    let design: Design = { ...initialDesign(), layers: [] };
    for (const effect of ["halftone", "dither", "reeded", "film", "pixel"]) design = addLayer(design, effect).design;
    expect(design.layers.map((l) => l.effect)).toEqual(["halftone", "dither", "reeded", "film"]);
    expect(addLayer(design, "pixel").layer).toBeNull();
    expect(design.layers).toHaveLength(MAX_LAYERS);
    const top = design.layers[3].id;
    expect(moveLayer(design, top, -3).layers.map((l) => l.effect)).toEqual(["film", "halftone", "dither", "reeded"]);
    expect(moveLayer(design, top, 1)).toBe(design);
  });

  it("starts a layer at its effect's defaults, colours included", () => {
    const layer = newLayer("stipple");
    expect(layer.values).toEqual(defaultValues(effectById("stipple")!));
    expect(layer.values).toMatchObject({ detail: 170, colour: "ink", ink: "#1e1e1d", paper: "#f5f3ee" });
    expect(layer.mask).toBe(DEFAULT_MASK);
  });

  it("brings a kind's own defaults with it, and puts them back for another kind", () => {
    const holo = effectById("holo")!;
    const kind = holo.settings.find((s) => s.key === "pattern");
    if (kind?.type !== "choice" || !kind.brings) throw new Error("holo's pattern brings its defaults");
    const [first, second] = Object.keys(kind.brings);
    const layer = setValue(newLayer("holo"), "pattern", first);
    expect(layer.values).toMatchObject(kind.brings[first]);
    const back = setValue(layer, "pattern", second);
    expect(back.values).toMatchObject(kind.brings[second]);
    const base = defaultValues(holo);
    for (const key of Object.keys(kind.brings[first]).filter((k) => !(k in kind.brings![second]))) expect(back.values[key]).toBe(base[key]);
  });

  it("shows a setting only when its condition holds", () => {
    expect(isShown(undefined, {})).toBe(true);
    expect(isShown([{ key: "mode", is: ["rays"] }], { mode: "rays" })).toBe(true);
    expect(isShown([{ key: "mode", not: ["bloom"] }], { mode: "bloom" })).toBe(false);
    expect(isShown([{ key: "gap", above: 0 }], { gap: 0 })).toBe(false);
  });

  it("keeps blend, opacity and mask when the effect changes", () => {
    const layer = { ...newLayer("halftone"), blend: "multiply" as const, opacity: 0.5 };
    expect(swapEffect(layer, "pixel")).toMatchObject({ id: layer.id, effect: "pixel", blend: "multiply", opacity: 0.5 });
  });

  it("paints a mask in 64 × 64 cells of 16 levels", () => {
    const painted = paintMask(EMPTY_PAINT, 0.5, 0.5, 0.05, 15);
    expect(painted).toHaveLength(64 * 64);
    expect(painted[32 * 64 + 32]).toBe("f");
    expect(painted[0]).toBe("0");
    expect(paintMask(painted, 0.5, 0.5, 0.05, 0)[32 * 64 + 32]).toBe("0");
  });

  it("keeps the brush round on a wide frame", () => {
    // a 2:1 frame: a cell is twice as wide as it is tall, so the brush spans twice the rows it spans columns
    const painted = paintMask(EMPTY_PAINT, 0.5, 0.5, 0.1, 15, 1, 2);
    const row = painted.slice(32 * 64, 33 * 64).replace(/0/g, "").length;
    const column = Array.from({ length: 64 }, (_, r) => painted[r * 64 + 32]).filter((c) => c !== "0").length;
    expect(column / row).toBeCloseTo(2, 0);
  });
});

describe("presets", () => {
  it("are our nine house processes and looks after works, each on a known effect", () => {
    expect(HOUSE_PRESETS).toHaveLength(9);
    expect(WORK_PRESETS.length).toBeGreaterThan(60);
    expect(new Set(WORK_PRESETS.map((p) => p.post)).size).toBe(WORK_PRESETS.length);
    for (const preset of WORK_PRESETS) {
      const effect = effectById(preset.effect);
      expect(effect, preset.post).toBeDefined();
      const keys = new Set(Object.keys(defaultValues(effect!)).concat(effect!.colours.palette ? ["pal"] : []));
      for (const key of Object.keys(preset.values)) expect(keys.has(key), `${preset.post}.${key}`).toBe(true);
    }
  });

  it("puts one layer of the preset's look on the picture you have", () => {
    const design = initialDesign();
    const preset = WORK_PRESETS[0];
    const next = applyPreset(design, preset.post);
    expect(next.picture).toBe(design.picture);
    expect(next.layers).toHaveLength(1);
    expect(next.layers[0]).toMatchObject({ effect: preset.effect, values: preset.values });
    expect(next.origin.preset).toBe(preset.post);
    expect(presetById("house:ascii")).toEqual({ kind: "house", effect: "ascii" });
    expect(presetById("house:nope")).toBeNull();
  });
});

describe("text blocks and framing", () => {
  it("holds four blocks of up to 200 characters, in a font's own weights", () => {
    let design = initialDesign();
    for (let i = 0; i < 5; i++) design = addText(design).design;
    expect(design.texts).toHaveLength(MAX_TEXTS);
    const block = clampText({ ...design.texts[0], text: "x".repeat(300), font: "anton", weight: 900 });
    expect(block.text).toHaveLength(200);
    expect(block.weight).toBe(400);
  });

  it("has 82 fonts in the spec's six groups", () => {
    expect(FONTS).toHaveLength(82);
    expect(Object.fromEntries(FONT_GROUPS.map((g) => [g.id, FONTS.filter((f) => f.group === g.id).length]))).toEqual({ display: 23, sans: 18, serif: 15, pixel: 11, mono: 8, hand: 7 });
  });

  it("zooms up to 4× and never pans past the picture's edge", () => {
    expect(clampFraming({ x: 1, y: -1, zoom: 9 })).toEqual({ x: 0.375, y: -0.375, zoom: 4 });
    expect(clampFraming({ x: 0.3, y: 0, zoom: 1 })).toEqual({ x: 0, y: 0, zoom: 1 });
  });

  it("splits for X into tall parts with X's gap between them", () => {
    expect(frameRatio("x2", { w: 1, h: 1 })).toBeCloseTo((2 + SPLIT_GAP) / 2);
    expect(frameRatio("x4", { w: 1, h: 1 })).toBeCloseTo((4 + 3 * SPLIT_GAP) / 2);
    expect(frameRatio("4:5", { w: 1, h: 1 })).toBe(0.8);
    expect(frameRatio("original", { w: 2048, h: 1144 })).toBeCloseTo(2048 / 1144);
    expect(frameRatio("fill", { w: 1, h: 1 })).toBeNull();
  });
});

describe("undo and redo", () => {
  it("makes one step of a drag, and drops a drag that is undone", () => {
    let state = startHistory(0);
    for (const v of [1, 2, 3]) state = historyReducer(state, { type: "set", next: v, live: true });
    state = historyReducer(state, { type: "commit" });
    expect(state).toMatchObject({ past: [0], present: 3, base: null });
    state = historyReducer(state, { type: "set", next: 4, live: true });
    state = historyReducer(state, { type: "undo" });
    expect(state).toMatchObject({ past: [0], present: 3, base: null });
    state = historyReducer(state, { type: "undo" });
    expect(state.present).toBe(0);
    expect(canRedo(state)).toBe(true);
    state = historyReducer(state, { type: "redo" });
    expect(state.present).toBe(3);
    state = historyReducer(state, { type: "set", next: 5 });
    expect([state.present, canUndo(state), canRedo(state)]).toEqual([5, true, false]);
  });

  it("lands a running drag as its own step before a separate change", () => {
    let state = startHistory("a");
    state = historyReducer(state, { type: "set", next: "b", live: true });
    state = historyReducer(state, { type: "set", next: "c" });
    expect(state).toMatchObject({ past: ["a", "b"], present: "c", base: null });
  });
});

describe("a design kept in this browser", () => {
  it("reads back what it wrote", () => {
    const design = applyPreset(addText(initialDesign()).design, WORK_PRESETS[3].post);
    expect(readDesign(JSON.parse(JSON.stringify(design)))).toEqual(design);
  });

  it("drops or bounds anything that isn't a design", () => {
    expect(readDesign(null)).toBeNull();
    expect(readDesign({ picture: { kind: "library", id: "nope" }, layers: [], texts: [] })).toBeNull();
    expect(readDesign({ picture: { kind: "own", id: "gone" }, layers: [], texts: [] })).toBeNull();
    const read = readDesign({
      picture: { kind: "library", id: "owl" },
      frame: "<script>",
      framing: { x: 9, y: "a", zoom: 99 },
      layers: [{ effect: "halftone", values: { detail: 1e9, shape: "star", ink: "red", __proto__: 1 }, blend: "nope", opacity: 7, mask: { kind: "paint", paint: "zz" } }, { effect: "lcd" }, ...Array(9).fill({ effect: "pixel" })],
      texts: [{ text: "<b>hi</b>".repeat(40), font: "nope", colour: "javascript:" }],
      origin: { preset: "house:nope", palette: "x y" },
    })!;
    expect(read.frame).toBe("fill");
    expect(read.framing).toEqual({ x: 0.375, y: 0, zoom: 4 });
    expect(read.layers).toHaveLength(3);
    expect(read.layers[0]).toMatchObject({ effect: "halftone", blend: "source-over", opacity: 1, mask: { kind: "paint", paint: EMPTY_PAINT } });
    const halftone = effectById("halftone")!.settings;
    expect(read.layers[0].values.detail).toBe(halftone.find((s) => s.key === "detail")!.type === "number" ? (halftone.find((s) => s.key === "detail") as { max: number }).max : 0);
    expect(read.layers[0].values.ink).toBe(defaultValues(effectById("halftone")!).ink);
    expect(read.texts[0]).toMatchObject({ font: "grotesk", colour: "#ffffff" });
    expect(read.texts[0].text).toHaveLength(200);
    expect(read.origin).toEqual({ preset: null, palette: null });
  });
});
