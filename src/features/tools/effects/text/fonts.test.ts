import { describe, expect, it } from "vitest";
import { termsPolicy } from "@/lib/site-policies";
import { FONT_LICENCES } from "./font-licences";
import { FONT_GROUPS, FONTS, fontById, fontFileFor, fontFiles, fontLicenceKey, fontPreviewKey, snapWeight, weightsOf } from "./fonts";

// The text blocks' font table: the 82 families the spec keeps, where their files are stored, and their licences.

describe("the font table", () => {
  it("holds the spec's 82 families in its 6 groups", () => {
    expect(FONTS).toHaveLength(82);
    const counts = Object.fromEntries(FONT_GROUPS.map((g) => [g.id, FONTS.filter((f) => f.group === g.id).length]));
    expect(counts).toEqual({ display: 23, sans: 18, serif: 15, pixel: 11, mono: 8, hand: 7 });
    expect(new Set(FONTS.map((f) => f.id)).size).toBe(82);
    expect(new Set(FONTS.map((f) => f.family)).size).toBe(82);
  });

  it("finds a family by its id only, never by a name or anything an object inherits", () => {
    expect(fontById("anton")?.family).toBe("Anton");
    for (const id of ["Anton", "__proto__", "constructor", "toString", "", "../anton"]) expect(fontById(id)).toBeUndefined();
  });

  it("offers only the weights a family is cut in, and snaps any other to the nearest", () => {
    const poppins = fontById("poppins")!;
    expect(weightsOf(poppins)).toEqual([400, 700]);
    expect(snapWeight(poppins, 500)).toBe(400);
    expect(snapWeight(poppins, 600)).toBe(700);
    expect(snapWeight(poppins, 100)).toBe(400);
    const inter = fontById("inter")!;
    expect(weightsOf(inter)).toEqual([100, 200, 300, 400, 500, 600, 700, 800, 900]);
    expect(snapWeight(inter, 640)).toBe(600);
    expect(snapWeight(inter, Number.NaN)).toBe(400);
    expect(snapWeight(fontById("anton")!, 900)).toBe(400);
    for (const font of FONTS) {
      const weights = weightsOf(font);
      expect(weights[0]).toBe(font.weights[0]);
      expect(weights.at(-1)).toBe(font.weights[1]);
    }
  });

  it("stores each family's files under its id: a variable file, or one per weight, with a name preview and its licence", () => {
    const key = /^tools\/effects\/text-fonts\/v1\/[a-z0-9]+\/([a-z0-9-]+\.woff2?|OFL\.txt|LICENSE\.txt)$/;
    for (const font of FONTS) {
      for (const file of fontFiles(font)) expect(file.key).toMatch(key);
      expect(fontPreviewKey(font)).toMatch(key);
      expect(fontLicenceKey(font)).toMatch(key);
      for (const w of weightsOf(font)) expect(fontFiles(font).map((f) => f.key)).toContain(fontFileFor(font, w).key);
    }
    expect(fontFiles(fontById("inter")!)).toEqual([{ key: "tools/effects/text-fonts/v1/inter/inter.woff2", weight: "100 900" }]);
    expect(fontFiles(fontById("poppins")!)).toEqual([
      { key: "tools/effects/text-fonts/v1/poppins/poppins-400.woff2", weight: "400" },
      { key: "tools/effects/text-fonts/v1/poppins/poppins-700.woff2", weight: "700" },
    ]);
    expect(fontFileFor(fontById("poppins")!, 650).key).toBe("tools/effects/text-fonts/v1/poppins/poppins-700.woff2");
  });

  it("stores whole, as WOFF, the 17 families whose OFL reserves their name, and shows their name in their regular file", () => {
    const whole = FONTS.filter((f) => f.whole).map((f) => f.id);
    expect(whole).toEqual(["bowlby", "monoton", "righteous", "krona", "abril", "orbitron", "audiowide", "alfaslab", "lobster", "playfair", "dmserif", "italiana", "baskerville", "dmseriftext", "press2p", "plexmono", "dancing"]);
    for (const font of FONTS) for (const file of fontFiles(font)) expect(file.key.endsWith(font.whole ? ".woff" : ".woff2")).toBe(true);
    expect(fontFiles(fontById("plexmono")!).map((f) => f.key)).toEqual(["tools/effects/text-fonts/v1/plexmono/plexmono-400.woff", "tools/effects/text-fonts/v1/plexmono/plexmono-700.woff"]);
    expect(fontPreviewKey(fontById("plexmono")!)).toBe("tools/effects/text-fonts/v1/plexmono/plexmono-400.woff");
    expect(fontPreviewKey(fontById("playfair")!)).toBe("tools/effects/text-fonts/v1/playfair/playfair.woff");
    expect(fontPreviewKey(fontById("inter")!)).toBe("tools/effects/text-fonts/v1/inter/name.woff2");
  });

  it("has a confirmed licence for every family: 79 SIL OFL 1.1 and three Apache 2.0", () => {
    expect(Object.keys(FONT_LICENCES).sort()).toEqual(FONTS.map((f) => f.id).sort());
    const apache = FONTS.filter((f) => f.licence === "apache").map((f) => f.family);
    expect(apache.sort()).toEqual(["Homemade Apple", "Permanent Marker", "Rock Salt"]);
    expect(FONTS.filter((f) => f.licence === "ofl")).toHaveLength(79);
    for (const font of FONTS) expect(FONT_LICENCES[font.id]).toMatch(/copyright|©/i);
    expect(fontLicenceKey(fontById("rocksalt")!)).toBe("tools/effects/text-fonts/v1/rocksalt/LICENSE.txt");
    expect(fontLicenceKey(fontById("anton")!)).toBe("tools/effects/text-fonts/v1/anton/OFL.txt");
  });
});

describe("the Terms page's open-source notices", () => {
  it("name every text font under its own licence", () => {
    const notices = termsPolicy.sections.find((section) => section.id === "open-source")!.paragraphs.join("\n");
    const list = (names: readonly string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
    const families = (licence: "ofl" | "apache") => FONTS.filter((f) => f.licence === licence).map((f) => f.family);
    expect(notices).toContain(`${FONTS.length} families`);
    expect(notices).toContain(`Under the SIL Open Font License 1.1: ${list(families("ofl"))}.`);
    expect(notices).toContain(`Under the Apache License 2.0: ${list(families("apache"))}.`);
  });
});
