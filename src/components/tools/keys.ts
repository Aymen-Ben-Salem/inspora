"use client";

import { useEffect, useEffectEvent, useState } from "react";
import { useBrowserValue } from "./browser-value";

// The editor's keys, as every tool has them: Save from anywhere, Undo and Redo outside text fields, single keys for
// the tool's own quick changes, and Escape hiding a tooltip.

// Shortcut hints name the keys of the keyboard in use.
const isApple = () => /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);

/** Whether the keyboard is an Apple one (⌘ rather than Ctrl); true on the server. */
export const useApple = () => useBrowserValue(isApple, true);

/** The toolbar's shortcuts on this keyboard: as its tips write them (`shown`), and as `aria-keyshortcuts` names them. */
export const shortcutKeys = (apple: boolean) =>
  apple
    ? { undo: { shown: "⌘Z", named: "Meta+Z" }, redo: { shown: "⇧⌘Z", named: "Shift+Meta+Z" }, save: { shown: "⌘S", named: "Meta+S" } }
    : { undo: { shown: "Ctrl+Z", named: "Control+Z" }, redo: { shown: "Ctrl+Shift+Z", named: "Control+Shift+Z" }, save: { shown: "Ctrl+S", named: "Control+S" } };

/** Escape hides a tooltip that shows; the next move of the pointer or of the focus brings tips back. */
export function useTipsOff() {
  const [tipsOff, setTipsOff] = useState(false);
  useEffect(() => {
    if (tipsOff) {
      const back = () => setTipsOff(false);
      window.addEventListener("pointermove", back);
      window.addEventListener("focusin", back);
      return () => {
        window.removeEventListener("pointermove", back);
        window.removeEventListener("focusin", back);
      };
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setTipsOff(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tipsOff]);
  return tipsOff;
}

/** Where typing belongs to the field: the editor's keys leave it alone (a range's arrows still move it). */
const FIELDS = "input:not([type=range]), textarea, select, [contenteditable=true]";

/**
 * The editor's keys. ⌘S or Ctrl+S saves from anywhere on the page, so the browser's "Save page" never opens; outside
 * text fields ⌘Z or Ctrl+Z undoes, with Shift (or ⌘Y, Ctrl+Y) redoes; any other key without ⌘, Ctrl or Alt goes to
 * `single`, in lower case, for the tool's own.
 */
export function useEditorKeys({ save, step, single }: { save: () => void; step: (type: "undo" | "redo") => void; single: (key: string, event: KeyboardEvent) => void }) {
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented) return;
    const target = event.target as HTMLElement;
    const mod = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();
    if (mod && !event.shiftKey && !event.altKey && key === "s") {
      event.preventDefault();
      save();
      return;
    }
    if (target.closest(FIELDS)) return;
    if (mod && key === "z") {
      event.preventDefault();
      step(event.shiftKey ? "redo" : "undo");
    } else if (mod && key === "y") {
      event.preventDefault();
      step("redo");
    } else if (!mod && !event.altKey) {
      single(key, event);
    }
  });
  useEffect(() => {
    const down = (event: KeyboardEvent) => onKey(event);
    window.addEventListener("keydown", down);
    return () => window.removeEventListener("keydown", down);
  }, []);
}
