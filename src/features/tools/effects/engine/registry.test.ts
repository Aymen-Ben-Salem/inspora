import { describe, expect, it } from "vitest";
import { allSettings } from "../design";
import { EFFECTS } from "../table";
import { loadEffect, registeredIds } from "./registry";

describe("the effect registry", () => {
  it("loads a module for every effect the table says is built, and for no other", () => {
    const built = EFFECTS.filter((e) => !e.unbuilt).map((e) => e.id);
    expect([...registeredIds()].sort()).toEqual([...built].sort());
    expect(loadEffect("ascii")).toBeNull();
    expect(loadEffect("__proto__")).toBeNull();
  });

  it("gives each built effect a render and the shaders it draws with", async () => {
    for (const id of registeredIds()) {
      const effect = await loadEffect(id)!;
      expect(typeof effect.render, id).toBe("function");
      expect(effect.shaders.length, id).toBeGreaterThan(0);
    }
  });

  it("leaves to tickets 08 and 10 only the kinds they compare with their posts", () => {
    const unbuilt = EFFECTS.flatMap((e) => allSettings(e).flatMap((s) => (s.type === "choice" ? s.options.filter((o) => o.unbuilt).map((o) => `${e.id}.${s.key}.${o.value}`) : [])));
    expect(unbuilt).toEqual([
      "dither.method.blue", // ticket 08
      "dither.shape.sized", // ticket 08
      "dither.retro.eink", // ticket 08
      "reeded.glass.blinds", // ticket 10
    ]);
  });
});
