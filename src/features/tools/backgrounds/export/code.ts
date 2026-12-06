import { SITE_URL } from "@/lib/seo";
import type { Credit } from "../credits";
import { EFFECTS } from "../effects";
import { lookById } from "../looks";
import { type EffectProgram, type LookProgram, effectProgram, lookProgram } from "../renderer/catalog";
import type { BackgroundDesign } from "../renderer/design";
import { embedQuery } from "../standalone/embed-request";
import { cssStill } from "./css-still";

// The Code export: a design as a page of its own (HTML), a React component, a still in CSS, or one <iframe> line
// for the embed page. HTML and React carry the renderer the editor draws with (public/tools/backgrounds/scripts/
// runtime.min.js, bundled from the same modules) and only this design's shaders, so they run with nothing loaded
// from Inspora and draw what the stage draws. Every kind names the design's credits in a comment. Text from the
// catalog (titles, names) is escaped for wherever it lands: an HTML comment, a JS comment, a string or a
// template literal.

export type CodeKind = "html" | "react" | "css" | "embed";

export type CodeDesign = {
  design: BackgroundDesign;
  /** What the design is called: its house preset's name, else its shape's ("Silk"). */
  name: string;
  credits: readonly Credit[];
  /** The design's long-link code. */
  code: string;
  /** Where in the loop it starts, 0..1. */
  start: number;
  /** Pointer-follow, 0..1 (0 off). */
  follow: number;
};

/** The files HTML and React carry: the renderer, and the ASCII effect's font when it's on. */
export type CodeRuntime = {
  /** runtime.min.js (or, for the prompt's .md, runtime.js). */
  runtime: string;
  /** The font as a data: URL and its licence, when the design has the ASCII effect on. */
  font?: { url: string; licence: string } | null;
};

/** The embed page's options. */
export type EmbedChoice = { still: boolean; dpr1: boolean };

/** The shaders a design draws with: its look's, and those of the effects it has on, in the order they stack. */
export function designShaders(design: Pick<BackgroundDesign, "look" | "effects">): { look: LookProgram; effects: EffectProgram[] } {
  const on = new Set((design.effects ?? []).map((effect) => effect.id));
  return { look: lookProgram(lookById(design.look)), effects: EFFECTS.filter((effect) => on.has(effect.id)).map(effectProgram) };
}

/** Whether the design draws glyphs (ASCII), so its code needs the font. */
export function needsGlyphFont(design: Pick<BackgroundDesign, "effects">): boolean {
  const on = new Set((design.effects ?? []).map((effect) => effect.id));
  return EFFECTS.some((effect) => effect.glyphs && on.has(effect.id));
}

// ---- escaping ---------------------------------------------------------------------------------------------

/** Text for inside an HTML comment: no "--", so nothing in it can end the comment or open another. */
export const htmlCommentText = (text: string) => text.replace(/-(?=-)/g, "- ");

/** Text for inside a JS block comment. */
export const jsCommentText = (text: string) => text.replace(/\*\//g, "* /");

/** A value as JS (JSON), safe inside a <script> element too. */
/** U+2028 and U+2029: line breaks to old JS engines inside a string. */
const LINE_BREAKS = new RegExp(`[${String.fromCharCode(0x2028, 0x2029)}]`, "g");

export const jsValue = (value: unknown, indent = 2) => JSON.stringify(value, null, indent).replace(/</g, "\\u003c").replace(LINE_BREAKS, (ch) => `\\u${ch.charCodeAt(0).toString(16)}`);

/** Text as a JS template literal, safe inside a <script> element too. */
export function templateLiteral(text: string): string {
  const body = text
    .replace(/\\/g, "\\\\")
    .replace(/`/g, "\\`")
    .replace(/\$\{/g, "\\${")
    .replace(/<\/(script)/gi, "<\\/$1")
    .replace(/<!--/g, "<\\!--");
  return `\`${body}\``;
}

/** Script text safe inside a <script> element. */
const scriptText = (text: string) => text.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");

/** An attribute value. */
const attribute = (text: string) => text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// ---- what every kind says ----------------------------------------------------------------------------------

/** The tool's page, and the design's link in it. */
export const toolUrl = () => `${SITE_URL}/tools/backgrounds`;
export const designUrl = (code: string) => `${toolUrl()}#${code}`;

/** Each credit as a line: "After Shader Dial by @raul_dronca: https://www.inspora.design/posts/shader-dial". */
export function creditLines(credits: readonly Credit[]): string[] {
  return credits.map((c) => `${c.kind} ${c.title} by @${c.creator.username}${c.href ? `: ${SITE_URL}${c.href}` : ""}`);
}

/** The lines every kind's comment starts with: what it is, its credits and its link. */
function aboutLines(parts: CodeDesign, what: string): string[] {
  return [`Moving background: ${parts.name}, ${what} made with Inspora Moving Backgrounds (${toolUrl()}).`, ...creditLines(parts.credits), `Open and change this design: ${designUrl(parts.code)}`];
}

/** The start and pointer-follow, as the options play() is given after the design and shaders. */
function playExtras(parts: CodeDesign, font: boolean): string[] {
  const start = Math.round(Math.max(0, Math.min(1, parts.start)) * 1000) / 1000;
  return [
    ...(start > 0 && start < 1 ? [`start: ${start}`] : []),
    ...(parts.follow > 0 ? [`follow: ${Math.round(Math.min(1, parts.follow) * 100) / 100}`] : []),
    ...(font ? ["glyphFont: GLYPH_FONT"] : []),
  ];
}

function programSource(program: LookProgram | EffectProgram, indent: string): string {
  const inner = `${indent}  `;
  const fields = Object.entries(program).map(([key, value]) => (key === "glsl" ? `${inner}glsl: ${templateLiteral(value as string)},` : `${inner}${key}: ${JSON.stringify(value)},`));
  return `{\n${fields.join("\n")}\n${indent}}`;
}

/** The design's shaders as JS, the GLSL as readable template literals. */
export function shadersSource(design: Pick<BackgroundDesign, "look" | "effects">): string {
  const { look, effects } = designShaders(design);
  const list = effects.length ? `[\n${effects.map((effect) => `    ${programSource(effect, "    ")},`).join("\n")}\n  ]` : "[]";
  return `{\n  look: ${programSource(look, "  ")},\n  effects: ${list},\n}`;
}

const fontSource = (font: NonNullable<CodeRuntime["font"]>) =>
  [
    "/*",
    " * The ASCII effect's glyphs are drawn in Inter, cut to printable ASCII, under the SIL Open Font License 1.1:",
    ...font.licence.trim().split(/\r?\n/).map((line) => ` * ${jsCommentText(line)}`.trimEnd()),
    " */",
    `const GLYPH_FONT = ${JSON.stringify(font.url)};`,
  ].join("\n");

/** The CSS still, a layer a line, for a stylesheet. */
function cssLayers(still: string, indent: string): string {
  // commas between layers, not those inside a gradient's brackets
  const layers: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < still.length; i++) {
    const ch = still[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (ch === "," && depth === 0) {
      layers.push(still.slice(start, i).trim());
      start = i + 1;
    }
  }
  layers.push(still.slice(start).trim());
  return layers.map((layer) => `${indent}${layer}`).join(",\n");
}

// ---- the kinds ---------------------------------------------------------------------------------------------

/** A page of its own: the background fills it behind the content, drawn by the renderer in the file. */
export function htmlCode(parts: CodeDesign, files: CodeRuntime): string {
  const font = Boolean(files.font && needsGlyphFont(parts.design));
  const options = [`design`, `shaders`, ...playExtras(parts, font)];
  return `<!doctype html>
<!--
${aboutLines(parts, "as a page")
  .concat("", "It runs on its own: the renderer the editor draws with and this design's shaders are in this file,", "and nothing loads from Inspora. Your page's content goes in <body>, after the background.")
  .map((line) => `  ${htmlCommentText(line)}`.trimEnd())
  .join("\n")}
-->
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${attribute(parts.name)}</title>
<style>
  html, body { margin: 0; min-height: 100%; }
  /* The background: fixed behind the page. Its CSS still shows while the shaders get ready, and where WebGL2 is missing. */
  .moving-background {
    position: fixed;
    inset: 0;
    z-index: -1;
    pointer-events: none;
    background:
${cssLayers(cssStill(parts.design), "      ")};
  }
  .moving-background canvas { display: block; width: 100%; height: 100%; }
</style>
</head>
<body>
<div class="moving-background" aria-hidden="true"><canvas></canvas></div>

<script>
${scriptText(files.runtime.trim())}
</script>
<script>
${font ? `${scriptText(fontSource(files.font!))}\n\n` : ""}const design = ${jsValue(parts.design)};

const shaders = ${scriptText(shadersSource(parts.design))};

InsporaBackground.play(document.querySelector(".moving-background canvas"), { ${options.join(", ")} });
</script>
</body>
</html>
`;
}

/** A React component that fills the element it's in, behind that element's content. */
export function reactCode(parts: CodeDesign, files: CodeRuntime): string {
  const font = Boolean(files.font && needsGlyphFont(parts.design));
  const options = [`design`, `shaders`, ...playExtras(parts, font)];
  // a module is strict already; the bundle's own "use strict" would sit mid-file
  const runtime = files.runtime.trim().replace(/^"use strict";\s*/, "");
  return `// @ts-nocheck
"use client";
/* eslint-disable */

/*
${aboutLines(parts, "as a React component")
  .concat(
    "",
    "Put <MovingBackground /> first inside the element it should fill. Give that element position: relative (or",
    "absolute, fixed or sticky) and isolation: isolate, so the background stays behind its content. It runs on its",
    "own: the renderer the editor draws with and this design's shaders are in this file, and nothing loads from",
    "Inspora.",
  )
  .map((line) => ` * ${jsCommentText(line)}`.trimEnd())
  .join("\n")}
 */
import { useEffect, useRef } from "react";

const design = ${jsValue(parts.design)};

const shaders = ${shadersSource(parts.design)};

/** Shown while the shaders get ready, and where WebGL2 is missing. */
const still = ${JSON.stringify(cssStill(parts.design))};
${font ? `\n${fontSource(files.font!)}\n` : ""}
export default function MovingBackground({ className, style }) {
  const canvas = useRef(null);
  useEffect(() => {
    const background = InsporaBackground.play(canvas.current, { ${options.join(", ")} });
    return () => background?.stop();
  }, []);
  return (
    <div
      aria-hidden="true"
      className={className}
      style={{ position: "absolute", inset: 0, zIndex: -1, overflow: "hidden", pointerEvents: "none", background: still, ...style }}
    >
      <canvas ref={canvas} style={{ display: "block", width: "100%", height: "100%" }} />
    </div>
  );
}

// The renderer the editor draws with, as InsporaBackground (built from the same source, minified).
${runtime}
`;
}

/** The design as a still in CSS gradients. */
export function cssCode(parts: CodeDesign): string {
  return `/*
${aboutLines(parts, "as a still in CSS gradients")
  .concat("", "Close to the design, without its motion or effects: for places that can't run WebGL, or as a placeholder.")
  .map((line) => ` * ${jsCommentText(line)}`.trimEnd())
  .join("\n")}
 */
.moving-background {
  background:
${cssLayers(cssStill(parts.design), "    ")};
}
`;
}

/** The embed page's address for the design. */
export function embedUrl(origin: string, code: string, choice: EmbedChoice, start: number): string {
  const query = embedQuery({ still: choice.still, dpr: choice.dpr1 ? 1 : undefined, at: choice.still ? start : undefined });
  return `${origin}/tools/backgrounds/embed${query}#${code}`;
}

/** One <iframe> line for the embed page (after a comment line with the credits). */
export function embedCode(parts: CodeDesign, origin: string, choice: EmbedChoice): string {
  const credits = parts.credits.map((c) => `${c.kind.toLowerCase()} ${c.title} by @${c.creator.username}`).join(", ");
  // where it goes, as the React component says: a parent that holds it behind its content, never behind its colour
  const comment = `Moving background: ${parts.name}${credits ? `, ${credits}` : ""}. Put the iframe first inside the element it fills, and give that element position: relative and isolation: isolate. Made with Inspora Moving Backgrounds: ${designUrl(parts.code)}`;
  const src = embedUrl(origin, parts.code, choice, parts.start);
  return `<!-- ${htmlCommentText(comment)} -->
<iframe src="${attribute(src)}" title="${attribute(`Moving background: ${parts.name}`)}" aria-hidden="true" tabindex="-1" loading="lazy" style="position:absolute;inset:0;width:100%;height:100%;border:0;pointer-events:none;z-index:-1"></iframe>
`;
}

/** The chosen kind's code. */
export function exportCode(kind: CodeKind, parts: CodeDesign, files: CodeRuntime, origin: string, embed: EmbedChoice): string {
  if (kind === "html") return htmlCode(parts, files);
  if (kind === "react") return reactCode(parts, files);
  if (kind === "css") return cssCode(parts);
  return embedCode(parts, origin, embed);
}

/** HTML and React carry the renderer; CSS and Embed don't. */
export const carriesRuntime = (kind: CodeKind) => kind === "html" || kind === "react";

/** The file's extension and type for each kind that downloads. */
export const CODE_FILE: Record<Exclude<CodeKind, "embed">, { ext: string; type: string }> = {
  html: { ext: "html", type: "text/html" },
  react: { ext: "tsx", type: "text/plain" },
  css: { ext: "css", type: "text/css" },
};
