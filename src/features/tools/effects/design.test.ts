import { describe, expect, it } from "vitest";
import {
  type Design,
  addLayer,
  addPreset,
  addText,
  clampFraming,
  clampText,
  DEFAULT_MASK,
  defaultValues,
  EMPTY_PAINT,
  frameRatio,
  heldBy,
  initialDesign,
  isShown,
  MAX_LAYERS,
  MAX_TEXTS,
  moveLayer,
  newLayer,
  ORIGINAL_MAX_RATIO,
  overBlend,
  paintMask,
  paintStroke,
  presetLayer,
  removeLayer,
  resetLayer,
  restoreLayers,
  setValue,
  SPLIT_GAP,
  swapEffect,
  startingLook,
  swapPreset,
  textColourOn,
  toggleSource,
} from "./design";
import { settleValues } from "./engine/values";
import { readDesign } from "./stored";
import { HOUSE_PRESETS, PRESET_NAMES, WORK_PRESETS, presetById, presetName } from "./presets";
import { EFFECTS, effectById } from "./table";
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

  it("puts a layer over others at Multiply on light paper, Screen on dark, Normal when it keeps the picture's colours", () => {
    let design: Design = { ...initialDesign(), layers: [] };
    // halftone on light paper, CRT on a dark bezel, Reeded glass keeping the picture's colours
    for (const effect of ["halftone", "dither", "crt", "reeded"]) design = addLayer(design, effect).design;
    expect(design.layers.map((l) => l.blend)).toEqual(["source-over", "multiply", "screen", "source-over"]);
    expect(overBlend(newLayer("crt"))).toBe("screen");
    expect(overBlend({ ...newLayer("crt"), values: { ...newLayer("crt").values, paper: "#f5f3ee" } })).toBe("multiply");
    // a preset carries no blend: over others it goes on as its effect would, and alone it is Normal
    const preset = WORK_PRESETS[0];
    expect(addPreset(initialDesign(), preset.post).layer!.blend).toBe(overBlend(presetLayer(preset)));
    expect(addPreset({ ...initialDesign(), layers: [] }, preset.post).layer!.blend).toBe("source-over");
    // a tile's layer goes on the same way
    expect(toggleSource(initialDesign(), { effect: "crt" }).added!.blend).toBe("screen");
  });

  it("keeps the bottom layer at Normal when another goes there, the old bottom taking its over-blend", () => {
    let design: Design = { ...initialDesign(), layers: [] };
    for (const effect of ["halftone", "dither", "crt"]) design = addLayer(design, effect).design;
    const [a, b, c] = design.layers;
    expect(moveLayer(design, c.id, -2).layers.map((l) => [l.id, l.blend])).toEqual([[c.id, "source-over"], [a.id, "multiply"], [b.id, "multiply"]]);
    // a move above the bottom changes no blend
    expect(moveLayer(design, c.id, -1).layers.map((l) => l.blend)).toEqual(["source-over", "screen", "multiply"]);
    // the bottom one taken out, by its row or by its tile, the next is on the picture as itself
    expect(removeLayer(design, a.id).layers.map((l) => [l.id, l.blend])).toEqual([[b.id, "source-over"], [c.id, "screen"]]);
    expect(toggleSource(design, { effect: "halftone" }).design.layers.map((l) => l.blend)).toEqual(["source-over", "screen"]);
    expect(removeLayer(design, b.id).layers.map((l) => l.blend)).toEqual(["source-over", "screen"]);
    // put back at the bottom, it is Normal again and the one it covers stacks over it
    expect(restoreLayers(removeLayer(design, a.id), [{ layer: a, at: 0 }]).layers).toEqual(design.layers);
    // a blend chosen for the bottom layer stays while it is there
    const chosen = { ...design, layers: [{ ...a, blend: "overlay" as const }, b, c] };
    expect(moveLayer(chosen, c.id, -1).layers[0].blend).toBe("overlay");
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
    // a preset's credit stays with its effect: a reset keeps it, another effect drops it
    const fromPreset = presetLayer(WORK_PRESETS[0]);
    expect(resetLayer(fromPreset).preset).toBe(WORK_PRESETS[0].post);
    expect(swapEffect(fromPreset, "pixel").preset).toBeNull();
  });

  it("resets a preset's layer to the preset's settings and tone, keeping its colours; any other to its effect's defaults", () => {
    const preset = WORK_PRESETS.find((p) => p.effect === "halftone" && p.values.colour === "ink")!;
    const start = presetLayer(preset);
    const edited = { ...setValue(start, "detail", start.values.detail === 30 ? 31 : 30), tone: { ...start.tone, contrast: 1.9 }, blend: "multiply" as const };
    const coloured = { ...edited, values: { ...edited.values, ink: "#ff0000", paper: "#00ff00" } };
    const reset = resetLayer(coloured);
    expect(reset).toMatchObject({ id: start.id, preset: preset.post, blend: "multiply", tone: start.tone });
    expect(reset.values).toEqual({ ...start.values, ink: "#ff0000", paper: "#00ff00" });
    expect(startingLook(coloured)).toEqual({ values: start.values, tone: start.tone });
    // a layer of the effect's own goes back to its defaults, colours included
    const plain = { ...newLayer("halftone"), values: { ...newLayer("halftone").values, detail: 30, ink: "#ff0000" } };
    expect(resetLayer(plain).values).toEqual(defaultValues(effectById("halftone")!));
    expect(startingLook(plain).values).toEqual(defaultValues(effectById("halftone")!));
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

  it("lays a stroke with no gaps, however quick, in the brush's own unit on any frame", () => {
    const painted = paintStroke(EMPTY_PAINT, { x: 0.05, y: 0.2 }, { x: 0.95, y: 0.8 }, 0.03, 15);
    // every cell the line passes through is painted
    for (let t = 0.02; t <= 1; t += 0.01) {
      const x = 0.05 + 0.9 * t;
      const y = 0.2 + 0.6 * t;
      expect(painted[Math.floor(y * 64) * 64 + Math.floor(x * 64)]).toBe("f");
    }
    // a stroke that doesn't move is one dab, as paintMask lays it
    expect(paintStroke(EMPTY_PAINT, { x: 0.5, y: 0.5 }, { x: 0.5, y: 0.5 }, 0.05, 15)).toBe(paintMask(EMPTY_PAINT, 0.5, 0.5, 0.05, 15));
    // on a 2:1 frame a stroke across is as long as the long side; its brush still spans twice the rows it spans columns
    const wide = paintStroke(EMPTY_PAINT, { x: 0.1, y: 0.5 }, { x: 0.9, y: 0.5 }, 0.05, 15, 2);
    const column = Array.from({ length: 64 }, (_, r) => wide[r * 64 + 32]).filter((c) => c !== "0").length;
    expect(column).toBeGreaterThanOrEqual(12);
    expect(wide.slice(32 * 64, 33 * 64).slice(8, 56)).toBe("f".repeat(48));
  });

  it("erases a stroke back to nothing", () => {
    const painted = paintStroke(EMPTY_PAINT, { x: 0.2, y: 0.3 }, { x: 0.7, y: 0.6 }, 0.04, 15);
    expect(paintStroke(painted, { x: 0.2, y: 0.3 }, { x: 0.7, y: 0.6 }, 0.12, 0)).toBe(EMPTY_PAINT);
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

  it("hold only values their effect can take as they are", () => {
    for (const preset of WORK_PRESETS) {
      const effect = effectById(preset.effect)!, settled = settleValues(effect, preset.values);
      for (const [key, value] of Object.entries(preset.values)) if (key !== "pal") expect(settled[key], `${preset.post}.${key}`).toBe(value);
    }
  });

  it("each have a short name of their own, never an effect's", () => {
    expect(Object.keys(PRESET_NAMES).sort()).toEqual(WORK_PRESETS.map((p) => p.post).sort());
    const names = WORK_PRESETS.map((p) => presetName(p.post)!);
    expect(new Set(names.map((name) => name.toLowerCase())).size).toBe(names.length);
    // no effect's name in it, word for word: "Lines" would count in "Blue Lines", "Light" not in "Safelight"
    const words = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    const effects = EFFECTS.map((e) => words(e.name));
    for (const name of names) {
      const own = words(name);
      expect(name, name).toBe(name.trim());
      expect(name.length, name).toBeLessThanOrEqual(14);
      expect(name.split(" ").length, name).toBeLessThanOrEqual(2);
      const named = effects.filter((effect) => own.some((_, i) => effect.every((word, j) => own[i + j] === word)));
      expect(named.map((effect) => effect.join(" ")), name).toEqual([]);
    }
    // a house preset goes by its effect's name, so it has none of its own; nor has an id that names nothing
    expect(presetName("house:ascii")).toBeNull();
    expect(presetName("constructor")).toBeNull();
    expect(presetName(null)).toBeNull();
  });

  it("go on top of the layers there, each layer crediting its work", () => {
    const design = initialDesign();
    const preset = WORK_PRESETS[0];
    const { design: next, layer } = addPreset(design, preset.post);
    expect(next.picture).toBe(design.picture);
    expect(next.layers.slice(0, -1)).toEqual(design.layers);
    expect(next.layers.at(-1)).toBe(layer);
    expect(layer).toMatchObject({ effect: preset.effect, preset: preset.post, values: preset.values });
    // a house preset is its effect at its defaults: its layer is the effect's own, and it isn't added as a preset
    expect(presetLayer({ effect: "ascii" }).preset).toBeNull();
    expect(addPreset(design, "house:ascii").layer).toBeNull();
    expect(presetById("house:ascii")).toEqual({ kind: "house", effect: "ascii" });
    expect(presetById("house:nope")).toBeNull();
  });
});

describe("the sidebar's tiles", () => {
  it("add an effect or a preset on top, and take it out with a second click", () => {
    const start = initialDesign();
    const preset = WORK_PRESETS[0];
    const riso = toggleSource(start, { effect: "riso" });
    expect(riso.added?.effect).toBe("riso");
    expect(riso.removed).toEqual([]);
    const both = toggleSource(riso.design, { preset: preset.post });
    expect(both.design.layers.map((l) => [l.effect, l.preset])).toEqual([["halftone", null], ["riso", null], [preset.effect, preset.post]]);
    const out = toggleSource(both.design, { effect: "riso" });
    expect(out.added).toBeNull();
    expect(out.removed).toEqual([riso.added]);
    expect(out.design.layers.map((l) => l.effect)).toEqual(["halftone", preset.effect]);
    expect(toggleSource(out.design, { preset: preset.post }).design.layers).toEqual(start.layers);
  });

  it("count a preset's layer as its effect's too, and only its own as the preset's", () => {
    const preset = WORK_PRESETS.find((p) => p.effect === "halftone")!;
    // the opening Halftone, and the preset's halftone over it
    const design = addPreset(initialDesign(), preset.post).design;
    expect(heldBy(design.layers[1], { preset: preset.post })).toBe(true);
    expect(heldBy(design.layers[1], { effect: "halftone" })).toBe(true);
    expect(heldBy(design.layers[0], { preset: preset.post })).toBe(false);
    // the preset's tile takes out its own layer; the effect's, both
    expect(toggleSource(design, { preset: preset.post }).design.layers.map((l) => l.preset)).toEqual([null]);
    const out = toggleSource(design, { effect: "halftone" });
    expect(out.removed.map((l) => l.preset)).toEqual([null, preset.post]);
    expect(out.design.layers).toEqual([]);
    // with none left on it, the effect's tile adds its own again
    expect(toggleSource(out.design, { effect: "halftone" }).added).toMatchObject({ effect: "halftone", preset: null });
  });

  it("add nothing to a full stack, and still take one out", () => {
    let design: Design = { ...initialDesign(), layers: [] };
    for (const effect of ["halftone", "dither", "reeded", "film"]) design = addLayer(design, effect).design;
    const full = toggleSource(design, { effect: "pixel" });
    expect(full).toEqual({ design, added: null, removed: [] });
    expect(toggleSource(design, { preset: WORK_PRESETS[0].post }).added).toBeNull();
    expect(toggleSource(design, { effect: "film" }).design.layers.map((l) => l.effect)).toEqual(["halftone", "dither", "reeded"]);
  });

  it("step a preset's layer to another preset, keeping its place, blend, opacity and mask", () => {
    const [a, b] = WORK_PRESETS;
    const layer = { ...presetLayer(a), blend: "multiply" as const, opacity: 0.5 };
    expect(swapPreset(layer, b.post)).toMatchObject({ id: layer.id, effect: b.effect, preset: b.post, values: b.values, blend: "multiply", opacity: 0.5 });
    expect(swapPreset(layer, "house:ascii")).toBe(layer);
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

  it("starts a block dark on a light picture and white on a dark one", () => {
    expect(textColourOn(0.8)).toBe("#111111");
    expect(textColourOn(0.2)).toBe("#ffffff");
    expect(addText(initialDesign(), 0.9).text!.colour).toBe("#111111");
    expect(addText(initialDesign(), 0.1).text!.colour).toBe("#ffffff");
    // not read (no picture on screen yet): white, as before
    expect(addText(initialDesign()).text!.colour).toBe("#ffffff");
  });

  it("has 82 fonts in the spec's six groups", () => {
    expect(FONTS).toHaveLength(82);
    expect(Object.fromEntries(FONT_GROUPS.map((g) => [g.id, FONTS.filter((f) => f.group === g.id).length]))).toEqual({ display: 23, sans: 18, serif: 15, pixel: 11, mono: 8, hand: 7 });
  });

  it("keeps the framing within every frame's bounds: a zoom from 1 to 4, the centre at most half the picture off", () => {
    expect(clampFraming({ x: 1, y: -1, zoom: 9 })).toEqual({ x: 0.5, y: -0.5, zoom: 4 });
    // how far it really moves depends on the frame's shape: the stage fits it where it draws (stage.test.ts)
    expect(clampFraming({ x: 0.3, y: 0, zoom: 1 })).toEqual({ x: 0.3, y: 0, zoom: 1 });
  });

  it("splits for X into tall parts with X's gap between them", () => {
    expect(frameRatio("x2", { w: 1, h: 1 })).toBeCloseTo((2 + SPLIT_GAP) / 2);
    expect(frameRatio("x4", { w: 1, h: 1 })).toBeCloseTo((4 + 3 * SPLIT_GAP) / 2);
    expect(frameRatio("4:5", { w: 1, h: 1 })).toBe(0.8);
    expect(frameRatio("original", { w: 2048, h: 1144 })).toBeCloseTo(2048 / 1144);
    // Original at most 5:1 either way, as in his build
    expect(frameRatio("original", { w: 10000, h: 100 })).toBe(ORIGINAL_MAX_RATIO);
    expect(frameRatio("original", { w: 100, h: 10000 })).toBe(1 / ORIGINAL_MAX_RATIO);
    expect(frameRatio("fill", { w: 1, h: 1 })).toBeNull();
  });
});

describe("a design kept in this browser", () => {
  it("reads back what it wrote", () => {
    const design = addPreset(addText(initialDesign()).design, WORK_PRESETS[3].post).design;
    expect(readDesign(JSON.parse(JSON.stringify(design)))).toEqual(design);
  });

  it("gives a design from before round 4 its preset on the first layer of the preset's effect", () => {
    const preset = WORK_PRESETS[0];
    const read = readDesign({ picture: { kind: "library", id: "owl" }, layers: [{ effect: "riso" }, { effect: preset.effect, values: preset.values, tone: preset.tone }, { effect: preset.effect }], texts: [], origin: { preset: preset.post, palette: null } })!;
    expect(read.layers.map((l) => l.preset)).toEqual([null, preset.post, null]);
  });

  it("drops or bounds anything that isn't a design", () => {
    expect(readDesign(null)).toBeNull();
    expect(readDesign({ picture: { kind: "library", id: "nope" }, layers: [], texts: [] })).toBeNull();
    expect(readDesign({ picture: { kind: "own", id: "gone" }, layers: [], texts: [] })).toBeNull();
    const read = readDesign({
      picture: { kind: "library", id: "owl" },
      frame: "<script>",
      framing: { x: 9, y: "a", zoom: 99 },
      // a preset that doesn't exist, and one made with another effect, are dropped
      layers: [{ effect: "halftone", preset: "nope", values: { detail: 1e9, shape: "star", ink: "red", __proto__: 1 }, blend: "nope", opacity: 7, mask: { kind: "paint", paint: "zz" } }, { effect: "lcd" }, { effect: "pixel", preset: WORK_PRESETS[0].post }, ...Array(9).fill({ effect: "pixel" })],
      texts: [{ text: "<b>hi</b>".repeat(40), font: "nope", colour: "javascript:" }],
      origin: { preset: "house:nope", palette: "x y" },
    })!;
    expect(read.frame).toBe("fill");
    expect(read.framing).toEqual({ x: 0.5, y: 0, zoom: 4 });
    expect(read.layers).toHaveLength(3);
    expect(read.layers.map((l) => l.preset)).toEqual([null, null, null]);
    expect(read.layers[0]).toMatchObject({ effect: "halftone", blend: "source-over", opacity: 1, mask: { kind: "paint", paint: EMPTY_PAINT } });
    const halftone = effectById("halftone")!.settings;
    expect(read.layers[0].values.detail).toBe(halftone.find((s) => s.key === "detail")!.type === "number" ? (halftone.find((s) => s.key === "detail") as { max: number }).max : 0);
    expect(read.layers[0].values.ink).toBe(defaultValues(effectById("halftone")!).ink);
    expect(read.texts[0]).toMatchObject({ font: "grotesk", colour: "#ffffff" });
    expect(read.texts[0].text).toHaveLength(200);
    expect(read.layers.map((l) => l.palette)).toEqual([null, null, null]);
    expect(read).not.toHaveProperty("origin");
  });

  it("gives a design from before ticket 13 its palette on each layer whose colours are all the palette's", () => {
    // "7-8", one of the pool's palettes
    const ownColours = { colour: "ink", ink: "#0b252d", paper: "#fefefe" };
    const read = readDesign({ picture: { kind: "library", id: "owl" }, layers: [{ effect: "halftone", values: ownColours }, { effect: "halftone" }], texts: [], origin: { palette: "7-8" } })!;
    expect(read.layers.map((l) => l.palette)).toEqual(["7-8", null]);
    // a layer names its own, kept only when the pool holds it
    const own = readDesign({ picture: { kind: "library", id: "owl" }, layers: [{ effect: "halftone", values: ownColours, palette: "7-8" }, { effect: "halftone", values: ownColours, palette: "nope" }], texts: [] })!;
    expect(own.layers.map((l) => l.palette)).toEqual(["7-8", null]);
  });
});
