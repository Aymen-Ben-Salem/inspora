"use client";

import { useEffect, useRef } from "react";
import styles from "./tools.module.css";

// Inspora's dropdown look, as the site navbar's "…" menu has it (components/navbar-menu.tsx): a soft grey row slides
// to the row under the pointer or the focus, and rests on the chosen one. Put it first inside a menu styled
// `styles.popMenu`; it finds its rows itself.

/**
 * Where `row` sits within the element the highlight is placed in, scrolled content included. From layout offsets, not
 * on-screen boxes: the menu opens with a small scale, which would shift a row far down a long list by a whole row.
 */
function placeOf(row: HTMLElement, base: HTMLElement) {
  let top = 0, left = 0;
  let at: Element | null = row;
  while (at instanceof HTMLElement && at !== base) {
    top += at.offsetTop;
    left += at.offsetLeft;
    at = at.offsetParent;
  }
  if (at !== base) {
    const r = row.getBoundingClientRect(), b = base.getBoundingClientRect();
    return { top: r.top - b.top + base.scrollTop - base.clientTop, left: r.left - b.left + base.scrollLeft - base.clientLeft, width: r.width, height: r.height };
  }
  return { top, left, width: row.offsetWidth, height: row.offsetHeight };
}

/** The sliding highlight of a menu whose rows match `rows`. */
export function MenuHighlight({ rows = '[role="option"]' }: { rows?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const mark = ref.current;
    const menu = mark?.parentElement;
    if (!mark || !menu) return;
    let shown = false;
    const show = (row: Element | null) => {
      const base = mark.offsetParent;
      if (!(row instanceof HTMLElement) || !(base instanceof HTMLElement) || !row.offsetParent) {
        mark.style.opacity = "0";
        shown = false;
        return;
      }
      const at = placeOf(row, base);
      // the first time it appears where it is, without sliding there
      mark.style.transition = shown ? "" : "none";
      mark.style.transform = `translate(${at.left}px, ${at.top}px)`;
      mark.style.width = `${at.width}px`;
      mark.style.height = `${at.height}px`;
      mark.style.opacity = "1";
      shown = true;
    };
    const rest = () => show(menu.querySelector(`${rows}[aria-selected="true"], ${rows}[aria-checked="true"]`));
    const onRow = (event: Event) => {
      const row = event.target instanceof Element ? event.target.closest(rows) : null;
      if (row && menu.contains(row)) show(row);
    };
    rest();
    menu.addEventListener("pointerover", onRow);
    menu.addEventListener("focusin", onRow);
    menu.addEventListener("pointerleave", rest);
    // a group folding or a search filtering moves the rows
    const moved = new MutationObserver(rest);
    moved.observe(menu, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "aria-selected", "aria-checked"] });
    return () => {
      menu.removeEventListener("pointerover", onRow);
      menu.removeEventListener("focusin", onRow);
      menu.removeEventListener("pointerleave", rest);
      moved.disconnect();
    };
  }, [rows]);
  return <span ref={ref} aria-hidden="true" className={styles.menuHighlight} />;
}
