import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import type { Credit } from "../credits";
import { EFFECTS } from "../effects";
import { LOOKS } from "../looks";
import type { BackgroundDesign } from "../renderer/design";
import { type CodeDesign, cssCode, designShaders, htmlCode, jsCommentText, jsValue, needsGlyphFont, reactCode, shadersSource, templateLiteral } from "./code";

const raul: Credit = { kind: "After", post: "shader-dial", title: "Shader Dial", creator: { name: "Raul", username: "raul_dronca" }, href: "/posts/shader-dial" };
// a title written to break out of whatever it lands in
const hostile: Credit = { kind: "Colours from", post: "x", title: "a --> b */ c </script><script>alert(1)</script> ${x} `d`", creator: { name: "X", username: "x" }, href: null };

const design: BackgroundDesign = {
  look: "silk",
  colours: ["#11356f", "#315799", "#eda7d6"],
  size: 1,
  warp: 0.5,
  speed: 0.4,
  extra: 0.5,
  seed: 3,
  centre: [0.2, -0.1],
  mirror: [true, false],
  effects: [
    { id: "grain", a: 0.3, b: 0.5, modes: [0] },
    { id: "bloom", a: 0.5, b: 0.5, modes: [] },
  ],
};
const parts = (over: Partial<CodeDesign> = {}): CodeDesign => ({ design, name: "Silk", credits: [raul], code: "AbC_d-1", start: 0, follow: 0, ...over });
const files = { runtime: '"use strict";var InsporaBackground=(()=>{return{play(){}}})();' };

/** The value of a template literal, as JS reads it. */
const evaluate = (source: string): unknown => new Function(`return ${source};`)();

describe("a design's shaders", () => {
  it("are its look's and its effects', in the order they stack, whatever order the design lists them in", () => {
    const shaders = designShaders(design);
    expect(shaders.look.id).toBe("silk");
    expect(shaders.effects.map((e) => e.id)).toEqual(["bloom", "grain"]);
    expect(Object.keys(shaders.look)).toEqual(["id", "glsl"]);
    expect(shaders.effects.find((e) => e.id === "grain")).toMatchObject({ stage: "display", everyFrame: true });
  });

  it("come out as JS whose GLSL reads back exactly, for every look and effect", () => {
    for (const look of LOOKS) {
      const source = shadersSource({ look: look.id, effects: EFFECTS.map((e) => ({ id: e.id, a: 0.5, b: 0.5, modes: [] })) });
      const back = evaluate(source) as { look: { glsl: string; prePass?: unknown }; effects: { id: string; glsl: string }[] };
      expect(back.look.glsl, look.id).toBe(look.glsl);
      expect(back.look.prePass, look.id).toEqual(look.prePass);
      expect(back.effects.map((e) => e.glsl)).toEqual(EFFECTS.map((e) => e.glsl));
    }
  });

  it("need the glyph font only with ASCII on", () => {
    expect(needsGlyphFont(design)).toBe(false);
    expect(needsGlyphFont({ effects: [{ id: "ascii", a: 0.4, b: 0.5, modes: [0, 0] }] })).toBe(true);
  });
});

describe("escaping", () => {
  it("keeps text inside a template literal, a script and a comment", () => {
    const text = "a `b` ${c} \\ </script> <!-- d";
    expect(evaluate(templateLiteral(text))).toBe(text);
    expect(templateLiteral(text)).not.toMatch(/<\/script|<!--/i);
    expect(jsCommentText("a */ b")).not.toContain("*/");
    expect(evaluate(jsValue({ t: "</script>" }))).toEqual({ t: "</script>" });
    expect(jsValue({ t: "</script>" })).not.toContain("</");
    const separator = String.fromCharCode(0x2028);
    expect(jsValue({ t: separator })).not.toContain(separator);
    expect(evaluate(jsValue({ t: separator }))).toEqual({ t: separator });
  });
});

describe("HTML", () => {
  const html = htmlCode(parts({ credits: [raul, hostile], start: 0.25, follow: 1 }), files);

  it("is one page with the renderer, the design, its shaders and the CSS still", () => {
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain(files.runtime);
    expect(html).toContain('"#11356f"');
    expect(html).toContain('id: "silk"');
    expect(html).toContain("background:\n");
    expect(html).toContain('InsporaBackground.play(document.querySelector(".moving-background canvas"), { design, shaders, start: 0.25, follow: 1 });');
  });

  it("names the credits and the design's link in a comment", () => {
    expect(html).toContain("After Shader Dial by @raul_dronca: https://www.inspora.design/posts/shader-dial");
    expect(html).toContain("Open and change this design: https://www.inspora.design/tools/backgrounds#AbC_d-1");
  });

  it("can't be broken by a title: one comment, and after it two scripts and nothing else opened", () => {
    expect(html.match(/<!--/g)).toHaveLength(1);
    expect(html.match(/-->/g)).toHaveLength(1);
    // inside the comment a title's tags are only text; after it, the page is all ours
    const page = html.slice(html.indexOf("-->"));
    expect(page.match(/<script>/g)).toHaveLength(2);
    expect(page.match(/<\/script>/g)).toHaveLength(2);
    expect(page).not.toContain("alert(1)");
  });

  it("leaves out the start at the loop's start and the follow when it's off", () => {
    expect(htmlCode(parts(), files)).toContain("{ design, shaders });");
  });

  it("carries the glyph font and its licence only when ASCII is on", () => {
    const font = { url: "data:font/woff2;base64,AAAA", licence: "Copyright (c) 2020 The Inter Project Authors\nSIL OPEN FONT LICENSE Version 1.1" };
    expect(htmlCode(parts(), { ...files, font })).not.toContain("GLYPH_FONT");
    const ascii = htmlCode(parts({ design: { ...design, effects: [{ id: "ascii", a: 0.4, b: 0.5, modes: [0, 0] }] } }), { ...files, font });
    expect(ascii).toContain('const GLYPH_FONT = "data:font/woff2;base64,AAAA";');
    expect(ascii).toContain(" * SIL OPEN FONT LICENSE Version 1.1");
    expect(ascii).toContain("glyphFont: GLYPH_FONT });");
  });
});

describe("React", () => {
  const react = reactCode(parts({ credits: [hostile], follow: 1 }), files);

  it("is a client component whose module carries the renderer", () => {
    expect(react.startsWith('// @ts-nocheck\n"use client";\n')).toBe(true);
    expect(react).toContain("export default function MovingBackground({ className, style }: { className?: string; style?: CSSProperties })");
    expect(react).toContain("InsporaBackground.play(canvas.current, { design, shaders, follow: 1 })");
    expect(react).toContain("return () => background?.stop();");
    // a module is strict already: the bundle's directive is dropped
    expect(react).toContain("var InsporaBackground=");
    expect(react).not.toContain('"use strict"');
  });

  it("keeps its comment closed whatever the credits say", () => {
    const comment = react.slice(react.indexOf("/*\n"), react.indexOf(" */\nimport"));
    expect(comment).not.toContain("*/");
  });

  it("type-checks in an app that uses it as its comment says, under strict TypeScript", () => {
    // two files that exist only here, beside this test so "react" resolves to the project's own types
    const at = (name: string) => path.join(path.dirname(fileURLToPath(import.meta.url)), name);
    const app = new Map([
      [at("app-moving-background.tsx"), react],
      [at("app-page.tsx"), 'import MovingBackground from "./app-moving-background";\nexport const plain = <MovingBackground />;\nexport const styled = <MovingBackground className="fill" style={{ opacity: 0.8 }} />;\n'],
    ]);
    const options: ts.CompilerOptions = { strict: true, noEmit: true, skipLibCheck: true, types: [], jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, target: ts.ScriptTarget.ES2022 };
    const host = ts.createCompilerHost(options);
    const { fileExists, readFile, getSourceFile } = host;
    const own = (name: string) => app.get(path.normalize(name));
    host.fileExists = (name) => own(name) !== undefined || fileExists.call(host, name);
    host.readFile = (name) => own(name) ?? readFile.call(host, name);
    host.getSourceFile = (name, version, ...rest) => {
      const text = own(name);
      return text === undefined ? getSourceFile.call(host, name, version, ...rest) : ts.createSourceFile(name, text, version);
    };
    const program = ts.createProgram([...app.keys()], options, host);
    expect(ts.getPreEmitDiagnostics(program).map((d) => ts.flattenDiagnosticMessageText(d.messageText, " "))).toEqual([]);
  }, 60000);
});

describe("CSS", () => {
  it("is the design's still, a layer a line, with its credits", () => {
    const css = cssCode(parts());
    expect(css).toContain(".moving-background {\n  background:\n    ");
    expect(css.trimEnd().endsWith("#11356f;\n}")).toBe(true);
    expect(css).toContain("After Shader Dial by @raul_dronca");
  });
});
