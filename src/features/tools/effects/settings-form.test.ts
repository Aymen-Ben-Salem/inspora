import { describe, expect, it } from "vitest";
import { defaultValues } from "./design";
import { settingsForm, valueLabel } from "./settings-form";
import { type EffectEntry, effectById } from "./table";

// An effect's description, as the effects table gives it: a kind with its own defaults, six numbers, a switch, a menu
// with a kind that isn't built yet, a word, and settings that show only for some kinds.
const sample: EffectEntry = {
  id: "sample",
  name: "Sample",
  category: "print",
  description: "A sample effect.",
  kind: "style",
  settings: [
    { type: "number", key: "size", label: "Size", min: 1, max: 100, step: 1, value: 20 },
    { type: "choice", key: "style", label: "Style", options: [{ value: "a", label: "A" }, { value: "b", label: "B" }, { value: "c", label: "C" }, { value: "d", label: "D", unbuilt: true }], value: "a", brings: { b: { size: 60 } } },
    { type: "number", key: "angle", label: "Angle", min: 0, max: 90, step: 0.5, value: 45 },
    { type: "choice", key: "shape", label: "Shape", options: [{ value: "round", label: "Round" }, { value: "square", label: "Square" }], value: "round", tip: "The dots’ shape." },
    { type: "number", key: "soft", label: "Softness", min: 0, max: 1, step: 0.01, value: 0.25, when: [{ key: "style", is: ["b"] }] },
    { type: "choice", key: "grid", label: "Grid", options: [{ value: "x", label: "X" }, { value: "y", label: "Y" }, { value: "z", label: "Z" }, { value: "w", label: "W" }], value: "x" },
    { type: "word", key: "word", label: "Word", value: "INK", maxLength: 12 },
    { type: "number", key: "gap", label: "Gap", min: 0, max: 0.6, step: 0.01, value: 0 },
    { type: "choice", key: "edge", label: "Edge", options: [{ value: "hard", label: "Hard" }, { value: "soft", label: "Soft", unbuilt: true }], value: "hard" },
  ],
  colours: { roles: [] },
  ownColours: true,
  tone: { contrast: 1, light: 0, grain: 0, glow: 0, chroma: 0, vignette: 0, invert: false },
  invert: false,
  files: [],
};

const names = (controls: readonly { setting: { key: string } }[]) => controls.map((c) => c.setting.key);

describe("an effect's settings, made from its description", () => {
  it("puts the kind first, then five settings, the rest under Advanced", () => {
    const form = settingsForm(sample, defaultValues(sample));
    expect(form.kind?.setting.key).toBe("style");
    expect(names(form.shown)).toEqual(["size", "angle", "shape", "grid", "word"]);
    expect(names(form.advanced)).toEqual(["gap"]);
  });

  it("shows a setting only for the kinds it belongs to", () => {
    const form = settingsForm(sample, { ...defaultValues(sample), style: "b" });
    expect(names(form.shown)).toEqual(["size", "angle", "shape", "soft", "grid"]);
    expect(names(form.advanced)).toEqual(["word", "gap"]);
  });

  it("makes numbers sliders, up to three choices a switch, more a menu, and words a field", () => {
    const form = settingsForm(sample, defaultValues(sample));
    const control = (key: string) => [form.kind, ...form.shown, ...form.advanced].find((c) => c?.setting.key === key)?.control;
    expect([control("size"), control("style"), control("shape"), control("grid"), control("word")]).toEqual(["slider", "switch", "switch", "menu", "word"]);
  });

  it("offers only the kinds the engine can draw, and leaves out a choice with nothing left to choose", () => {
    const form = settingsForm(sample, defaultValues(sample));
    expect(form.kind?.control === "switch" && form.kind.options.map((o) => o.value)).toEqual(["a", "b", "c"]);
    expect([form.kind, ...form.shown, ...form.advanced].some((c) => c?.setting.key === "edge")).toBe(false);
  });

  it("carries a setting's tip", () => {
    const form = settingsForm(sample, defaultValues(sample));
    expect(form.shown.find((c) => c.setting.key === "shape")?.tip).toBe("The dots’ shape.");
    expect(form.shown.find((c) => c.setting.key === "size")?.tip).toBeUndefined();
  });

  it("works for every effect the engine draws, from the table alone", () => {
    const glass = effectById("reeded")!;
    const form = settingsForm(glass, defaultValues(glass));
    expect(form.kind?.control).toBe("menu");
    expect(form.kind?.control === "menu" && form.kind.options.some((o) => o.unbuilt)).toBe(false);
    expect(form.shown).toHaveLength(5);
    expect(form.advanced.length).toBeGreaterThan(0);
  });
});

describe("a slider's value label", () => {
  it("shows whole steps as integers and fine ones with up to two decimals", () => {
    expect(valueLabel({ step: 1 }, 42)).toBe("42");
    expect(valueLabel({ step: 0.01 }, 0.256)).toBe("0.26");
    expect(valueLabel({ step: 0.05 }, -1.5)).toBe("-1.50");
    expect(valueLabel({ step: 0.5 }, 12)).toBe("12.0");
  });
});
