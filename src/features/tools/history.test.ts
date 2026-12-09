import { describe, expect, it } from "vitest";
import { canRedo, canUndo, historyReducer, startHistory } from "./history";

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
