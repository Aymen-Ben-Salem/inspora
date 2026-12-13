"use client";

import { type RefObject, useEffect, useEffectEvent } from "react";

/** A field or a popup that keeps its own Escape. */
const OWN_ESCAPE = 'input, textarea, select, [contenteditable="true"], [role="dialog"], dialog';

/**
 * Closes something a panel shows on demand (the hex codes, a colour picker) on a press outside it and, unless
 * `escape` is false, on Escape. The parts in `inside` count as inside. A press on the control that opened it
 * (`aria-expanded="true"`) is left to that control, which closes it itself, and so is a press in a popup over the
 * panel. Escape is left alone once something has handled it, while the thing is hidden with its panel, while the
 * focus is in a field or a popup elsewhere, and while a modal is open over it.
 */
export function useDismiss(
  open: boolean,
  inside: readonly RefObject<HTMLElement | null>[],
  onDismiss: (how: "escape" | "press") => void,
  { escape = true }: { escape?: boolean } = {},
) {
  const within = (target: EventTarget | null) => target instanceof Node && inside.some((part) => part.current?.contains(target));
  const onPress = useEffectEvent((event: PointerEvent) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target || within(target) || target.closest('[aria-expanded="true"]')) return;
    const popup = target.closest('[role="dialog"], dialog');
    if (popup && !popup.contains(inside[0]?.current ?? null)) return;
    onDismiss("press");
  });
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    const node = inside[0]?.current;
    if (event.key !== "Escape" || event.defaultPrevented || !node?.getClientRects().length) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target && !within(target) && target.closest(OWN_ESCAPE)) return;
    if ([...document.querySelectorAll('[aria-modal="true"]')].some((modal) => !modal.contains(node))) return;
    event.preventDefault();
    onDismiss("escape");
  });
  useEffect(() => {
    if (!open) return;
    const press = (event: PointerEvent) => onPress(event);
    const key = (event: KeyboardEvent) => onKey(event);
    document.addEventListener("pointerdown", press, true);
    if (escape) window.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", press, true);
      window.removeEventListener("keydown", key);
    };
  }, [open, escape]);
}
