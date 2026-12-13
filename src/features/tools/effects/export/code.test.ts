import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
// @ts-expect-error: a plain .mjs script, without types
import { buildEffectsModules, registryModules } from "../../../../../scripts/build-effects-modules.mjs";
import { CENTRED, type Design, newLayer, type TextBlock } from "../design";
import { registeredIds } from "../engine/registry";
import { textOf } from "../engine/testing/jobs";
import { type CodeFiles, codeNeeds, fontNeeds, htmlCode, reactCode, standaloneDesign } from "./code";
import { linkScript, type ModuleManifest } from "./link";

// The Code export's script, linked as the editor links it from the modules `npm run build` compiles (in memory here):
// it holds the design's effects alone, the licence notices of the open-source code in it and no other, nothing that
// calls out, and it loads where there's no page. code-run.test.ts runs it in a browser.

let modules: ModuleManifest;
beforeAll(async () => {
  modules = await buildEffectsModules();
}, 60_000);

const EFFECT_FILE = /^src\/features\/tools\/effects\/effects\/([\w-]+)\.ts$/;

function design(effects: string[], texts: Partial<TextBlock>[] = []): Design {
  return { picture: { kind: "library", id: "x" }, frame: "original", framing: CENTRED, layers: effects.map((id) => newLayer(id)), texts: texts.map(textOf) };
}

const APACHE = readFileSync("public/tools/effects/licences/apache-2.0.txt", "utf8");
const files = (): CodeFiles => ({ modules, mono: { 400: "data:font/woff2;base64,AAAA", 500: "data:font/woff2;base64,BBBB", licence: "Copyright 2020 The DM Mono Project Authors\nOFL" }, text: [], apache: APACHE });

describe("the modules the Code export links from", () => {
  it("compile every effect the registry loads, and only the site's own source", async () => {
    expect(Object.keys(modules.entries.effects).sort()).toEqual([...registeredIds()].sort());
    expect(Object.keys(await registryModules()).sort()).toEqual([...registeredIds()].sort());
    for (const entry of modules.modules) expect(entry.path, entry.path).toMatch(/^src\//);
  });
});

describe("the script a design's code carries", () => {
  it("holds the design's effects and no other", () => {
    for (const effects of [["halftone"], ["dither", "glitch", "reeded", "heatglow"], ["perler", "receipt"]]) {
      const { paths } = linkScript(modules, { effects, text: false });
      const files = paths.map((p) => EFFECT_FILE.exec(p)?.[1]).filter(Boolean);
      // an effect's own module, and the data modules it reads (the bead colours)
      const own = new Set(effects.map((id) => (id === "reeded" ? "glass" : id)));
      expect(files.filter((f) => !own.has(f!) && f !== "perler-colours"), effects.join()).toEqual([]);
      for (const id of own) expect(files, id).toContain(id);
    }
  });

  it("holds the text drawing and the fonts' table only when the design has text", () => {
    const plain = linkScript(modules, { effects: ["halftone"], text: false }).paths;
    const text = linkScript(modules, { effects: ["halftone"], text: true }).paths;
    expect(plain.some((p) => p.endsWith("/text/fonts.ts") || p.endsWith("/engine/text.ts"))).toBe(false);
    expect(text).toContain("src/features/tools/effects/engine/text.ts");
    // nothing of the editor: the effects table, the library, the presets, the design's module
    for (const p of [...plain, ...text]) expect(p).not.toMatch(/effects\/(table|design|library\/|presets\/)/);
  });

  it("names Paper Shaders' Apache-2.0 notice with Heat glow, the bead colours' MIT notice with Fuse beads, and neither otherwise", () => {
    const heat = linkScript(modules, { effects: ["heatglow"], text: false }).script;
    const beads = linkScript(modules, { effects: ["perler"], text: false }).script;
    const plain = linkScript(modules, { effects: ["halftone", "glitch", "ascii"], text: true }).script;
    expect(heat).toContain("Paper Shaders\n *   Copyright 2026 Paper\n *   Powered by Paper Shaders:\n *   https://shaders.paper.design");
    expect(heat).toContain("Licensed under the Apache License, Version 2.0");
    expect(heat).not.toContain("maxcleme");
    expect(beads).toContain("Copyright (c) 2020 maxcleme");
    expect(beads).toContain("Permission is hereby granted, free of charge");
    expect(beads).not.toContain("Paper Shaders");
    for (const words of ["Paper Shaders", "Apache License", "maxcleme", "GrafxKid"]) expect(plain, words).not.toContain(words);
    expect(linkScript(modules, { effects: ["dither"], text: false }).script).toContain("Sweetie 16 palette is by GrafxKid");
    // every script starts with the terms
    for (const script of [heat, beads, plain]) expect(script.slice(0, 400)).toContain("Terms of use: https://www.inspora.design/terms#policy-tool-exports");
  });

  it("calls nothing that reaches out or runs text as code, and nothing in it ends a <script>", () => {
    const { script } = linkScript(modules, { effects: registeredIds(), text: true });
    for (const call of [/\beval\s*\(/, /new\s+Function\b/, /\bimport\s*\(/, /\bimportScripts\b/, /\bXMLHttpRequest\b/, /\bWebSocket\b/, /\bEventSource\b/, /\bsendBeacon\b/, /\bnew\s+Worker\b/]) {
      expect(script, String(call)).not.toMatch(call);
    }
    expect(script).not.toMatch(/<\/script|<!--/i);
  });

  it("loads where there's no page, as a server rendering a React component does, for every effect", () => {
    const { script } = linkScript(modules, { effects: registeredIds(), text: true });
    const scope: { effects?: Record<string, unknown> } = {};
    new Function("scope", `${script};scope.effects = InsporaEffects;`)(scope);
    expect(Object.keys(scope.effects ?? {})).toEqual(["render", "apply", "applyAll"]);
  });

  it("says when an effect sets type, so the code carries the effects' font", () => {
    expect(linkScript(modules, { effects: ["receipt"], text: false }).mono).toBe(true);
    expect(linkScript(modules, { effects: ["halftone"], text: true }).mono).toBe(false);
  });
});

describe("the design the script takes", () => {
  it("leaves hidden layers out, and the painted cells of a mask that isn't painted", () => {
    const d = design(["halftone", "dither"]);
    const out = standaloneDesign({ ...d, layers: [{ ...d.layers[0], hidden: true }, d.layers[1]] });
    expect(out.layers.map((l) => l.effect)).toEqual(["dither"]);
    expect(out.layers[0].mask.paint).toBe("");
    const painted = standaloneDesign({ ...d, layers: [{ ...d.layers[0], mask: { ...d.layers[0].mask, kind: "paint", paint: "f".repeat(4096) } }] });
    expect(painted.layers[0].mask.paint).toBe("f".repeat(4096));
  });

  it("keeps a fixed frame's shape, and the picture's own for Fill, Original and Split for X", () => {
    expect(standaloneDesign({ ...design([]), frame: "4:5" }).frame).toBeCloseTo(0.8);
    for (const frame of ["fill", "original", "x3"] as const) expect(standaloneDesign({ ...design([]), frame }).frame).toBeNull();
  });

  it("needs one file a family and weight, and none for an empty block", () => {
    const d = standaloneDesign(design(["halftone"], [{ font: "bebas" }, { font: "bebas", text: "Again" }, { font: "inter", text: " " }]));
    expect(fontNeeds(d).map((n) => n.font.id)).toEqual(["bebas"]);
    expect(codeNeeds(d)).toEqual({ effects: ["halftone"], text: true });
  });
});

describe("the code", () => {
  const parts = (d: Design) => ({ design: d, credits: [{ kind: "After" as const, post: "dots", title: "Dots --> <b>", creator: { name: "S", username: "some*/one" }, href: "/posts/dots" }], picture: null });

  it("escapes catalog text wherever it lands", () => {
    const d = design(["halftone"]);
    const html = htmlCode(parts(d), files());
    expect(html).toContain("After Dots - -> <b> by @some*/one");
    expect(html.match(/<!--/g)).toHaveLength(1);
    const react = reactCode(parts(d), files());
    expect(react).toContain("After Dots --> <b> by @some* /one");
  });

  it("carries the fonts as files with their licences, only when they're needed", () => {
    const plain = htmlCode(parts(design(["halftone"])), files());
    expect(plain).not.toContain("const fonts");
    const typed = htmlCode(parts(design(["receipt"])), files());
    expect(typed).toContain("The effects' own type is set in DM Mono, under the SIL Open Font License 1.1");
    expect(typed).toContain('"mono": {');
    expect(typed).toContain('applyAll("img[data-inspora-effect]", design, { fonts })');
  });

  it("keeps the credits, the Terms link and the fonts' licences in comments bundlers keep (/*!)", () => {
    const react = reactCode(parts(design(["receipt"])), files());
    const kept = [...react.matchAll(/\/\*![\s\S]*?\*\//g)].map((m) => m[0]).join("\n");
    expect(kept).toContain("After Dots --> <b> by @some* /one");
    expect(kept).toContain("Terms of use: https://www.inspora.design/terms#policy-tool-exports");
    expect(kept).toContain("The effects' own type is set in DM Mono, under the SIL Open Font License 1.1");
    expect(kept).toContain("Copyright 2020 The DM Mono Project Authors");
    // the page carries them too: the credits and Terms in its comment, the licences in its script
    const html = htmlCode(parts(design(["receipt"])), files());
    expect(html).toContain("After Dots - -> <b> by @some*/one");
    expect(html).toContain("Terms of use: https://www.inspora.design/terms#policy-tool-exports");
    expect(html).toMatch(/\/\*!\n \* The fonts are carried here[\s\S]*Copyright 2020 The DM Mono Project Authors/);
  });

  it("puts the design's text in a script without letting it end the script", () => {
    const html = htmlCode(parts(design(["halftone"], [{ text: "</script><script>alert(1)</script>" }])), files());
    expect(html).not.toContain("</script><script>alert(1)");
    expect(html).toContain("\\u003c/script>");
  });

  it("carries the Apache License's text in full with Heat glow's code, and not otherwise", () => {
    const heat = htmlCode(parts(design(["heatglow"])), files());
    expect(heat).toContain("The Apache License 2.0, under which the code its notice above names is shared:");
    expect(heat).toContain("TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION");
    expect(heat).toContain("END OF TERMS AND CONDITIONS");
    expect(reactCode(parts(design(["heatglow"])), files())).toContain("END OF TERMS AND CONDITIONS");
    expect(htmlCode(parts(design(["halftone", "perler"])), files())).not.toContain("TERMS AND CONDITIONS FOR USE");
    expect(() => htmlCode(parts(design(["heatglow"])), { ...files(), apache: null })).toThrow(/licence's text/);
  });

  it("reads as it was written: no text encoded twice (â€™ for ’) in either page", () => {
    const d = design(["halftone"], [{ text: "café ’ × …" }]);
    for (const code of [htmlCode(parts(d), files()), reactCode(parts(d), files())]) {
      expect(code).not.toMatch(/Ã|â€|Â/);
      expect(code).toContain("café ’ × …");
    }
  });
});
