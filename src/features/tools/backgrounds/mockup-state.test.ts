import { expect, it } from "vitest";
import { historyReducer, initialHistory, sortEffects, stackEffect } from "./mockup-state";
import { EFFECTS, HOUSE_PRESETS, LOOKS, WORK_PRESETS } from "./mockup-data";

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

it("carries only the kept looks, effects and presets", () => {
  expect(LOOKS).toHaveLength(27);
  expect(EFFECTS).toHaveLength(29);
  expect(HOUSE_PRESETS).toHaveLength(54);
  expect(WORK_PRESETS).toHaveLength(34);
  expect(WORK_PRESETS.some((p) => p.slug.startsWith("x-"))).toBe(false);
  expect([...HOUSE_PRESETS, ...WORK_PRESETS].every((p) => LOOKS.some((l) => l.id === p.look))).toBe(true);
});
