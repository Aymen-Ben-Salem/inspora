import { clampText, MAX_TEXTS, type TextBlock } from "../design";
import { ID, isObject, num, type Unknown } from "../read";
import { fontById } from "./fonts";
import { readLook } from "./look";

// Text blocks are user content. Their words are cleaned and bounded wherever a design is read (this browser's
// storage, saved designs, links, the engine's worker), not only where they are typed; they are drawn as text only;
// and wherever they reach HTML or SVG (exports, share pages, titles) they go through escapeMarkup.

const MARKUP: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
/** Text made safe to put in HTML or SVG, as an element's text or an attribute's value. */
export const escapeMarkup = (text: string) => text.replace(/[&<>"']/g, (c) => MARKUP[c]);

function readText(value: Unknown, id: string): TextBlock | null {
  if (typeof value.text !== "string") return null;
  return clampText({
    id,
    text: value.text,
    font: typeof value.font === "string" && fontById(value.font) ? value.font : "grotesk",
    weight: num(value.weight, 100, 1000, 400),
    size: num(value.size, 0.02, 0.6, 0.1),
    spacing: num(value.spacing, -0.1, 0.5, 0),
    line: num(value.line, 0.7, 2, 1.1),
    align: value.align === "left" || value.align === "right" ? value.align : "center",
    rotate: num(value.rotate, -3600, 3600, 0),
    opacity: num(value.opacity, 0, 1, 1),
    colour: typeof value.colour === "string" && /^#[0-9a-f]{6}$/i.test(value.colour) ? value.colour.toLowerCase() : "#ffffff",
    x: num(value.x, 0, 1, 0.5),
    y: num(value.y, 0, 1, 0.5),
    width: num(value.width, 0.08, 1, 0.8),
    placement: value.placement === "in" || value.placement === "inside" ? value.placement : "over",
    ...readLook(value),
  });
}

/**
 * Text blocks read from anything (a link, a saved design, this browser's storage, a render job): at most four, each
 * field of the right type and in bounds, the words cleaned, the font one of the table's; what doesn't fit takes its
 * default, and what isn't a block is left out. Ids stay unique.
 */
export function readTexts(value: unknown): TextBlock[] {
  if (!Array.isArray(value)) return [];
  const taken = new Set<string>();
  const texts: TextBlock[] = [];
  value.slice(0, MAX_TEXTS).forEach((item, index) => {
    if (!isObject(item)) return;
    let id = typeof item.id === "string" && ID.test(item.id) && !taken.has(item.id) ? item.id : `t${index}`;
    while (taken.has(id)) id = `${id}x`;
    const text = readText(item, id);
    if (!text) return;
    taken.add(id);
    texts.push(text);
  });
  return texts;
}
