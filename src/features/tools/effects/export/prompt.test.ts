import { describe, expect, it } from "vitest";
import { CENTRED, type Design, newLayer } from "../design";
import { textOf } from "../engine/testing/jobs";
import { promptFile, promptText } from "./prompt";

// The Prompt export: a few lines for a coding agent with no code, and a .md that adds every setting and the fonts,
// without the engine.

const credit = { kind: "After" as const, post: "dots", title: "Dots [x](y)", creator: { name: "S", username: "some_one" }, href: "/posts/dots" };

function design(): Design {
  const halftone = newLayer("halftone"), glitch = newLayer("glitch");
  return {
    picture: { kind: "library", id: "x" },
    frame: "4:5",
    framing: { ...CENTRED, zoom: 1.5 },
    layers: [halftone, { ...glitch, blend: "multiply", opacity: 0.5, mask: { ...glitch.mask, kind: "fade" } }, { ...newLayer("dither"), hidden: true }],
    texts: [textOf({ text: "Hello *there*", font: "bebas", placement: "in" }, 0)],
  };
}

describe("the prompt", () => {
  it("says the look in a few lines, with no code", () => {
    const text = promptText({ design: design(), credits: [credit] });
    const lines = text.split("\n");
    expect(lines.length).toBeLessThanOrEqual(12);
    expect(lines[0]).toContain("designed with Inspora Image Effects");
    expect(text).toContain("1. Halftone");
    expect(text).toContain("2. Glitch");
    expect(text).toContain("blend multiply, 50% opacity, a fade mask");
    expect(text).not.toContain("Dither"); // hidden
    expect(text).toContain("Frame: crop to 4:5, zoomed 1.50×");
    expect(text).toContain("“Hello *there*” in Bebas Neue 400, in the picture");
    expect(text).toContain("Credit: after “Dots [x](y)” by @some_one (https://www.inspora.design/posts/dots).");
    expect(text).not.toMatch(/function|=>|const /);
  });

  it("adds every setting and the fonts in the .md, escaped, without the engine", () => {
    const md = promptFile({ design: design(), credits: [credit] });
    expect(md).toContain("# Image effect:");
    expect(md).toContain("Terms of use: https://www.inspora.design/terms#policy-tool-exports");
    expect(md).toContain("Dots \\[x\\](y)");
    expect(md).toContain("Hello \\*there\\*");
    expect(md).toContain('"effect": "halftone"');
    expect(md).toContain('"blend": "multiply"');
    expect(md).toContain('"frame": 0.8');
    expect(md).toContain("- Bebas Neue: Copyright 2019 The Bebas Neue Project Authors");
    expect(md).toContain("SIL Open Font License 1.1");
    // the engine stays out: no shaders, no script
    expect(md).not.toMatch(/InsporaEffects|gl_FragCoord|uniform sampler2D/);
  });
});
