import { describe, expect, it } from "vitest";
import { coloursAllFrom } from "../color/palette";
import { seeded } from "./takes";
import { addColour, canAddColour, contrast, fromHexList, layerColours, readable, reversed, shuffled, switchSource, withPalette } from "./colours";
import { defaultValues } from "./design";
import { EFFECTS, effectById } from "./table";

const fx = (id: string) => effectById(id)!;
const at = (id: string, more: Record<string, number | string> = {}) => ({ ...defaultValues(fx(id)), ...more });
const PALETTE = ["#0b252d", "#114441", "#457972", "#bdc3c4", "#fefefe"];

describe("a palette on a layer", () => {
  it("puts a light look's paper on the palette's lightest colour, its ink on a colour that reads", () => {
    const values = withPalette(fx("halftone"), at("halftone"), PALETTE);
    expect(values.paper).toBe("#fefefe");
    expect(contrast(values.ink, values.paper)).toBeGreaterThanOrEqual(3);
    expect(coloursAllFrom(layerColours(fx("halftone"), { ...at("halftone"), ...values }), PALETTE)).toBe(true);
  });

  it("keeps a dark look dark", () => {
    expect(withPalette(fx("halftone"), at("halftone", { paper: "#0b0b0b" }), PALETTE).paper).toBe("#0b252d");
  });

  it("turns the picture's colours, or a fixed palette, to the layer's own so the palette shows", () => {
    expect(withPalette(fx("halftone"), at("halftone", { colour: "image" }), PALETTE).colour).toBe("ink");
    expect(withPalette(fx("dither"), at("dither", { retro: "gameboy" }), PALETTE)).toMatchObject({ retro: "inks", paper: "#fefefe" });
  });

  it("gives an effect that draws along a palette the colours other than its paper", () => {
    const values = withPalette(fx("pixel"), at("pixel", { gap: 0.2 }), PALETTE);
    // Pixel's paper is dark, so it takes the darkest colour, and the palette the rest
    expect(values.paper).toBe("#0b252d");
    expect(values.pal).toBe("#114441,#457972,#bdc3c4,#fefefe");
  });

  it("leaves an optional colour that is off as it is, and an effect in the picture's colours alone", () => {
    const stipple = at("stipple", { colour: "ink", ink2: "" });
    expect(withPalette(fx("stipple"), stipple, PALETTE).ink2).toBeUndefined();
    expect(withPalette(fx("film"), at("film"), PALETTE)).toEqual({});
    expect(withPalette(fx("halftone"), at("halftone"), ["#123456"])).toEqual({});
  });
});

describe("Shuffle", () => {
  it("always leaves the ink readable on the paper, on every effect with both", () => {
    const random = seeded(7);
    for (const effect of EFFECTS) {
      const roles = new Set(effect.colours.roles.map((r) => r.key));
      if (effect.ownColours || !roles.has("ink") || !roles.has("paper")) continue;
      for (let i = 0; i < 12; i++) {
        const values: Record<string, number | string> = { ...defaultValues(effect), ...(effect.colours.original ? { colour: effect.colours.original.custom.value } : {}) };
        const next = { ...values, ...shuffled(effect, values, random) };
        expect(readable(effect, next), `${effect.id} ${next.ink} on ${next.paper}`).toBe(true);
      }
    }
  });

  it("makes new colours, the same ones for the same seed", () => {
    const values = at("halftone");
    const a = shuffled(fx("halftone"), values, seeded(3));
    expect(a).toEqual(shuffled(fx("halftone"), values, seeded(3)));
    expect([a.ink, a.paper]).not.toEqual([values.ink, values.paper]);
  });

  it("changes nothing on an effect that keeps the picture's colours", () => {
    expect(shuffled(fx("film"), at("film"), seeded(1))).toEqual({});
  });
});

describe("the colours as a list", () => {
  it("reverses the swatches, ink to paper", () => {
    expect(reversed(fx("halftone"), at("halftone", { colour: "ink", ink: "#111111", paper: "#eeeeee" }))).toEqual({ ink: "#eeeeee", paper: "#111111" });
  });

  it("reverses a palette on its own, so Duotone's map runs the other way", () => {
    const duotone = at("duotone", { ink: "#f65d1c", paper: "#fff6f0", pal: "#fad8c6,#f8b593,#f89d71" });
    expect(reversed(fx("duotone"), duotone)).toEqual({ ink: "#fff6f0", paper: "#f65d1c", pal: "#f89d71,#f8b593,#fad8c6" });
    expect(reversed(fx("pixel"), at("pixel", { gap: 0.2, pal: "#000000,#777777,#ffffff" }))).toEqual({ paper: "#111111", pal: "#ffffff,#777777,#000000" });
  });

  it("lays a palette along Duotone's map from the paper to the ink", () => {
    const out = withPalette(fx("duotone"), at("duotone"), PALETTE);
    // a light paper: the lightest colour, then the others darker and darker, the darkest as the ink at the map's end
    expect(out).toMatchObject({ paper: "#fefefe", pal: "#bdc3c4,#457972,#114441", ink: "#0b252d" });
    // two colours: the paper and the ink, with no palette between them
    expect(withPalette(fx("duotone"), at("duotone"), ["#0b252d", "#fefefe"])).toMatchObject({ paper: "#fefefe", ink: "#0b252d", pal: "" });
  });

  it("reads hex codes in the list's order, the swatches first, then the palette", () => {
    const pixel = at("pixel", { gap: 0.2, pal: "#000000,#ffffff" });
    expect(layerColours(fx("pixel"), pixel)).toEqual(["#111111", "#000000", "#ffffff"]);
    expect(fromHexList(fx("pixel"), pixel, ["#222222", "#333333", "#444444", "#555555"])).toEqual({ paper: "#222222", pal: "#333333,#444444,#555555" });
    expect(fromHexList(fx("riso"), at("riso"), ["#222222"])).toBeNull();
  });
});

describe("Custom or Original", () => {
  it("keeps a paper for each, Original's first the effect's own", () => {
    const effect = fx("halftone");
    const start = at("halftone", { colour: "ink", paper: "#123456" });
    const toImage = switchSource(effect, start, "image", {});
    expect(toImage.values).toEqual({ colour: "image", paper: effect.colours.roles.find((r) => r.key === "paper")!.value });
    const onImage = { ...start, ...toImage.values, paper: "#abcdef" };
    const back = switchSource(effect, onImage, "custom", toImage.kept);
    expect(back.values).toEqual({ colour: "ink", paper: "#123456" });
    expect(switchSource(effect, { ...onImage, ...back.values }, "image", back.kept).values).toEqual({ colour: "image", paper: "#abcdef" });
    // nothing to switch to
    expect(switchSource(effect, start, "custom", {}).values).toEqual({});
  });
});

describe("+ after the swatches", () => {
  const pal = (values: Record<string, unknown>) => String(values.pal).split(",");

  it("adds a colour to a fixed palette and opens it, up to the effect's most", () => {
    const start = at("pixel", { pal: "#111111,#555555,#999999" });
    expect(canAddColour(fx("pixel"), start)).toBe(true);
    const added = addColour(fx("pixel"), start)!;
    expect(pal(added.values)).toHaveLength(4);
    expect(pal(added.values).slice(0, 3)).toEqual(["#111111", "#555555", "#999999"]);
    expect(added.open).toBe("pal:3");
    const eight = at("pixel", { pal: Array.from({ length: 8 }, (_, i) => `#${String(i).repeat(6)}`).join(",") });
    expect(canAddColour(fx("pixel"), eight)).toBe(false);
    expect(addColour(fx("pixel"), eight)).toBeNull();
  });

  it("stops at six on Screen print, which prints six inks", () => {
    const six = at("screenprint", { pal: "#111111,#222222,#333333,#444444,#555555,#666666" });
    expect(canAddColour(fx("screenprint"), six)).toBe(false);
    expect(canAddColour(fx("screenprint"), at("screenprint", { pal: "#111111,#222222" }))).toBe(true);
  });

  it("fixes a palette from the picture: the picture's colours, then one more", () => {
    const start = at("pixel", { pal: "" });
    expect(canAddColour(fx("pixel"), start)).toBe(true);
    const added = addColour(fx("pixel"), start, PALETTE)!;
    expect(pal(added.values)).toHaveLength(6);
    expect(pal(added.values).slice(0, 5)).toEqual(PALETTE);
    expect(added.open).toBe("pal:5");
    expect(addColour(fx("pixel"), start)).toBeNull(); // the picture's colours not read yet
  });

  it("puts a first colour between Duotone's ink and paper", () => {
    const added = addColour(fx("duotone"), at("duotone", { pal: "" }))!;
    expect(pal(added.values)).toHaveLength(1);
    expect(added.open).toBe("pal:0");
  });

  it("turns on an optional colour that is off", () => {
    const start = at("stipple", { ink2: "" });
    expect(canAddColour(fx("stipple"), start)).toBe(true);
    const added = addColour(fx("stipple"), start)!;
    expect(added.values.ink2).toMatch(/^#[0-9a-f]{6}$/);
    expect(added.open).toBe("ink2");
    expect(canAddColour(fx("stipple"), { ...start, ink2: "#ffffff" })).toBe(false);
  });

  it("has nothing to add to an effect with a fixed set of colours, or in the picture's colours", () => {
    expect(canAddColour(fx("halftone"), at("halftone"))).toBe(false);
    expect(addColour(fx("halftone"), at("halftone"))).toBeNull();
    expect(canAddColour(fx("stipple"), at("stipple", { colour: "image", ink2: "" }))).toBe(false);
  });
});
