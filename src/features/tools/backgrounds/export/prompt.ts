import { SITE_URL } from "@/lib/seo";
import type { Credit } from "../credits";
import { EFFECTS } from "../effects";
import type { Frame } from "../frames";
import { lookById } from "../looks";
import { LOOP_SECONDS, type BackgroundDesign } from "../renderer/design";
import { type CodeDesign, type CodeRuntime, designUrl, jsValue, needsGlyphFont, shadersSource, toolUrl } from "./code";
import { cssStill } from "./css-still";

// The Prompt export: the design in words for a coding agent, with where it goes on the page and that place's
// rules. Copy prompt gives about eleven lines and no code; the .md file adds the exact settings, the CSS still,
// this design's shaders as readable template literals and the renderer itself, so an agent can use the code as
// it is and the page matches the design.

export const PLACEMENTS = ["Section", "Page", "Hero", "Card", "Sign-in"] as const;
export type Placement = (typeof PLACEMENTS)[number];

/** Where the prompt puts a design until another place is picked: a hero, card or sign-in frame's own; else a section. */
export const placeForFrame = (frame: Frame): Placement => (frame === "hero" ? "Hero" : frame === "card" ? "Card" : frame === "signin" ? "Sign-in" : "Section");

/** Where the background goes on the page, as the prompt's first line says it. */
const WHERE: Record<Placement, string> = {
  Section: "behind one section",
  Page: "behind the whole page",
  Hero: "behind the hero",
  Card: "as the background of a card",
  "Sign-in": "on the sign-in page",
};

/** Each placement's rules: what an agent needs to know to put it there well. */
export const PLACEMENT_RULES: Record<Placement, string> = {
  Section:
    "the canvas fills the section behind its content (position absolute, inset 0), aria-hidden and ignoring the pointer; the section gets position relative, isolation isolate and overflow hidden, and keeps its own padding.",
  Page:
    "one canvas fixed to the viewport (inset 0, full width, 100dvh tall) behind everything, aria-hidden and ignoring the pointer, so it holds still while the page scrolls over it; long text sits on solid or frosted panels.",
  Hero:
    "only the first screen (headline, the line under it and the main button), at least 80svh tall with its content centred; the canvas fills the hero behind the content. If the headline falls under 4.5:1 contrast, add a soft scrim behind the text only, never across the whole background.",
  Card:
    "the canvas fills the card behind its content and is clipped to its rounded corners (overflow hidden). With several cards, give each its own arrangement, cap the pixel ratio at 1.5 and draw only the cards on screen.",
  "Sign-in":
    "on wide screens the background fills one half of the page and the form sits on the other half on a plain surface, about 380px wide; on phones the background is a band about a third of the screen tall above the form.",
};

const two = (value: number) => value.toFixed(2);
const percent = (value: number) => `${Math.round(value * 100)}%`;

/** The effects on, in the order they stack, with their settings in words. */
export function effectWords(design: Pick<BackgroundDesign, "effects">): string {
  const settings = new Map((design.effects ?? []).map((effect) => [effect.id, effect]));
  const words = EFFECTS.filter((effect) => settings.has(effect.id)).map((effect) => {
    const setting = settings.get(effect.id)!;
    const parts = [`${effect.a.label.toLowerCase()} ${percent(setting.a)}`];
    if (effect.b) parts.push(`${effect.b.label.toLowerCase()} ${percent(setting.b)}`);
    effect.modes.forEach((mode, i) => {
      const option = mode.options[setting.modes[i] ?? 0];
      if (option) parts.push(`${mode.label.toLowerCase()} ${option.toLowerCase()}`);
    });
    return `${effect.name} (${parts.join(", ")})`;
  });
  return words.join(", ");
}

/** The credits as one sentence for the prompt. */
function creditWords(credits: readonly Credit[], escape: (text: string) => string): string {
  return credits.map((c) => `${c.kind.toLowerCase()} “${escape(c.title)}” by @${escape(c.creator.username)}${c.href ? ` (${SITE_URL}${c.href})` : ""}`).join("; ");
}

export type PromptParts = CodeDesign & { where: Placement };

/**
 * The prompt to paste into a coding agent: about eleven lines, no code. `escape` escapes text from the catalog
 * (titles, names) where it lands: nothing for plain text, Markdown's specials in the .md.
 */
export function promptText(parts: PromptParts, escape: (text: string) => string = (text) => text): string {
  const { design } = parts;
  const look = lookById(design.look);
  const mirror = [design.mirror?.[0] ? "mirrored left to right" : "", design.mirror?.[1] ? "mirrored top to bottom" : ""].filter(Boolean);
  const settings = [
    `size ${two(design.size)} (0.5–2)`,
    `warp ${two(design.warp)}`,
    ...(look.extra ? [`${look.extra.label.toLowerCase()} ${two(design.extra)}`] : []),
    `arrangement ${design.seed}`,
    `centre ${two(design.centre[0])}, ${two(design.centre[1])} (−1..1 across and down)`,
    ...mirror,
  ];
  const effects = effectWords(design);
  const loop = design.speed > 0 ? Math.round((LOOP_SECONDS / design.speed) * 10) / 10 : 0;
  const credits = creditWords(parts.credits, escape);
  return [
    `Add a moving background ${WHERE[parts.where]} of my site: “${escape(parts.name)}”, designed with Inspora Moving Backgrounds.`,
    `Look: ${look.name}, ${look.promptWords}.`,
    `Colours, in order: ${design.colours.join(", ")}, blended in OKLab so the mixes stay clean; the first is the ground.`,
    `Settings: ${settings.join(", ")}.`,
    `Effects, stacked in this order: ${effects || "none"}.`,
    loop
      ? `Motion: one seamless loop every ${loop} s (speed ${two(design.speed)}) that ends exactly where it starts; it pauses off-screen and in hidden tabs, and shows one still frame for prefers-reduced-motion.`
      : "Motion: none (speed 0): it shows one still frame.",
    ...(parts.follow > 0 ? ["Pointer: the centre eases part of the way toward the pointer (or a finger on touch screens) and drifts back when the pointer leaves."] : []),
    `Where it goes (${parts.where}): ${PLACEMENT_RULES[parts.where]}`,
    "Draw it in WebGL2 at up to 2 device pixels per CSS pixel (1.5 on touch screens), lowering the resolution when frames run slow; without WebGL2, show a still gradient of the same colours.",
    "Keep the page's own content, colours and type as they are, and keep text over the background at 4.5:1 contrast or better.",
    `${credits ? `Credit: ${credits}. ` : ""}Design link: ${designUrl(parts.code)}`,
  ].join("\n");
}

/** Markdown's specials in text from the catalog, so a title can't become a link, an image or HTML. */
export const markdownText = (text: string) => text.replace(/[\\`*_[\]<>!]/g, (ch) => `\\${ch}`);

/** A fenced block that no run of backticks inside it can close. */
function fenced(language: string, body: string): string {
  const longest = Math.max(0, ...(body.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}${language}\n${body.trimEnd()}\n${fence}`;
}

/** The .md file: the prompt, then the exact settings, the CSS still, the shaders and the renderer. */
export function promptFile(parts: PromptParts, files: CodeRuntime): string {
  const look = lookById(parts.design.look);
  const font = Boolean(files.font && needsGlyphFont(parts.design));
  const start = Math.round(Math.max(0, Math.min(1, parts.start)) * 1000) / 1000;
  const options = [
    "design",
    "shaders",
    ...(start > 0 && start < 1 ? [`start: ${start}`] : []),
    ...(parts.follow > 0 ? [`follow: ${Math.round(Math.min(1, parts.follow) * 100) / 100}`] : []),
    ...(font ? ["glyphFont: GLYPH_FONT"] : []),
  ];
  const fontNote = font
    ? [
        "",
        "The ASCII effect draws its glyphs in Inter, cut to printable ASCII. Use this font file as a data URL, with its licence (SIL Open Font License 1.1) kept beside it:",
        "",
        fenced("js", `const GLYPH_FONT = ${JSON.stringify(files.font!.url)};`),
        "",
        fenced("text", files.font!.licence),
      ]
    : [];
  return [
    `# Moving background: ${markdownText(parts.name)}`,
    "",
    `Designed with [Inspora Moving Backgrounds](${toolUrl()}). [Open and change this design](${designUrl(parts.code)}).`,
    "",
    "## Prompt",
    "",
    promptText(parts, markdownText).split("\n").join("\n\n"),
    "",
    "## The design",
    "",
    `The exact settings the renderer below takes (${look.name}, ${parts.design.colours.length} colours${parts.design.effects?.length ? `, ${parts.design.effects.length} effect${parts.design.effects.length > 1 ? "s" : ""}` : ""}):`,
    "",
    fenced("js", `const design = ${jsValue(parts.design)};`),
    "",
    "## Without WebGL2",
    "",
    "A still of the design in CSS gradients, for the background's element: it shows while the shaders get ready, and instead of the canvas where WebGL2 is missing.",
    "",
    fenced("css", `.moving-background {\n  background: ${cssStill(parts.design)};\n}`),
    "",
    "## Shaders",
    "",
    "This design's shaders, exactly as the editor draws them: its look's, and its effects' in the order they stack.",
    "",
    fenced("js", `const shaders = ${shadersSource(parts.design)};`),
    ...fontNote,
    "",
    "## Renderer",
    "",
    "Use this code as it is, so the background matches the design. `InsporaBackground.play(canvas, options)` draws on a `<canvas>` sized by CSS (give it width and height 100%) and returns `{ play, pause, seek, set, stop }`, or `null` where WebGL2 is missing (show the CSS still then). It pauses off-screen and in hidden tabs, starts paused for prefers-reduced-motion and lowers its resolution when frames run slow.",
    "",
    fenced("js", `const background = InsporaBackground.play(document.querySelector("canvas"), { ${options.join(", ")} });`),
    "",
    "The renderer, as `InsporaBackground` (the editor's own, readable build; its licence notice comes first):",
    "",
    fenced("js", files.runtime),
    "",
  ].join("\n");
}
