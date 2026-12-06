import { expect, it } from "vitest";
import { archivePalette } from "./color/archive-palettes";
import { addColour, removeColour } from "./color/palette";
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

it("holds a visit to a colour as one step: Escape drops it without a trace, closing lands it", () => {
  let state = historyReducer(initialHistory(), { type: "edit", patch: { size: 1.4 } });
  state = historyReducer(state, { type: "undo" }); // something to redo, which a cancelled visit leaves alone
  const start = state;
  const [first, ...rest] = start.present.cols;
  state = historyReducer(state, { type: "pick", patch: { cols: ["#ff0000", ...rest] } });
  state = historyReducer(state, { type: "pick", patch: { locks: start.present.locks.map((_, i) => i === 0) } });
  expect(state.present.cols[0]).toBe("#ff0000");
  expect(state.past).toBe(start.past);
  expect(historyReducer(state, { type: "redo" })).toBe(state); // held changes will clear the redo

  const cancelled = historyReducer(state, { type: "cancel" });
  expect(cancelled.present).toBe(start.present);
  expect(cancelled.past).toBe(start.past);
  expect(historyReducer(cancelled, { type: "redo" }).present.size).toBe(1.4);

  const landed = historyReducer(state, { type: "commit" });
  expect(landed.past).toHaveLength(start.past.length + 1);
  expect(landed.future).toEqual([]);
  const undone = historyReducer(landed, { type: "undo" });
  expect(undone.present.cols[0]).toBe(first);
  expect(undone.present.locks[0]).toBe(false);
});

it("takes an added colour away on Escape, and lands a visit as its own step before another change", () => {
  const start = initialHistory();
  const added = addColour({ colours: start.present.cols, locks: start.present.locks });
  let state = historyReducer(start, { type: "pick", patch: { cols: [...added.colours], locks: [...added.locks] } });
  expect(state.present.cols).toHaveLength(start.present.cols.length + 1);
  const cancelled = historyReducer(state, { type: "cancel" });
  expect(cancelled.present).toBe(start.present);
  expect(cancelled.past).toEqual([]);

  // added and then removed in the same visit: nothing happened, so nothing lands
  const removed = removeColour(added, start.present.cols.length);
  const nothing = historyReducer(historyReducer(state, { type: "pick", patch: { cols: [...removed.colours], locks: [...removed.locks] } }), { type: "commit" });
  expect(nothing.present).toBe(start.present);
  expect(nothing.past).toEqual([]);

  state = historyReducer(state, { type: "edit", patch: { size: 1.5 } });
  expect(state.past).toHaveLength(2);
  state = historyReducer(state, { type: "undo" });
  expect(state.present.cols).toHaveLength(start.present.cols.length + 1);
  expect(state.present.size).toBe(start.present.size);
});

it("undoes a visit in one step while the picker is open, and gives the credit back when it's cancelled", () => {
  const start = initialHistory();
  const [, ...rest] = start.present.cols;
  let state = historyReducer(start, { type: "pick", patch: { cols: ["#00ff00", ...rest] } });
  state = historyReducer(state, { type: "pick", patch: { cols: ["#0000ff", ...rest] } });
  state = historyReducer(state, { type: "undo" });
  expect(state.present).toBe(start.present);
  expect(historyReducer(state, { type: "redo" }).present.cols[0]).toBe("#0000ff");

  const design = presetDesign("folio");
  let credited = historyReducer({ ...initialHistory(), present: design }, { type: "edit", patch: palettePatch(archivePalette("7-8")!, design) });
  const before = credited.present;
  credited = historyReducer(credited, { type: "pick", patch: { cols: ["#123456", ...before.cols.slice(1)] } });
  expect(credited.present.origin.palette).toBeNull();
  credited = historyReducer(credited, { type: "cancel" });
  expect(credited.present.origin.palette).toBe("7-8");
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
