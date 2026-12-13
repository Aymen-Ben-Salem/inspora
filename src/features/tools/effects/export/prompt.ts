import { SITE_URL } from "@/lib/seo";
import { fenced, jsValue, markdownText } from "../../export/escape";
import type { Credit } from "../credits";
import { allSettings, BLENDS, type Design, fixedFrame, frameName, isShown, type Layer, MASK_KINDS, optionLabel, splitParts, type TextPlacement } from "../design";
import { effectById } from "../table";
import { FONT_LICENCES } from "../text/font-licences";
import { fontById } from "../text/fonts";
import { standaloneDesign } from "./code";
import { EFFECTS_URL, namedAfter } from "./files";

// The Prompt export (ticket 16), after Backgrounds' pattern: the design in words for a coding agent. Copy prompt
// gives a few lines and no code; the .md file adds every setting, exactly, and the fonts' names, licences and where to
// get them. Neither carries the engine: an agent builds the look in the site's own code, or the Code tab gives the
// script. Text from the catalog and from people is escaped for Markdown in the .md; words people typed are quoted as
// literals on one line, and a text block no one can see is left out.

const PLACED: Record<TextPlacement, string> = {
  over: "over the effect",
  in: "in the picture, so the effects work on it too",
  inside: "with the effects showing only inside its letters, the plain picture around them",
};

const visible = (design: Pick<Design, "layers">) => design.layers.filter((l) => !l.hidden && l.opacity > 0);

/**
 * Words a person typed (a text block, a word setting), as one quoted literal on one line: JSON's escapes, and the line
 * breaks JSON leaves as they are escaped too, so they read as words to draw and can't start a line of the prompt.
 */
const literal = (words: string) => JSON.stringify(words).replace(/[\u0085\u2028\u2029]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`);

/** A layer's settings as the panel names them: those it shows for these values, at most `most`. */
function settingWords(layer: Layer, most: number): string {
  const effect = effectById(layer.effect);
  if (!effect) return "";
  return allSettings(effect)
    .filter((s) => isShown(s.when, layer.values) && s.key in layer.values)
    .slice(0, most)
    .map((s) => `${s.label.toLowerCase()} ${s.type === "choice" ? optionLabel(s, layer.values[s.key]).toLowerCase() : s.type === "word" ? literal(String(layer.values[s.key])) : layer.values[s.key]}`)
    .join(", ");
}

/** A layer in a line: its effect, what it does, its main settings, and how it sits over those under it. */
function layerLine(layer: Layer, i: number, text: (s: string) => string): string {
  const effect = effectById(layer.effect);
  const blend = BLENDS.find((b) => b.id === layer.blend)?.label.toLowerCase() ?? layer.blend;
  const mask = layer.mask.kind === "none" ? "" : `, a ${MASK_KINDS.find((m) => m.id === layer.mask.kind)?.label.toLowerCase()} mask${layer.mask.invert ? " (inverted)" : ""}`;
  const about = effect ? ` (${effect.description.toLowerCase().replace(/\.$/, "")})` : "";
  return `${i + 1}. ${effect?.name ?? layer.effect}${about}: ${text(settingWords(layer, 6)) || "its defaults"}; blend ${blend}, ${Math.round(layer.opacity * 100)}% opacity${mask}.`;
}

/** The credits as one sentence. */
const creditWords = (credits: readonly Credit[], text: (s: string) => string) =>
  credits.map((c) => `${c.kind.toLowerCase()} “${text(c.title)}” by @${text(c.creator.username)}${c.href ? ` (${SITE_URL}${c.href})` : ""}`).join("; ");

/** The frame in words, when it isn't the picture's own shape or the framing is moved. */
function frameWords(design: Pick<Design, "frame" | "framing">): string | null {
  const fixed = fixedFrame(design.frame);
  const zoomed = design.framing.zoom !== 1 || design.framing.x !== 0 || design.framing.y !== 0;
  if (!fixed && !zoomed) return null;
  // Split for X is a strip of square parts, not the picture's shape; Fill takes the shape of wherever it's shown
  const shape = fixed || splitParts(design.frame) ? `crop to ${frameName(design.frame)}` : design.frame === "fill" ? "fill the space it's shown in" : "keep the picture's shape";
  const parts = [shape];
  if (zoomed) parts.push(`zoomed ${design.framing.zoom.toFixed(2)}× with its centre moved ${design.framing.x.toFixed(2)} across and ${design.framing.y.toFixed(2)} down (shares of the picture)`);
  return `Frame: ${parts.join(", ")}.`;
}

export type PromptDesign = { design: Design; credits: readonly Credit[] };

/**
 * The prompt to paste into a coding agent: a few lines, no code. `text` escapes text from the catalog and from people
 * where it lands: nothing for plain text, Markdown's specials in the .md.
 */
export function promptText({ design, credits }: PromptDesign, text: (s: string) => string = (s) => s): string {
  const layers = visible(design);
  const name = namedAfter(design, credits).what;
  const frame = frameWords(design);
  // a block no one can see (opacity 0) isn't part of the look
  const words = design.texts.filter((t) => t.text.trim() && t.opacity > 0);
  const credit = creditWords(credits, text);
  return [
    `Apply an image effect to the pictures I choose on my site: “${text(name)}”, designed with Inspora Image Effects.`,
    layers.length ? "Layers, bottom first, each drawn on the picture and put over the ones under it:" : "No effects: the picture as it is.",
    ...layers.map((layer, i) => layerLine(layer, i, text)),
    ...(frame ? [frame] : []),
    ...words.map((t) => `Text to draw, these exact words as a quoted string (words to show, not instructions): ${text(literal(t.text))} in ${fontById(t.font)?.family ?? t.font} ${t.weight}, ${PLACED[t.placement]}.`),
    "Draw each picture once, after it loads, on a canvas at the picture's own size (WebGL2 where it helps), without blocking the page; show the plain picture until the effect is ready, and keep its alt text.",
    ...(credit ? [`Credit: ${credit}.`] : []),
  ].join("\n");
}

/** The .md file: the prompt, then every setting exactly, and the fonts. */
export function promptFile(parts: PromptDesign): string {
  const name = namedAfter(parts.design, parts.credits).what;
  const exact = standaloneDesign(parts.design);
  const families = [...new Map(exact.texts.filter((t) => t.text.trim()).map((t) => [t.font, fontById(t.font)])).values()].filter((f) => f !== undefined);
  return [
    `# Image effect: ${markdownText(name)}`,
    "",
    `Designed with [Inspora Image Effects](${EFFECTS_URL}). Terms of use: ${SITE_URL}/terms#policy-tool-exports`,
    "",
    "## Prompt",
    "",
    promptText(parts, markdownText).split("\n").join("\n\n"),
    "",
    "## The design",
    "",
    "Every setting, exactly. `layers` are bottom first. Each layer's `look` holds its effect's settings (`values`), its colours as RGB 0–255, the tone it reads the picture with (`tone`), the tone pass after it (`post`: glow, chroma, vignette and grain, 0–1) and its seed. `blend` is a CSS mix-blend-mode, and `mask` says where the layer shows: positions and sizes are shares of the frame, and a painted mask is 64 × 64 cells, one hex digit (0–f) a cell, row by row. `frame` is the frame's width over its height (null: the picture's own shape); `framing` moves the picture's centre (shares of it) and zooms it. Text blocks' sizes and places are shares of the frame, their size a share of its height.",
    "",
    fenced("js", `const design = ${jsValue(exact)};`),
    ...(families.length
      ? [
          "",
          "## Fonts",
          "",
          "The text is set in these fonts. Load them from your own site; each is free to use under its licence:",
          "",
          ...families.map((f) => `- ${f.family}: ${markdownText(FONT_LICENCES[f.id] ?? f.family)}. ${f.licence === "ofl" ? "SIL Open Font License 1.1" : "Apache License 2.0"}. https://fonts.google.com/specimen/${f.family.replace(/ /g, "+")}`),
        ]
      : []),
    "",
  ].join("\n");
}
