import { expect, it } from "vitest";
import { archivePalette } from "./color/archive-palettes";
import { EFFECTS, LOOKS } from "./mockup-data";
import { historyReducer, initialHistory, palettePatch, presetDesign, remixDesign, shuffledColours, sortEffects, stackEffect } from "./mockup-state";
import { PRESETS } from "./presets";

it("lands a slider drag as one undo step", () => {
  let state = initialHistory();
  const start = state.present.size;
  for (const size of [1.1, 1.2, 1.3]) state = historyReducer(state, { type: "edit", patch: { size }, live: true });
  state = historyReducer(state, { type: "commit" });
  expect(state.past).toHaveLength(1);
  state = historyReducer(state, { type: "undo" });
  expect(state.present.size).toBe(start);
  state = historyReducer(state, { type: "redo" });
  expect(state.present.size).toBe(1.3);
});

it("keeps effects in the catalogue order whatever order they are added", () => {
  const ids = sortEffects([stackEffect("grain"), stackEffect("reeds"), stackEffect("bloom")]).map((e) => e.id);
  expect(ids).toEqual(["reeds", "bloom", "grain"]);
});

it("opens on Folio and draws every preset with the mockup's looks and effects", () => {
  expect(LOOKS).toHaveLength(27);
  expect(EFFECTS).toHaveLength(29);
  expect(initialHistory().present.presetSlug).toBe("folio");
  for (const preset of PRESETS) {
    const design = presetDesign(preset.id);
    expect(LOOKS.some((l) => l.id === design.look), preset.id).toBe(true);
    expect(design.effects.every((e) => EFFECTS.some((x) => x.id === e.id)), preset.id).toBe(true);
  }
});

it("settles the credit after every edit: dropped for good once neither look nor colours are the work's, back on undo", () => {
  let state = { ...initialHistory(), present: presetDesign("shader-dial") };
  state = historyReducer(state, { type: "edit", patch: { look: "mesh" } });
  expect(state.present.origin.preset).toBe("shader-dial");
  state = historyReducer(state, { type: "edit", patch: { cols: ["#000000", "#ffffff"], locks: [false, false] } });
  expect(state.present.origin.preset).toBeNull();
  state = historyReducer(state, { type: "edit", patch: { look: "satin" } });
  expect(state.present.origin.preset).toBeNull();
  state = historyReducer(historyReducer(state, { type: "undo" }), { type: "undo" });
  expect(state.present.origin.preset).toBe("shader-dial");
});

it("credits a palette while its colours stay, and Shuffle keeps locked colours", () => {
  const design = presetDesign("folio");
  let state = { ...initialHistory(), present: design };
  state = historyReducer(state, { type: "edit", patch: palettePatch(archivePalette("7-8")!, design) });
  expect(state.present.origin).toEqual({ preset: "folio", palette: "7-8" });
  state = historyReducer(state, { type: "edit", patch: { locks: [true, false, false, false, false] } });
  state = historyReducer(state, { type: "edit", patch: shuffledColours(state.present) });
  expect(state.present.cols[0]).toBe("#0b252d");
  expect(state.present.origin.palette).toBeNull();
  const remixed = remixDesign(design, [archivePalette("ui-cards")!], () => 0.3);
  expect(remixed.origin.palette).toBe("ui-cards");
  expect(remixed.cols).toEqual(archivePalette("ui-cards")!.colours);
});
