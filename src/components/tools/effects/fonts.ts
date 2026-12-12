"use client";

import { useEffect, useRef } from "react";
import type { TextBlock } from "@/features/tools/effects/design";
import { FONT_FALLBACK as FALLBACK, fontById, fontPreviewKey, fontUrl, type TextFont } from "@/features/tools/effects/text/fonts";

// The text fonts on the page. The engine sets the blocks' letters in its worker, with fonts it loads itself; the page
// shows each family only by its name, in a subset of the family holding only those letters (a few kilobytes), loaded
// the first time the name comes into view. A family stored whole shows its name in its own regular file (15 to 147 KB),
// as no subset of it may carry its name. Nothing loads before then: opening the tool loads no text font.

/**
 * A block's type where the page sets its words itself (a device the engine can't run on): its family's name, then the
 * device's font nearest its group. The page doesn't load the family, so the device's font stands in.
 */
export function fontStack(text: Pick<TextBlock, "font">): string {
  const font = fontById(text.font);
  return `"${font?.family ?? "Inter"}", ${FALLBACK[font?.group ?? "sans"]}`;
}

/** The family its name is shown in: the name's own subset, then the device's font nearest its group. */
export const nameFamily = (font: TextFont) => `"Inspora Font Name ${font.id}", ${FALLBACK[font.group]}`;

const asked = new Set<string>();

/** Loads a family's name subset, once a page; the names set in it change as it lands. */
function loadName(font: TextFont, media: string) {
  if (asked.has(font.id) || !media || typeof FontFace === "undefined") return;
  asked.add(font.id);
  const face = new FontFace(`Inspora Font Name ${font.id}`, `url(${JSON.stringify(fontUrl(media, fontPreviewKey(font)))})`);
  face.load().then(
    (loaded) => document.fonts.add(loaded),
    () => asked.delete(font.id), // asked for again the next time it comes into view
  );
}

/** A ref for an element showing a family's name: its subset loads once the element comes into view. */
export function useFontName<T extends Element>(font: TextFont | undefined, media: string) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node || !font || asked.has(font.id)) return;
    if (typeof IntersectionObserver === "undefined") return loadName(font, media);
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      loadName(font, media);
      observer.disconnect();
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [font, media]);
  return ref;
}
