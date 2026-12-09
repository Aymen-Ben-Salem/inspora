"use client";

import type { MouseEvent as ReactMouseEvent, RefObject } from "react";
import { Bookmark, PanelLeftOpen, Redo2, Undo2 } from "lucide-react";
import { shortcutKeys } from "./keys";
import type { SidebarState } from "./panel";
import { OWN_DISABLED_STATE } from "./picker";
import styles from "./tools.module.css";

// The picture's toolbar, as every tool has it: the sidebar's way back, history on the left, Save on the right.

/** A one-off turn of a button's icon, so a press feels answered (skipped with reduced motion). */
export function turnIcon(event: ReactMouseEvent<HTMLElement>, degrees: number, ms = 620) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  event.currentTarget.querySelector("svg")?.animate([{ transform: "rotate(0deg)" }, { transform: `rotate(${degrees}deg)` }], { duration: ms, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
}

/** The toolbar's first button while the sidebar is folded away: it brings it back. */
export function ShowSidebarButton({ sidebar }: { sidebar: SidebarState }) {
  const { id, name, trigger, show } = sidebar;
  return (
    <>
      <button ref={trigger} type="button" className={styles.toolButton} data-icon aria-label={`Show ${name}`} aria-controls={id} aria-expanded={false} data-tip={`Show ${name}`} data-tip-side="bottom-start" onClick={show}>
        <PanelLeftOpen size={16} strokeWidth={1.75} aria-hidden="true" />
      </button>
      <span className={styles.divider} aria-hidden="true" />
    </>
  );
}

/** Undo and Redo, with their shortcuts in their tips. */
export function UndoRedo({ apple, canUndo, canRedo, onStep }: { apple: boolean; canUndo: boolean; canRedo: boolean; onStep: (type: "undo" | "redo") => void }) {
  const keys = shortcutKeys(apple);
  return (
    <>
      <button type="button" className={styles.toolButton} data-icon aria-label="Undo" aria-keyshortcuts={keys.undo.named} data-tip={`Undo · ${keys.undo.shown}`} data-tip-side="bottom-start" {...OWN_DISABLED_STATE} disabled={!canUndo} onClick={() => onStep("undo")}><Undo2 size={16} strokeWidth={1.75} aria-hidden="true" /></button>
      <button type="button" className={styles.toolButton} data-icon aria-label="Redo" aria-keyshortcuts={keys.redo.named} data-tip={`Redo · ${keys.redo.shown}`} data-tip-side="bottom-start" {...OWN_DISABLED_STATE} disabled={!canRedo} onClick={() => onStep("redo")}><Redo2 size={16} strokeWidth={1.75} aria-hidden="true" /></button>
    </>
  );
}

/**
 * Save: the bookmark fills while what's on the stage is saved (as `savedAs`), and pressing it then takes it out
 * again, as saving a post does on Inspora.
 */
export function SaveButton({ apple, savedAs, buttonRef, onClick }: { apple: boolean; savedAs: string | null; buttonRef?: RefObject<HTMLButtonElement | null>; onClick: () => void }) {
  const save = shortcutKeys(apple).save;
  return (
    <button
      ref={buttonRef}
      type="button"
      className={styles.toolButton}
      data-icon
      data-save
      aria-label="Save this design"
      aria-pressed={savedAs !== null}
      aria-keyshortcuts={save.named}
      data-tip={savedAs !== null ? `Saved as “${savedAs}” · click to remove` : `Save · ${save.shown}`}
      data-tip-side="bottom-end"
      onClick={onClick}
    >
      <Bookmark size={16} strokeWidth={1.75} fill={savedAs !== null ? "currentColor" : "none"} aria-hidden="true" />
    </button>
  );
}
