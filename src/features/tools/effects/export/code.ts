import { SITE_URL } from "@/lib/seo";
import { attribute, htmlCommentText, jsCommentText, jsValue, scriptText } from "../../export/escape";
import type { Credit } from "../credits";
import { type Design, fixedFrame, frameRatio, type Mask } from "../design";
import { settleLayer } from "../engine/values";
import type { StandaloneDesign, StandaloneFonts } from "../standalone/design";
import { effectById } from "../table";
import { FONT_LICENCES } from "../text/font-licences";
import { fontById, fontFileFor, fontLicenceKey, type TextFont } from "../text/fonts";
import { readTexts } from "../text/words";
import { EFFECTS_URL, namedAfter } from "./files";
import type { ExportChoice } from "./plan";
import { type Linked, linkScript, type ModuleManifest } from "./link";

// The Code export (ticket 16): one self-contained script that applies a design to any image on a page, as an HTML
// page or a React component. It is linked from the editor's own modules and holds only the design's effects
// (export/link.ts); the fonts it needs travel inside it as data: URLs, each with its licence (user, 2026-12-13:
// embed the files rather than name them); it loads nothing from Inspora and makes no request (no hosted embed:
// user, 2026-12-06). Its first comment names the design, its credits and the Terms of use; the licence notices of
// any open-source code it holds come first in the script itself. In JS, the credits and the fonts' licences are
// `/*!` comments, which bundlers keep. Text from the catalog and from people is escaped for wherever it lands
// (export/escape.ts).

export type CodeKind = ExportChoice["code"];

/** Each kind's file extension and type. */
export const CODE_FILE: Record<CodeKind, { ext: string; type: string }> = {
  html: { ext: "html", type: "text/html" },
  react: { ext: "tsx", type: "text/plain" },
};

// ---- the design as the script takes it ----------------------------------------------------------------------

/** A mask without the painted cells it doesn't use (64 × 64 of them), so a design without a painted mask stays short. */
const slimMask = (mask: Mask): Mask => (mask.kind === "paint" ? mask : { ...mask, paint: "" });

/**
 * The design as the script takes it: its visible layers with their settings worked out as the engine works them out
 * (engine/values.ts), its frame's shape (the picture's own for Fill, Original and Split for X), framing and text.
 */
export function standaloneDesign(design: Pick<Design, "frame" | "framing" | "layers" | "texts">): StandaloneDesign {
  const layers = design.layers.flatMap((layer) => {
    const entry = effectById(layer.effect);
    if (!entry || layer.hidden || !(layer.opacity > 0)) return [];
    return [{ effect: entry.id, ownColours: entry.ownColours, look: settleLayer(entry, layer), blend: layer.blend, opacity: layer.opacity, mask: slimMask(layer.mask) }];
  });
  return { frame: fixedFrame(design.frame) ? frameRatio(design.frame, { w: 1, h: 1 }) : null, framing: design.framing, layers, texts: readTexts(design.texts) };
}

/** The effects a design's script holds, by id, and whether it sets text. */
export function codeNeeds(design: StandaloneDesign) {
  return { effects: [...new Set(design.layers.map((l) => l.effect))], text: design.texts.some((t) => t.text.trim()) };
}

/** A text font file the script carries: its family, the weights it covers, and where the editor reads it and its licence. */
export type FontNeed = { font: TextFont; weight: string; key: string; licenceKey: string };

/** The text fonts' files a design's blocks are set in, one each. */
export function fontNeeds(design: StandaloneDesign): FontNeed[] {
  const needs = new Map<string, FontNeed>();
  for (const block of design.texts) {
    const font = fontById(block.font);
    if (!font || !block.text.trim()) continue;
    const file = fontFileFor(font, block.weight);
    if (!needs.has(file.key)) needs.set(file.key, { font, weight: file.weight, key: file.key, licenceKey: fontLicenceKey(font) });
  }
  return [...needs.values()];
}

// ---- what the code carries ----------------------------------------------------------------------------------

/** The files the code is made from, which the editor fetches when Code opens. */
export type CodeFiles = {
  readonly modules: ModuleManifest;
  /** The effects' own font (DM Mono) as data: URLs, and its licence, when an effect of the design sets type. */
  readonly mono: { readonly 400: string; readonly 500: string; readonly licence: string } | null;
  /** The text fonts' files as data: URLs, with their licences. */
  readonly text: readonly { readonly need: FontNeed; readonly url: string; readonly licence: string }[];
  /** The Apache License 2.0's text, when the script holds code under it. */
  readonly apache: string | null;
};

export type CodeDesign = {
  design: Design;
  credits: readonly Credit[];
  /** The HTML page's picture, a data: URL: the picture the design was made on, made smaller. Null for a placeholder. */
  picture: string | null;
};

/**
 * The design's script: the core, its effects and the text drawing it needs, then the Apache License's text when it
 * holds code under it (Apache 2.0 §4(a) asks that a copy go with the code; the MIT notices hold their text already).
 */
export function designScript(design: StandaloneDesign, files: CodeFiles): Linked {
  const linked = linkScript(files.modules, codeNeeds(design));
  if (!linked.apache) return linked;
  if (!files.apache) throw new Error("The script holds Apache-licensed code, so it needs the licence's text.");
  const licence = ["The Apache License 2.0, under which the code its notice above names is shared:", "", ...files.apache.trim().split(/\r?\n/)];
  return { ...linked, script: `${linked.script.trim()}\n\n/*!\n${licence.map((line) => ` * ${jsCommentText(line)}`.trimEnd()).join("\n")}\n */\n` };
}

/** Each credit as a line: "After Shader Dial by @raul_dronca: https://www.inspora.design/posts/shader-dial". */
export function creditLines(credits: readonly Credit[]): string[] {
  return credits.map((c) => `${c.kind} ${c.title} by @${c.creator.username}${c.href ? `: ${SITE_URL}${c.href}` : ""}`);
}

/** What the design is called in its code: its top layer's preset, else its effect. */
const nameOf = (parts: CodeDesign) => namedAfter(parts.design, parts.credits).what;

/** The lines every kind's comment starts with: what it is, its credits and the terms. */
function aboutLines(parts: CodeDesign, what: string): string[] {
  return [
    `Image effect: ${nameOf(parts)}, ${what} made with Inspora Image Effects (${EFFECTS_URL}).`,
    ...creditLines(parts.credits),
    `Terms of use: ${SITE_URL}/terms#policy-tool-exports`,
  ];
}

/** The fonts the script is given, as JS, after a kept comment (`/*!`) naming each and holding its licence. */
function fontsSource(files: CodeFiles, design: StandaloneDesign, mono: boolean): string | null {
  const text = files.text.filter((file) => fontNeeds(design).some((need) => need.key === file.need.key));
  if (!(mono && files.mono) && !text.length) return null;
  const said: string[] = [];
  const value: StandaloneFonts = {
    ...(mono && files.mono ? { mono: { 400: files.mono[400], 500: files.mono[500] } } : {}),
    ...(text.length ? { text: text.map((file) => ({ font: file.need.font.id, weight: file.need.weight, url: file.url })) } : {}),
  };
  if (mono && files.mono) said.push("The effects' own type is set in DM Mono, under the SIL Open Font License 1.1:", "", ...files.mono.licence.trim().split(/\r?\n/), "");
  for (const file of text) {
    const { font } = file.need;
    const licence = font.licence === "ofl" ? "the SIL Open Font License 1.1" : "the Apache License 2.0";
    said.push(`The text is set in ${font.family} (${FONT_LICENCES[font.id] ?? font.family}), under ${licence}:`, "", ...file.licence.trim().split(/\r?\n/), "");
  }
  // "/*!": a notice bundlers and minifiers keep, so the licences stay with the fonts in a built site
  return [
    "/*!",
    " * The fonts are carried here as files, so nothing loads from elsewhere.",
    " *",
    ...said.map((line) => ` * ${jsCommentText(line)}`.trimEnd()),
    " */",
    `const fonts = ${jsValue(value)};`,
  ].join("\n");
}

// ---- the kinds ----------------------------------------------------------------------------------------------

/** The page's picture until one is given: a placeholder for the person's own. */
const PLACEHOLDER = "your-picture.jpg";

/** In the panel's preview, the script's place, and a data: URL's contents. */
const SCRIPT_PLACEHOLDER = "/* The script (InsporaEffects) goes here: Copy code and Download include it. */";
const shortData = (text: string) => text.replace(/(data:[\w/+.-]+;base64,)[A-Za-z0-9+/=]{16,}/g, "$1…");

/** The code in full, or as the panel previews it: the script and the files' contents left out. */
export type CodeShow = { preview?: boolean };

/** A page of its own: the picture, and the script drawing the design on it in place. */
export function htmlCode(parts: CodeDesign, files: CodeFiles, show: CodeShow = {}): string {
  const design = standaloneDesign(parts.design);
  const linked = designScript(design, files);
  const fonts = fontsSource(files, design, linked.mono);
  const options = fonts ? ", { fonts }" : "";
  const page = `<!doctype html>
<!--
${aboutLines(parts, "as a page")
  .concat(
    "",
    "The script below draws this design on every image marked data-inspora-effect, in its place. It holds only this",
    "design's effects and the fonts it needs, and loads nothing from Inspora.",
    "Use your own picture: put its address in the image's src. It must be on your site, or served with CORS and given",
    'crossorigin="anonymous", because a browser doesn\'t let a script read another site\'s picture.',
  )
  .map((line) => `  ${htmlCommentText(line)}`.trimEnd())
  .join("\n")}
-->
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${attribute(nameOf(parts))}</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #f4f4f2; }
  img[data-inspora-effect] { display: block; max-width: min(100vw, 1200px); max-height: 100vh; height: auto; }
</style>
</head>
<body>
<img src="${attribute(parts.picture ?? PLACEHOLDER)}" alt="" data-inspora-effect>

<script>
${show.preview ? SCRIPT_PLACEHOLDER : scriptText(linked.script.trim())}
</script>
<script>
${fonts ? `${scriptText(fonts)}\n\n` : ""}const design = ${jsValue(design)};

InsporaEffects.applyAll("img[data-inspora-effect]", design${options});
</script>
</body>
</html>
`;
  return show.preview ? shortData(page) : page;
}

/** A React component: an <img> that shows the picture with the design drawn on it. */
export function reactCode(parts: CodeDesign, files: CodeFiles, show: CodeShow = {}): string {
  const design = standaloneDesign(parts.design);
  const linked = designScript(design, files);
  const fonts = fontsSource(files, design, linked.mono);
  const options = fonts ? "{ fonts }" : "{}";
  // a module is strict already; @ts-nocheck quiets the file, while an app importing it still reads its props' types
  const file = `// @ts-nocheck
"use client";
/* eslint-disable */

/*!
${aboutLines(parts, "as a React component")
  .concat(
    "",
    "Use it as an <img>: <InsporaEffect src=\"/photo.jpg\" alt=\"…\" />. It shows the picture, then the picture with",
    "the design drawn on it, made on the device by the script at the end of this file. That script holds only this",
    "design's effects and the fonts it needs, and loads nothing from Inspora. The picture must be on your site, or",
    "served with CORS (then add crossOrigin=\"anonymous\"), because a browser doesn't let a script read another",
    "site's picture.",
  )
  .map((line) => ` * ${jsCommentText(line)}`.trimEnd())
  .join("\n")}
 */
import { useEffect, useRef, useState, type ImgHTMLAttributes } from "react";

const design = ${jsValue(design)};
${fonts ? `\n${fonts}\n` : ""}
export default function InsporaEffect({ src, alt = "", ...props }: ImgHTMLAttributes<HTMLImageElement> & { src: string }) {
  const image = useRef(null);
  // the drawn picture, for the src it was drawn from
  const [drawn, setDrawn] = useState(null);
  useEffect(() => {
    const picture = image.current;
    if (!picture || !src) return;
    let live = true, url = null;
    InsporaEffects.render(picture, design, ${options}).then(
      (file) => {
        if (!live) return;
        url = URL.createObjectURL(file);
        setDrawn({ src, url });
      },
      (error) => console.warn("Inspora Image Effects couldn’t draw on this picture, so it is shown as it is:", error),
    );
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [src]);
  return <img ref={image} src={drawn?.src === src ? drawn.url : src} alt={alt} {...props} />;
}

// The script that draws the design: the editor's own code, with this design's effects alone.
${show.preview ? SCRIPT_PLACEHOLDER : linked.script.trim()}
`;
  return show.preview ? shortData(file) : file;
}

/** The chosen kind's code. */
export function exportCode(kind: CodeKind, parts: CodeDesign, files: CodeFiles, show: CodeShow = {}): string {
  return kind === "html" ? htmlCode(parts, files, show) : reactCode(parts, files, show);
}
