"use client";

import { type RefObject, useCallback, useEffect, useState } from "react";
import styles from "./tools.module.css";

/** A short message at the foot of the screen, sometimes with Undo, or one other thing to do about it. */
export type Toast = { text: string; undo?: () => void; action?: { label: string; run: () => void } };

/** A toast stays at least this long, and longer for longer words: about the time it takes to read them. */
export const toastMs = (toast: Toast) => Math.max(toast.undo || toast.action ? 5000 : 2600, 1800 + 55 * toast.text.length);

/**
 * The editor's toast. `say` shows words (with Undo when given what it undoes); `showToast` a toast as it is. The
 * toast keeps its words while it fades out; `shown` says whether it's up.
 */
export function useToast() {
  const [toast, setToast] = useState<Toast | null>(null);
  const [shown, setShown] = useState(false);
  const showToast = useCallback((next: Toast) => {
    setToast(next);
    setShown(true);
  }, []);
  const say = useCallback((text: string, undo?: () => void) => showToast(undo ? { text, undo } : { text }), [showToast]);
  useEffect(() => {
    if (!toast || !shown) return;
    // A toast you can undo from stays long enough to reach it; a long one, long enough to read.
    const t = setTimeout(() => setShown(false), toastMs(toast));
    return () => clearTimeout(t);
  }, [toast, shown]);
  return { toast, shown, showToast, say };
}

/**
 * The toast, announced from a status line; the pill keeps its words while it fades out, and can't be reached once
 * gone. `overViewer` lifts it over a viewer that fills the stage.
 */
export function ToastPill({ toast, shown, pillRef, overViewer }: { toast: Toast | null; shown: boolean; pillRef?: RefObject<HTMLDivElement | null>; overViewer?: boolean }) {
  return (
    <>
      <p className={styles.srOnly} role="status">{shown ? toast?.text : ""}</p>
      <div ref={pillRef} className={styles.toast} data-show={shown || undefined} data-over-viewer={overViewer || undefined} inert={!shown}>
        <span aria-hidden="true">{toast?.text}</span>
        {toast?.undo ? <button type="button" onClick={toast.undo}>Undo</button> : toast?.action ? <button type="button" onClick={toast.action.run}>{toast.action.label}</button> : null}
      </div>
    </>
  );
}
