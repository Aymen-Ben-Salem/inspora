import { describe, expect, it } from "vitest";
import { ARCHIVE_PALETTES, archivePalette, isRichPalette } from "../color/archive-palettes";
import { addColour, removeColour } from "../color/palette";
import { PALETTE_POOL, poolPalette } from "../color/palette-pool";
import { decodeDesign, encodeDesign } from "./code/link";
import { EFFECT_IDS, effectById } from "./effects";
import {
  DEFAULT_DESIGN,
  REMIX_MIXES,
  canRedo,
  canUndo,
  fromLink,
  fromPreset,
  historyReducer,
  initialHistory,
  lookPatch,
  palettePatch,
  remixDesign,
  shuffledColours,
  sortEffects,
  stackEffect,
  toggledEffects,
} from "./editor-state";
import { LOOK_IDS } from "./looks/types";
import { PRESETS, presetById, sameAsPreset } from "./presets";

const preset = (id: string) => fromPreset(presetById(id)!);

describe("history", () => {
  it("says when Undo and Redo have a step to take", () => {
    let state = initialHistory();
    expect([canUndo(state), canRedo(state)]).toEqual([false, false]);
    state = historyReducer(state, { type: "edit", patch: { size: 1.2 }, live: true }); // a drag still going
    expect([canUndo(state), canRedo(state)]).toEqual([true, false]);
    state = historyReducer(historyReducer(state, { type: "commit" }), { type: "undo" });
    expect([canUndo(state), canRedo(state)]).toEqual([false, true]);
    state = historyReducer(state, { type: "pick", patch: { colours: ["#ff0000", ...state.present.colours.slice(1)] } }); // a colour being tried
    expect([canUndo(state), canRedo(state)]).toEqual([true, false]);
  });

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

  it("steps through frames, presets and mirrors like any other change", () => {
    let state = initialHistory();
    state = historyReducer(state, { type: "edit", patch: { frame: "hero" } });
    state = historyReducer(state, { type: "edit", patch: { ...preset("night-drive"), frame: state.present.frame } });
    state = historyReducer(state, { type: "edit", patch: { mirror: [true, false] } });
    expect(state.present).toMatchObject({ frame: "hero", look: preset("night-drive").look, mirror: [true, false] });
    state = historyReducer(historyReducer(state, { type: "undo" }), { type: "undo" });
    expect(state.present).toMatchObject({ frame: "hero", look: "folio" });
    state = historyReducer(state, { type: "undo" });
    expect(state.present.frame).toBe("fill");
  });

  it("holds a visit to a colour as one step: Escape drops it without a trace, closing lands it", () => {
    let state = historyReducer(initialHistory(), { type: "edit", patch: { size: 1.4 } });
    state = historyReducer(state, { type: "undo" }); // something to redo, which a cancelled visit leaves alone
    const start = state;
    const [first, ...rest] = start.present.colours;
    state = historyReducer(state, { type: "pick", patch: { colours: ["#ff0000", ...rest] } });
    state = historyReducer(state, { type: "pick", patch: { locks: start.present.locks.map((_, i) => i === 0) } });
    expect(state.present.colours[0]).toBe("#ff0000");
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
    expect(undone.present.colours[0]).toBe(first);
    expect(undone.present.locks[0]).toBe(false);
  });

  it("takes an added colour away on Escape, and lands a visit as its own step before another change", () => {
    const start = initialHistory();
    const added = addColour({ colours: start.present.colours, locks: start.present.locks });
    let state = historyReducer(start, { type: "pick", patch: added });
    expect(state.present.colours).toHaveLength(start.present.colours.length + 1);
    const cancelled = historyReducer(state, { type: "cancel" });
    expect(cancelled.present).toBe(start.present);
    expect(cancelled.past).toEqual([]);

    // added and then removed in the same visit: nothing happened, so nothing lands
    const removed = removeColour(added, start.present.colours.length);
    const nothing = historyReducer(historyReducer(state, { type: "pick", patch: removed }), { type: "commit" });
    expect(nothing.present).toBe(start.present);
    expect(nothing.past).toEqual([]);

    state = historyReducer(state, { type: "edit", patch: { size: 1.5 } });
    expect(state.past).toHaveLength(2);
    state = historyReducer(state, { type: "undo" });
    expect(state.present.colours).toHaveLength(start.present.colours.length + 1);
    expect(state.present.size).toBe(start.present.size);
  });

  it("undoes a visit in one step while the picker is open, and gives the credit back when it's cancelled", () => {
    const start = initialHistory();
    const [, ...rest] = start.present.colours;
    let state = historyReducer(start, { type: "pick", patch: { colours: ["#00ff00", ...rest] } });
    state = historyReducer(state, { type: "pick", patch: { colours: ["#0000ff", ...rest] } });
    state = historyReducer(state, { type: "undo" });
    expect(state.present).toBe(start.present);
    expect(historyReducer(state, { type: "redo" }).present.colours[0]).toBe("#0000ff");

    const design = preset("folio");
    let credited = historyReducer(initialHistory(design), { type: "edit", patch: palettePatch(archivePalette("7-8")!, design) });
    const before = credited.present;
    credited = historyReducer(credited, { type: "pick", patch: { colours: ["#123456", ...before.colours.slice(1)] } });
    expect(credited.present.origin.palette).toBeNull();
    credited = historyReducer(credited, { type: "cancel" });
    expect(credited.present.origin.palette).toBe("7-8");
  });

  it("opens on a loaded design with nothing to undo, its credit settled", () => {
    let state = historyReducer(initialHistory(), { type: "edit", patch: { size: 1.7 } });
    const loaded = { ...preset("shader-dial"), look: "mesh" as const, colours: ["#000000", "#ffffff"], locks: [false, false] };
    state = historyReducer(state, { type: "load", design: loaded });
    expect(state.past).toEqual([]);
    expect(state.future).toEqual([]);
    expect(state.present.origin.preset).toBeNull();
  });

  it("resumes the steps a tab kept around its draft, with undo and redo working as before", () => {
    let state = initialHistory();
    for (const seed of [1, 2, 3]) state = historyReducer(state, { type: "edit", patch: { seed } });
    state = historyReducer(state, { type: "undo" });
    const resumed = historyReducer(initialHistory(), { type: "resume", past: state.past, present: state.present, future: state.future });
    expect(resumed.present.seed).toBe(2);
    expect(historyReducer(resumed, { type: "redo" }).present.seed).toBe(3);
    expect(historyReducer(resumed, { type: "undo" }).present.seed).toBe(1);
    expect(resumed.draftBase).toBeNull();
  });

  it("keeps a hundred steps", () => {
    let state = initialHistory();
    for (let i = 0; i < 150; i++) state = historyReducer(state, { type: "edit", patch: { seed: i + 1 } });
    expect(state.past).toHaveLength(100);
  });
});

describe("credits", () => {
  it("settles after every edit: dropped for good once neither look nor colours are the work's, back on undo", () => {
    let state = initialHistory(preset("shader-dial"));
    state = historyReducer(state, { type: "edit", patch: lookPatch("mesh") });
    expect(state.present.origin.preset).toBe("shader-dial");
    state = historyReducer(state, { type: "edit", patch: { colours: ["#000000", "#ffffff"], locks: [false, false] } });
    expect(state.present.origin.preset).toBeNull();
    state = historyReducer(state, { type: "edit", patch: { look: "satin" } });
    expect(state.present.origin.preset).toBeNull();
    state = historyReducer(historyReducer(state, { type: "undo" }), { type: "undo" });
    expect(state.present.origin.preset).toBe("shader-dial");
  });

  it("credits a palette while its colours stay, and Shuffle keeps locked colours", () => {
    const design = preset("folio");
    let state = initialHistory(design);
    state = historyReducer(state, { type: "edit", patch: palettePatch(archivePalette("7-8")!, design) });
    expect(state.present.origin).toEqual({ preset: "folio", palette: "7-8" });
    state = historyReducer(state, { type: "edit", patch: { locks: [true, false, false, false, false] } });
    state = historyReducer(state, { type: "edit", patch: shuffledColours(state.present) });
    expect(state.present.colours[0]).toBe("#0b252d");
    expect(state.present.locks[0]).toBe(true);
    expect(state.present.origin.palette).toBeNull();
  });
});

describe("designs", () => {
  it("opens on Folio, and every preset is the preset exactly as it comes, in any frame", () => {
    expect(initialHistory().present).toBe(DEFAULT_DESIGN);
    expect(DEFAULT_DESIGN.origin).toEqual({ preset: "folio", palette: null });
    for (const p of PRESETS) {
      const design = fromPreset(p, "phone");
      expect(sameAsPreset(design, p), p.id).toBe(true);
      expect(design.locks).toHaveLength(design.colours.length);
      expect(design.mirror).toEqual([false, false]);
      expect(design.frame).toBe("phone");
    }
  });

  it("goes through a link and back unchanged but for the locks", () => {
    for (const p of PRESETS) {
      const design = { ...fromPreset(p, "card"), mirror: [true, true] as const, locks: fromPreset(p).locks.map((_, i) => i === 0) };
      const back = fromLink(decodeDesign(encodeDesign(design))!);
      expect(back, p.id).toEqual({ ...design, locks: design.locks.map(() => false) });
    }
  });

  it("stacks effects in their fixed order whatever order they are added, each at its own settings", () => {
    const ids = sortEffects([stackEffect("grain", []), stackEffect("reeds", []), stackEffect("bloom", [])]).map((e) => e.id);
    expect(ids).toEqual(["reeds", "bloom", "grain"]);
    const design = preset("night-drive");
    const on = toggledEffects(design, "halftone");
    expect(on.map((e) => e.id)).toEqual(sortEffects(on).map((e) => e.id));
    expect(on.find((e) => e.id === "halftone")).toMatchObject({ a: effectById("halftone")!.a.value });
    expect(toggledEffects({ ...design, effects: on }, "halftone")).toEqual(design.effects);
    // ASCII starts as ink on paper on a light palette
    expect(stackEffect("ascii", preset("folio").colours).modes[1]).toBe(2);
  });

  it("switches the look with the look's own setting, keeping the colours", () => {
    const design = preset("folio");
    const patch = lookPatch("flame");
    expect(patch.look).toBe("flame");
    expect(typeof patch.extra).toBe("number");
    expect(historyReducer(initialHistory(design), { type: "edit", patch }).present.colours).toEqual(design.colours);
  });
});

describe("Remix", () => {
  const rich = PALETTE_POOL.filter((p) => isRichPalette(p.colours));

  it("draws a colourful public palette from the whole pool, a look and an effect mix, and credits the palette", () => {
    const design = { ...preset("cherry-soda"), frame: "1:1" as const, mirror: [true, false] as const, locks: preset("cherry-soda").locks.map(() => true) };
    let random = 0;
    const sequence = () => ((random = (random * 9301 + 49297) % 233280), random / 233280);
    const drawn = new Set<string>();
    for (let i = 0; i < 300; i++) {
      const remixed = remixDesign(design, PALETTE_POOL, sequence);
      const palette = poolPalette(remixed.origin.palette)!;
      expect(rich).toContain(palette);
      expect([...remixed.colours].sort()).toEqual([...palette.colours].sort());
      expect(remixed.locks.every((on) => !on)).toBe(true);
      expect(LOOK_IDS).toContain(remixed.look);
      expect(REMIX_MIXES.map((mix) => [...mix].sort().join())).toContain(remixed.effects.map((e) => e.id).sort().join());
      expect(remixed.effects.map((e) => e.id)).toEqual(sortEffects(remixed.effects).map((e) => e.id));
      for (const effect of remixed.effects) effect.modes.forEach((m, k) => expect(m).toBeLessThan(effectById(effect.id)!.modes[k].options.length));
      expect(remixed.size).toBeGreaterThanOrEqual(0.85);
      expect(remixed.size).toBeLessThanOrEqual(1.35);
      expect(remixed.warp).toBeGreaterThanOrEqual(0.25);
      expect(remixed.warp).toBeLessThanOrEqual(0.85);
      expect(Math.round(remixed.size * 100)).toBeCloseTo(remixed.size * 100, 9);
      expect(remixed).toMatchObject({ speed: design.speed, frame: "1:1", mirror: [false, false], centre: [0, 0] });
      expect(remixed.origin.preset).toBeNull();
      // a remix is a design a link can carry exactly
      expect(fromLink(decodeDesign(encodeDesign(remixed))!)).toEqual(remixed);
      drawn.add(remixed.origin.palette!);
    }
    expect([...drawn].some((post) => !archivePalette(post))).toBe(true); // past Backgrounds' own 23
  });

  it("only uses effects that exist, and keeps a stopped design moving", () => {
    for (const mix of REMIX_MIXES) for (const id of mix) expect(EFFECT_IDS).toContain(id);
    expect(remixDesign({ ...preset("folio"), speed: 0 }, ARCHIVE_PALETTES, () => 0.5).speed).toBe(1);
  });

  it("shuffles the colours when no colourful palette is public", () => {
    const remixed = remixDesign(preset("folio"), ARCHIVE_PALETTES.filter((p) => !isRichPalette(p.colours)), () => 0.4);
    expect(remixed.origin.palette).toBeNull();
    expect(remixed.colours.length).toBeGreaterThanOrEqual(2);
  });
});
