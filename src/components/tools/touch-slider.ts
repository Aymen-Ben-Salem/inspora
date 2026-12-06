"use client";

import { type PointerEvent, useRef } from "react";

/** A touch moves a slider once it has gone this far sideways, and further sideways than up or down. */
const SLOP_PX = 6;

type Drag = { id: number; x: number; y: number; from: number; width: number; moving: boolean };

/**
 * A range slider on touch-first screens, handled by the element around its input: there the input takes no
 * pointer itself (`.slider` and `.hueTrack` in the CSS, with `touch-action: pan-y` on the element around it), as
 * it would jump to the finger. Only a sideways drag moves the value, by as far as the finger goes, so a vertical
 * swipe that starts on a slider scrolls the panel and leaves the slider alone, and a tap doesn't move it; a
 * trackpad on a tablet drags it the same way. Elsewhere, and for the keyboard and screen readers, the input works
 * as it is.
 */
export function useTouchSlider({ value, min, max, step, onLive, onCommit }: { value: number; min: number; max: number; step: number; onLive: (value: number) => void; onCommit?: () => void }) {
  const drag = useRef<Drag | null>(null);
  const finish = (event: PointerEvent<HTMLElement>) => {
    const current = drag.current;
    if (!current || event.pointerId !== current.id) return;
    drag.current = null;
    if (current.moving) onCommit?.();
  };
  return {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (drag.current || event.button !== 0) return;
      const input = event.currentTarget.querySelector<HTMLInputElement>('input[type="range"]');
      // Where the input takes pointers itself (a screen whose main pointer is a mouse), it handles them.
      if (!input || getComputedStyle(input).pointerEvents !== "none") return;
      drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, from: value, width: input.getBoundingClientRect().width || 1, moving: false };
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const current = drag.current;
      if (!current || event.pointerId !== current.id) return;
      const dx = event.clientX - current.x;
      if (!current.moving) {
        if (Math.abs(dx) < SLOP_PX || Math.abs(dx) <= Math.abs(event.clientY - current.y)) return;
        current.moving = true;
        event.currentTarget.setPointerCapture(event.pointerId);
      }
      const stepped = min + Math.round((current.from + (dx / current.width) * (max - min) - min) / step) * step;
      onLive(Number(Math.min(max, Math.max(min, stepped)).toFixed(6)));
    },
    onPointerUp: finish,
    onPointerCancel: finish,
  };
}
