import { describe, expect, it } from "vitest";
import { type Design, type LayerSource, CENTRED, DEFAULT_MASK, EMPTY_PAINT, MASK_GRID, MAX_LAYERS, MAX_TEXTS, initialDesign, newText } from "./design";
import { type Action, type Change, HISTORY_LIMIT, canRedo, canUndo, editorReducer, startEditor } from "./editor-state";
import { WORK_PRESETS } from "./presets";

const run = (state: ReturnType<typeof startEditor>, ...actions: Action[]) => actions.reduce(editorReducer, state);
const change = (c: Change, live?: boolean): Action => ({ type: "change", change: c, live });
const opening = () => initialDesign();
const top = (design: Design) => design.layers.at(-1)!;
let ids = 0;
/** A click on a tile in the sidebar; the layer it adds takes the id the change names. */
const tile = (source: LayerSource, id = `t${++ids}`) => change({ kind: "source", source, id });

describe("the editor's changes", () => {
  it("frames the picture: a frame, a framing kept in bounds, and the picture's centre back", () => {
    let state = run(startEditor(opening()), change({ kind: "frame", frame: "4:5" }), change({ kind: "framing", framing: { x: 3, y: -3, zoom: 9 } }));
    expect(state.present.frame).toBe("4:5");
    // within every frame's bounds; the stage fits it to the frame's shape where it draws (stage.test.ts)
    expect(state.present.framing).toEqual({ x: 0.5, y: -0.5, zoom: 4 });
    state = run(state, change({ kind: "framing", framing: CENTRED }));
    expect(state.present.framing).toEqual(CENTRED);
  });

  it("puts a new picture in, centred", () => {
    const state = run(startEditor(opening()), change({ kind: "framing", framing: { x: 0.1, y: 0, zoom: 2 } }), change({ kind: "picture", picture: { kind: "own", id: "i1" } }));
    expect(state.present.picture).toEqual({ kind: "own", id: "i1" });
    expect(state.present.framing).toEqual(CENTRED);
  });

  it("on a phone, turns Fill to Original for a picture of your own, in the same step", () => {
    const fill = { ...opening(), frame: "fill" as const };
    let state = run(startEditor(fill), change({ kind: "picture", picture: { kind: "own", id: "i1" }, phone: true }));
    expect(state.present.frame).toBe("original");
    expect(state.present.picture).toEqual({ kind: "own", id: "i1" });
    state = run(state, { type: "undo" });
    expect(state.present.frame).toBe("fill");
    expect(state.present.picture).toEqual(fill.picture);
    // a library picture, a computer, or a frame of its own: the frame stays
    expect(run(startEditor(fill), change({ kind: "picture", picture: { kind: "library", id: "x" }, phone: true })).present.frame).toBe("fill");
    expect(run(startEditor(fill), change({ kind: "picture", picture: { kind: "own", id: "i1" } })).present.frame).toBe("fill");
    expect(run(startEditor({ ...fill, frame: "4:5" }), change({ kind: "picture", picture: { kind: "own", id: "i1" }, phone: true })).present.frame).toBe("4:5");
  });

  it("adds a tile's layer on top, takes it out with a second click, and says nothing past four layers", () => {
    let state = run(startEditor({ ...opening(), layers: [] }), tile({ effect: "dither" }));
    expect(state.present.layers.map((l) => l.effect)).toEqual(["dither"]);
    state = run(state, tile({ effect: "dither" }));
    expect(state.present.layers).toEqual([]);
    for (const effect of ["halftone", "dither", "paint", "reeded"]) state = run(state, tile({ effect }));
    expect(state.present.layers).toHaveLength(MAX_LAYERS);
    const full = run(state, tile({ effect: "focus" }));
    expect(full).toBe(state);
  });

  it("gives a tile's layer the id its change names, so the same change always makes the same design", () => {
    const start = startEditor({ ...opening(), layers: [] });
    const once = run(start, tile({ effect: "dither" }, "l-picked"));
    expect(top(once.present).id).toBe("l-picked");
    // React may run a reducer twice for one action: both runs agree
    expect(run(start, tile({ effect: "dither" }, "l-picked"))).toEqual(once);
  });

  it("counts a preset's layer for its effect's tile, and its own tile takes only it out", () => {
    const preset = WORK_PRESETS.find((p) => p.effect === "halftone")!;
    let state = run(startEditor({ ...opening(), layers: [] }), tile({ preset: preset.post }), tile({ effect: "dither" }));
    expect(state.present.layers.map((l) => [l.effect, l.preset])).toEqual([["halftone", preset.post], ["dither", null]]);
    expect(run(state, tile({ preset: preset.post })).present.layers.map((l) => l.effect)).toEqual(["dither"]);
    state = run(state, tile({ effect: "halftone" }));
    expect(state.present.layers.map((l) => l.effect)).toEqual(["dither"]);
  });

  it("steps a layer to another preset, keeping its place, blend, opacity and mask", () => {
    const [first, second] = WORK_PRESETS.filter((p) => p.effect === "halftone");
    let state = run(startEditor({ ...opening(), layers: [] }), tile({ preset: first.post }));
    const id = top(state.present).id;
    state = run(state, change({ kind: "opacity", layer: id, opacity: 0.5 }), change({ kind: "swap-preset", layer: id, preset: second.post }));
    expect(top(state.present)).toMatchObject({ id, preset: second.post, opacity: 0.5 });
  });

  it("removes, hides and moves layers; the list is bottom first", () => {
    let state = startEditor({ ...opening(), layers: [] });
    for (const effect of ["halftone", "dither", "paint"]) state = run(state, tile({ effect }));
    const [a, b, c] = state.present.layers.map((l) => l.id);
    state = run(state, change({ kind: "move", layer: c, by: -2 }));
    expect(state.present.layers.map((l) => l.id)).toEqual([c, a, b]);
    state = run(state, change({ kind: "hide", layer: a, hidden: true }), change({ kind: "remove", layer: b }));
    expect(state.present.layers.map((l) => [l.id, l.hidden])).toEqual([[c, false], [a, true]]);
  });

  it("puts a tile's layer over others at its over-blend, and keeps the bottom one at Normal as layers move and go", () => {
    let state = startEditor({ ...opening(), layers: [] });
    for (const effect of ["halftone", "dither"]) state = run(state, tile({ effect }));
    const [a, b] = state.present.layers;
    expect(state.present.layers.map((l) => l.blend)).toEqual(["source-over", "multiply"]);
    state = run(state, change({ kind: "move", layer: b.id, by: -1 }));
    expect(state.present.layers.map((l) => [l.id, l.blend])).toEqual([[b.id, "source-over"], [a.id, "multiply"]]);
    state = run(state, change({ kind: "remove", layer: b.id }));
    expect(state.present.layers.map((l) => [l.id, l.blend])).toEqual([[a.id, "source-over"]]);
    // one step each, which Undo takes back
    expect(run(state, { type: "undo" }).present.layers.map((l) => [l.id, l.blend])).toEqual([[b.id, "source-over"], [a.id, "multiply"]]);
  });

  it("resets a preset's layer to the preset, keeping the colours given to it", () => {
    const preset = WORK_PRESETS.find((p) => p.effect === "halftone" && p.values.colour === "ink")!;
    let state = run(startEditor({ ...opening(), layers: [] }), tile({ preset: preset.post }));
    const id = top(state.present).id;
    const start = top(state.present);
    state = run(state, change({ kind: "value", layer: id, key: "detail", value: start.values.detail === 30 ? 31 : 30 }), change({ kind: "colours", layer: id, values: { ink: "#ff0000" } }), change({ kind: "reset", layer: id }));
    expect(top(state.present).values).toEqual({ ...start.values, ink: "#ff0000" });
    expect(top(state.present).preset).toBe(preset.post);
  });

  it("sets an effect's values: a kind brings its own defaults; Reset puts the effect and tone back", () => {
    let state = run(startEditor({ ...opening(), layers: [] }), tile({ effect: "paint" }));
    const id = top(state.present).id;
    state = run(state, change({ kind: "value", layer: id, key: "brush", value: 0.9 }), change({ kind: "tone", layer: id, tone: { contrast: 1.6 } }));
    expect(top(state.present).values.brush).toBe(0.9);
    expect(top(state.present).tone.contrast).toBe(1.6);
    state = run(state, change({ kind: "blend", layer: id, blend: "multiply" }), change({ kind: "reset", layer: id }));
    expect(top(state.present)).toMatchObject({ blend: "multiply", values: { brush: 0.5 }, tone: { contrast: 1.05 } });
  });

  it("sets colours, Custom or Original, and the palette they came from, which goes once they aren't its own", () => {
    // "7-8", one of the pool's palettes: #0b252d … #fefefe
    let state = startEditor(opening());
    const id = top(state.present).id;
    state = run(state, change({ kind: "colours", layer: id, values: { ink: "#0b252d", paper: "#fefefe", colour: "ink" }, palette: "7-8" }));
    expect(top(state.present)).toMatchObject({ values: { ink: "#0b252d", colour: "ink" }, palette: "7-8" });
    // another of its colours keeps it
    state = run(state, change({ kind: "colours", layer: id, values: { ink: "#114441" } }));
    expect(top(state.present).palette).toBe("7-8");
    // the picture's colours let it go, for good: back on Custom it doesn't return, but Undo brings it back
    state = run(state, change({ kind: "colours", layer: id, values: { colour: "image" } }));
    expect(top(state.present).palette).toBeNull();
    state = run(state, change({ kind: "colours", layer: id, values: { colour: "ink" } }));
    expect(top(state.present).palette).toBeNull();
    state = run(state, { type: "undo" }, { type: "undo" });
    expect(top(state.present).palette).toBe("7-8");
    // a colour of its own lets it go too
    state = run(state, change({ kind: "colours", layer: id, values: { paper: "#ff0000" } }));
    expect(top(state.present).palette).toBeNull();
  });

  it("keeps a layer's preset however its look and colours change, so the tile can still take it out", () => {
    const preset = WORK_PRESETS.find((p) => p.effect === "halftone" && p.values.colour === "ink")!;
    let state = run(startEditor({ ...opening(), layers: [] }), tile({ preset: preset.post }));
    const id = top(state.present).id;
    state = run(state, change({ kind: "value", layer: id, key: "detail", value: 30 }), change({ kind: "colours", layer: id, values: { ink: "#ff0000" } }));
    expect(top(state.present).preset).toBe(preset.post);
    state = run(state, tile({ preset: preset.post }));
    expect(state.present.layers).toHaveLength(0);
  });

  it("places a layer's mask and paints it along a stroke", () => {
    let state = startEditor(opening());
    const id = top(state.present).id;
    state = run(state, change({ kind: "mask", layer: id, mask: { kind: "paint" } }), change({ kind: "stroke", layer: id, stroke: { from: { x: 0.1, y: 0.5 }, to: { x: 0.9, y: 0.5 }, brush: 0.05, erase: false, aspect: 1 } }));
    const paint = top(state.present).mask.paint;
    expect(top(state.present).mask.kind).toBe("paint");
    const row = paint.slice(32 * MASK_GRID, 33 * MASK_GRID);
    expect(row.slice(8, 56)).toBe("f".repeat(48));
    state = run(state, change({ kind: "stroke", layer: id, stroke: { from: { x: 0.1, y: 0.5 }, to: { x: 0.9, y: 0.5 }, brush: 0.1, erase: true, aspect: 1 } }));
    expect(top(state.present).mask.paint).toBe(EMPTY_PAINT);
    expect(top(state.present).mask.spot).toEqual(DEFAULT_MASK.spot);
  });

  it("adds, changes and removes text blocks", () => {
    let state = startEditor(opening());
    const text = newText(state.present);
    state = run(state, change({ kind: "add-text", text }), change({ kind: "text", text: text.id, patch: { text: "Hello", size: 9 } }));
    expect(state.present.texts).toEqual([{ ...text, text: "Hello", size: 0.6 }]);
    state = run(state, change({ kind: "remove-text", text: text.id }));
    expect(state.present.texts).toEqual([]);
  });

  it("makes no step of a text change that changes nothing, cleaned or clamped", () => {
    const text = { ...newText(opening()), text: "Hello", size: 0.6 };
    const state = startEditor({ ...opening(), texts: [text] });
    for (const patch of [{ text: "Hello" }, { size: 9 }, { rotate: 360 }, { text: "Hel\u0000lo" }, {}]) expect(run(state, change({ kind: "text", text: text.id, patch }))).toBe(state);
    // nor a drag on it that ends where it began
    const dragged = run(state, change({ kind: "text", text: text.id, patch: { x: 0.2 } }, true), change({ kind: "text", text: text.id, patch: { x: text.x } }, true), { type: "commit" });
    expect(canUndo(dragged)).toBe(false);
  });

  it("puts a removed layer back at its place, keeping the changes made since", () => {
    let state = startEditor({ ...opening(), layers: [] });
    for (const effect of ["halftone", "dither", "paint"]) state = run(state, tile({ effect }));
    const [a, b, c] = state.present.layers;
    state = run(state, change({ kind: "remove", layer: b.id }), change({ kind: "opacity", layer: c.id, opacity: 0.4 }), change({ kind: "frame", frame: "1:1" }));
    state = run(state, change({ kind: "restore-layers", layers: [{ layer: b, at: 1 }] }));
    expect(state.present.layers.map((l) => l.id)).toEqual([a.id, b.id, c.id]);
    expect([top(state.present).opacity, state.present.frame]).toEqual([0.4, "1:1"]);
    // one step, which Undo takes back; and back already, it makes none
    expect(run(state, change({ kind: "restore-layers", layers: [{ layer: b, at: 1 }] }))).toBe(state);
    expect(run(state, { type: "undo" }).present.layers.map((l) => l.id)).toEqual([a.id, c.id]);
  });

  it("puts back several layers a tile took out, in their order, and none once the stack is full", () => {
    const preset = WORK_PRESETS.find((p) => p.effect === "halftone")!;
    let state = startEditor({ ...opening(), layers: [] });
    state = run(state, tile({ effect: "halftone" }), tile({ effect: "dither" }), tile({ preset: preset.post }));
    const before = state.present.layers;
    const removed = before.flatMap((layer, at) => (layer.effect === "halftone" ? [{ layer, at }] : []));
    state = run(state, tile({ effect: "halftone" }));
    expect(state.present.layers.map((l) => l.effect)).toEqual(["dither"]);
    expect(run(state, change({ kind: "restore-layers", layers: removed })).present.layers).toEqual(before);
    for (const effect of ["paint", "reeded", "focus"]) state = run(state, tile({ effect }));
    expect(run(state, change({ kind: "restore-layers", layers: removed }))).toBe(state);
  });

  it("puts a deleted text block back at its place, keeping the changes made since", () => {
    let state = startEditor(opening());
    for (let i = 0; i < 3; i++) state = run(state, change({ kind: "add-text", text: { ...newText(state.present), id: `t${i}` } }));
    const [first, second] = state.present.texts;
    state = run(state, change({ kind: "remove-text", text: second.id }), change({ kind: "text", text: first.id, patch: { text: "Kept" } }));
    state = run(state, change({ kind: "restore-text", text: second, at: 1 }));
    expect(state.present.texts.map((t) => [t.id, t.text])).toEqual([["t0", "Kept"], ["t1", second.text], ["t2", state.present.texts[2].text]]);
    expect(run(state, change({ kind: "restore-text", text: second, at: 1 }))).toBe(state);
  });

  it("holds up to four text blocks, as it holds up to four layers", () => {
    let state = startEditor(opening());
    for (let i = 0; i < MAX_TEXTS; i++) state = run(state, change({ kind: "add-text", text: { ...newText(state.present), id: `t${i}` } }));
    expect(state.present.texts).toHaveLength(MAX_TEXTS);
    const full = state;
    state = run(state, change({ kind: "add-text", text: { ...newText(state.present), id: "t-more" } }));
    expect(state).toBe(full);
  });

  it("takes a whole design: a take, a remix, a saved design", () => {
    const next = { ...opening(), frame: "x3" as const, layers: [] };
    expect(run(startEditor(opening()), change({ kind: "design", design: next })).present).toBe(next);
  });

  it("makes no step of a change that changes nothing", () => {
    const state = startEditor(opening());
    for (const c of [
      { kind: "frame", frame: "fill" },
      { kind: "remove", layer: "no-such-layer" },
      { kind: "value", layer: "no-such-layer", key: "detail", value: 1 },
      { kind: "move", layer: "l-opening", by: 1 },
      { kind: "hide", layer: "l-opening", hidden: false },
    ] as const) expect(run(state, change(c))).toBe(state);
  });
});

describe("undo and redo", () => {
  it("makes one step of a drag, whatever it passes through", () => {
    const id = "l-opening";
    let state = startEditor(opening());
    for (const v of [100, 120, 140]) state = run(state, change({ kind: "value", layer: id, key: "detail", value: v }, true));
    expect(canUndo(state)).toBe(true);
    state = run(state, { type: "commit" });
    expect(top(state.present).values.detail).toBe(140);
    // one undo takes the whole drag back, and there's nothing behind it
    state = run(state, { type: "undo" });
    expect(top(state.present).values.detail).toBe(96);
    expect(canUndo(state)).toBe(false);
    state = run(state, { type: "redo" });
    expect(top(state.present).values.detail).toBe(140);
  });

  it("drops a drag that is cancelled, leaving no step and what could be redone", () => {
    const id = "l-opening";
    let state = run(startEditor(opening()), change({ kind: "frame", frame: "1:1" }), { type: "undo" });
    const before = state.present;
    state = run(state, change({ kind: "mask", layer: id, mask: { kind: "paint" } }, true), change({ kind: "stroke", layer: id, stroke: { from: { x: 0.5, y: 0.5 }, to: { x: 0.5, y: 0.5 }, brush: 0.1, erase: false, aspect: 1 } }, true));
    expect(canRedo(state)).toBe(false);
    state = run(state, { type: "cancel" });
    expect(state.present).toBe(before);
    expect([canUndo(state), canRedo(state)]).toEqual([false, true]);
    expect(run(state, { type: "redo" }).present.frame).toBe("1:1");
  });

  it("lands a running drag as its own step before another change", () => {
    let state = run(startEditor(opening()), change({ kind: "framing", framing: { x: 0, y: 0, zoom: 2 } }, true), change({ kind: "frame", frame: "16:9" }));
    state = run(state, { type: "undo" });
    expect([state.present.frame, state.present.framing.zoom]).toEqual(["fill", 2]);
    state = run(state, { type: "undo" });
    expect([state.present.frame, state.present.framing.zoom, canUndo(state)]).toEqual(["fill", 1, false]);
  });

  it("lands a running drag before undoing it, so redo brings it back", () => {
    let state = run(startEditor(opening()), change({ kind: "framing", framing: { x: 0, y: 0, zoom: 3 } }, true), { type: "undo" });
    expect(state.present.framing.zoom).toBe(1);
    state = run(state, { type: "redo" });
    expect(state.present.framing.zoom).toBe(3);
  });

  it("leaves no step for a drag that ends where it began", () => {
    const state = run(startEditor(opening()), change({ kind: "framing", framing: { x: 0, y: 0, zoom: 2 } }, true), change({ kind: "framing", framing: CENTRED }, true), { type: "commit" });
    expect(canUndo(state)).toBe(false);
  });

  it("keeps the last hundred steps", () => {
    let state = startEditor(opening());
    for (let i = 0; i < HISTORY_LIMIT + 20; i++) state = run(state, change({ kind: "framing", framing: { x: 0, y: 0, zoom: 1 + (i % 2) } }));
    const last = state.present;
    for (let i = 0; i < HISTORY_LIMIT - 1; i++) state = run(state, { type: "undo" });
    expect(canUndo(state)).toBe(true);
    state = run(state, { type: "undo" });
    expect(canUndo(state)).toBe(false);
    for (let i = 0; i < HISTORY_LIMIT; i++) state = run(state, { type: "redo" });
    expect([state.present, canRedo(state)]).toEqual([last, false]);
  });

  it("opens on a design with nothing behind it or ahead", () => {
    const next = { ...opening(), frame: "9:16" as const };
    const state = run(startEditor(opening()), change({ kind: "frame", frame: "1:1" }), { type: "load", design: next });
    expect(state).toEqual(startEditor(next));
    expect([canUndo(state), canRedo(state)]).toEqual([false, false]);
  });
});
