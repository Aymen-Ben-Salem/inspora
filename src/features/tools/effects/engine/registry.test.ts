import { describe, expect, it } from "vitest";
import { allSettings } from "../design";
import { EFFECTS } from "../table";
import { loadEffect, registeredIds } from "./registry";

describe("the effect registry", () => {
  it("loads a module for every effect the table says is built, and for no other", () => {
    const built = EFFECTS.filter((e) => !e.unbuilt).map((e) => e.id);
    expect([...registeredIds()].sort()).toEqual([...built].sort());
    expect(loadEffect("no-such-effect")).toBeNull();
    expect(loadEffect("__proto__")).toBeNull();
  });

  it("gives each built effect a render and the shaders it draws with", async () => {
    for (const id of registeredIds()) {
      const effect = await loadEffect(id)!;
      expect(typeof effect.render, id).toBe("function");
      expect(effect.shaders.length, id).toBeGreaterThan(0);
    }
  }, 20_000); // every effect's module, each loaded and compiled: over 5 s when other suites run beside it

  it("draws a vector for each effect whose row lists SVG, and text for each that lists TXT, and no other", async () => {
    for (const entry of EFFECTS) {
      const effect = await loadEffect(entry.id)!;
      expect(typeof effect.vector === "function", entry.id).toBe(entry.files.includes("svg"));
      expect(typeof effect.text === "function", entry.id).toBe(entry.files.includes("txt"));
    }
  }, 20_000);

  it("draws all 80 of the spec's effects in its 7 categories, none left unbuilt", () => {
    expect(EFFECTS.filter((e) => e.unbuilt)).toEqual([]);
    expect(new Set(registeredIds())).toEqual(new Set(EFFECTS.map((e) => e.id)));
    expect([...registeredIds()]).toHaveLength(80);
    expect(new Set(EFFECTS.map((e) => e.category)).size).toBe(7);
  });

  it("leaves no kind unbuilt in an effect that is built", () => {
    const unbuilt = EFFECTS.filter((e) => !e.unbuilt).flatMap((e) => allSettings(e).flatMap((s) => (s.type === "choice" ? s.options.filter((o) => o.unbuilt).map((o) => `${e.id}.${s.key}.${o.value}`) : [])));
    expect(unbuilt).toEqual([]);
  });
});
