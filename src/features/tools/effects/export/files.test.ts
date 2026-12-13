import { describe, expect, it } from "vitest";
import { creditTo } from "../../credits/credit";
import type { Credit } from "../credits";
import { type Design, initialDesign, newLayer, newText, presetLayer } from "../design";
import { WORK_PRESETS, presetName } from "../presets";
import { effectsFileCredits, effectsFileName, effectsTextFileName, vectorCheck } from "./files";

const design = (layers: Design["layers"], texts: Design["texts"] = []): Design => ({ ...initialDesign(), layers, texts });
const preset = WORK_PRESETS.find((p) => p.effect === "halftone")!;
const credit = creditTo("After", { post: preset.post, title: "Dots", creator: { name: "Raúl", username: "raul_dronca" }, avatar: null, media: null }) as Credit;

describe("Image Effects file names", () => {
  it("names the top layer's preset and its creator, then the size and a tag", () => {
    const named = design([newLayer("riso"), presetLayer(preset)]);
    const name = presetName(preset.post)!.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    expect(effectsFileName({ design: named, credits: [credit], ext: "png", width: 2048, height: 2560 })).toBe(`inspora-${name}-by-raul_dronca-2048x2560.png`);
    expect(effectsFileName({ design: named, credits: [credit], ext: "png", width: 1200, height: 2400, tag: "2 of 3" })).toBe(`inspora-${name}-by-raul_dronca-1200x2400-2-of-3.png`);
  });

  it("names the effect where the layer isn't a preset, and skips hidden layers", () => {
    const plain = design([newLayer("ascii"), { ...newLayer("riso"), hidden: true }]);
    expect(effectsFileName({ design: plain, credits: [], ext: "mp4", width: 1080, height: 1350, fps: 60, tag: "zoom-in" })).toBe("inspora-ascii-1080x1350-60fps-zoom-in.mp4");
    expect(effectsTextFileName(plain, [], "txt")).toBe("inspora-ascii.txt");
    expect(effectsFileName({ design: design([]), credits: [], ext: "jpg", width: 10, height: 10 })).toBe("inspora-picture-10x10.jpg");
  });

  it("says the tool, the credits and the lead work's page", () => {
    expect(effectsFileCredits([credit])).toEqual({
      software: "Inspora Image Effects, https://www.inspora.design/tools/effects",
      author: "After Dots by @raul_dronca",
      source: `https://www.inspora.design/posts/${preset.post}`,
    });
    expect(effectsFileCredits([]).author).toBeNull();
  });
});

describe("whether a design can be a vector", () => {
  it("takes one visible layer of an effect that has one", () => {
    const ascii = newLayer("ascii");
    const check = vectorCheck(design([{ ...ascii, tone: { ...ascii.tone, grain: 0 } }, { ...newLayer("pixel"), hidden: true }]));
    expect(check).toMatchObject({ ok: true, formats: ["svg", "txt"], note: null });
    expect(vectorCheck(design([newLayer("halftone")]))).toMatchObject({ ok: true, formats: ["svg"] });
  });

  it("says in a line why a design has none", () => {
    const why = (d: Design) => {
      const check = vectorCheck(d);
      return check.ok ? null : check.reason;
    };
    expect(why(design([]))).toMatch(/Add an effect/);
    expect(why(design([newLayer("halftone"), newLayer("riso")]))).toMatch(/one effect alone/);
    expect(why(design([newLayer("pixel")]))).toMatch(/^Pixel is made of pixels, so it has no vector version\. Halftone, .*ASCII, .* and \w[\w ]* do\.$/);
    expect(why(design([{ ...newLayer("halftone"), blend: "multiply" }]))).toMatch(/no blend, opacity or mask/);
    expect(why(design([{ ...newLayer("halftone"), opacity: 0.5 }]))).toMatch(/no blend, opacity or mask/);
    const base = design([newLayer("halftone")]);
    expect(why({ ...base, texts: [newText(base)] })).toMatch(/Text can’t go in the vector/);
  });

  it("names what the vector leaves out", () => {
    const layer = newLayer("stipple");
    const check = vectorCheck(design([{ ...layer, tone: { ...layer.tone, grain: 0.2, glow: 0.1, chroma: 0, vignette: 0.3 } }]));
    expect(check).toMatchObject({ ok: true, note: "The vector leaves out grain, glow and vignette." });
  });
});
