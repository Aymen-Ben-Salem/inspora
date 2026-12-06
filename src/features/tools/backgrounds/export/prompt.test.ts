import { describe, expect, it } from "vitest";
import type { Credit } from "../credits";
import { LOOKS } from "../looks";
import { lookDesign } from "../renderer/look-design";
import type { BackgroundDesign } from "../renderer/design";
import { PLACEMENTS, PLACEMENT_RULES, type PromptParts, effectWords, markdownText, placeForFrame, promptFile, promptText } from "./prompt";

const raul: Credit = { kind: "After", post: "shader-dial", title: "Shader Dial", creator: { name: "Raul", username: "raul_dronca" }, href: "/posts/shader-dial" };
const design: BackgroundDesign = {
  look: "silk",
  colours: ["#11356f", "#315799", "#eda7d6"],
  size: 1.2,
  warp: 0.5,
  speed: 0.4,
  extra: 0.5,
  seed: 3,
  centre: [0.2, -0.1],
  mirror: [true, false],
  effects: [
    { id: "grain", a: 0.3, b: 0.5, modes: [1] },
    { id: "bloom", a: 0.5, b: 0.6, modes: [] },
  ],
};
const parts = (over: Partial<PromptParts> = {}): PromptParts => ({ design, name: "Silk", credits: [raul], code: "AbC", start: 0, follow: 0, where: "Hero", ...over });

describe("the prompt", () => {
  it("is about eleven lines of words, no code", () => {
    for (const where of PLACEMENTS) {
      for (const follow of [0, 1]) {
        const lines = promptText(parts({ where, follow })).split("\n");
        expect(lines.length).toBeGreaterThanOrEqual(10);
        expect(lines.length).toBeLessThanOrEqual(12);
        expect(lines.join("\n")).not.toMatch(/[{}<>`]|=>|function|const /);
      }
    }
  });

  it("describes the design: look, colours, settings, effects in stacking order and motion", () => {
    const text = promptText(parts());
    expect(text).toContain("Look: Silk, folds of silk");
    expect(text).toContain("Colours, in order: #11356f, #315799, #eda7d6");
    expect(text).toContain("size 1.20 (0.5–2), warp 0.50, arrangement 3, centre 0.20, -0.10");
    expect(text).toContain("mirrored left to right");
    expect(text).toContain("Effects, stacked in this order: Bloom (strength 50%, radius 60%), Grain (amount 30%, size 50%, tint colour).");
    expect(text).toContain("one seamless loop every 30 s (speed 0.40)");
    expect(text).toContain("Credit: after “Shader Dial” by @raul_dronca (https://www.inspora.design/posts/shader-dial). Design link: https://www.inspora.design/tools/backgrounds#AbC");
  });

  it("says where it goes, with that place's rules", () => {
    for (const where of PLACEMENTS) {
      const text = promptText(parts({ where }));
      expect(text).toContain(`Where it goes (${where}): ${PLACEMENT_RULES[where]}`);
      for (const other of PLACEMENTS.filter((p) => p !== where)) expect(text).not.toContain(PLACEMENT_RULES[other]);
    }
  });

  it("follows the pointer only when the stage does", () => {
    expect(promptText(parts())).not.toContain("Pointer:");
    expect(promptText(parts({ follow: 1 }))).toContain("Pointer: the centre eases");
  });

  it("has words for every look, so no look's prompt is empty", () => {
    for (const look of LOOKS) {
      expect(look.promptWords.trim().length, look.id).toBeGreaterThan(30);
      expect(promptText(parts({ design: lookDesign(look) })), look.id).toContain(`Look: ${look.name}, ${look.promptWords}.`);
    }
  });

  it("says when nothing moves", () => {
    expect(promptText(parts({ design: { ...design, speed: 0 } }))).toContain("Motion: none (speed 0)");
    expect(effectWords({ effects: [] })).toBe("");
  });
});

describe("the .md file", () => {
  const runtime = '/*! notice */\n"use strict";\nvar InsporaBackground = (() => { const s = "```"; return { play() {} }; })();';
  const md = promptFile(parts({ credits: [{ ...raul, title: "[click](javascript:alert(1)) <img src=x>" }], start: 0.5 }), { runtime });

  it("adds the exact settings, the CSS still, the shaders and the renderer", () => {
    expect(md.startsWith("# Moving background: Silk\n")).toBe(true);
    expect(md).toContain("## Prompt");
    expect(md).toContain('const design = {\n  "look": "silk"');
    expect(md).toContain(".moving-background {\n  background: ");
    expect(md).toContain("const shaders = {\n  look: {\n    id: \"silk\",\n    glsl: `");
    expect(md).toContain("{ design, shaders, start: 0.5 }");
    expect(md).toContain(runtime);
  });

  it("fences code so no backticks inside close it", () => {
    const fences = md.split("\n").filter((line) => /^`{3,}/.test(line));
    expect(fences.length % 2).toBe(0);
    // the renderer holds a run of three backticks, so its fence takes four
    expect(md).toContain("````js\n/*! notice */");
  });

  it("escapes catalog text, so a title can't become a link or HTML", () => {
    expect(md).not.toContain("[click](javascript");
    // escaped, it shows as text: "\<img"
    expect(md).not.toMatch(/(^|[^\\])<img/);
    expect(markdownText("a_b [c] <d>")).toBe("a\\_b \\[c\\] \\<d\\>");
  });
});

describe("where the prompt puts a design", () => {
  it("follows the frame: a hero, card or sign-in frame is that place, anything else a section", () => {
    expect(placeForFrame("hero")).toBe("Hero");
    expect(placeForFrame("card")).toBe("Card");
    expect(placeForFrame("signin")).toBe("Sign-in");
    for (const frame of ["fill", "16:9", "9:16", "phone", "xhead", "desktop", "1600:900"] as const) expect(placeForFrame(frame)).toBe("Section");
  });
});
