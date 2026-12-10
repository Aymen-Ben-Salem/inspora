import type { TextBlock } from "@/features/tools/effects/design";
import { fontById } from "@/features/tools/effects/text/fonts";

/** A text block's type on the page: its family, then the system font closest to its group (fonts load in ticket 14). */
export function fontStack(text: Pick<TextBlock, "font">): string {
  const font = fontById(text.font);
  const fallback = { display: '"Arial Black", Impact, sans-serif', sans: "system-ui, -apple-system, Segoe UI, sans-serif", serif: 'Georgia, "Times New Roman", serif', pixel: '"Courier New", monospace', mono: "ui-monospace, Menlo, Consolas, monospace", hand: '"Segoe Print", "Bradley Hand", cursive' }[font?.group ?? "sans"];
  return `"${font?.family ?? "Inter"}", ${fallback}`;
}
