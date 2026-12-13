"use client";

import { type PointerEvent, type ReactNode, useEffect, useEffectEvent, useRef, useState } from "react";
import { Pipette } from "lucide-react";
import { type Hsv, hexToHsv, hsvToHex } from "@/features/tools/color/hsv";
import { toHex } from "@/features/tools/color/palette";
import { useBrowserValue } from "./browser-value";
import { useDismiss } from "./dismiss";
import { useTouchSlider } from "./touch-slider";
import styles from "./tools.module.css";

type EyeDropperWindow = Window & { EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> } };
const hasEyeDropper = () => typeof (window as EyeDropperWindow).EyeDropper === "function";
const clamp = (v: number) => Math.max(0, Math.min(1, v));

/**
 * Our colour picker: a saturation and brightness square, a hue strip, the hex code (with or without #, 3 or 6
 * digits) and, where the browser has one, the eyedropper. Every change shows at once (`onLive`); the editor holds
 * them as one step until the picker closes. Escape calls `onCancel`, which puts the colour back and closes it,
 * wherever the focus is: a click on the panel can leave it on the page itself, and Safari doesn't focus a swatch
 * it clicks. A text field or a popup elsewhere keeps its own Escape, and so does the eyedropper. Enter in the hex
 * field lands the code and calls `onDone`, which closes it, and so does a press outside it (`onPressOutside`, when
 * closing that way must leave the focus where the press put it). It opens with the focus on the square.
 * `children` sit at the end of the hex row (the editor's lock and remove).
 */
export function ColourPicker({ colour, onLive, onCancel, onDone, onPressOutside, children }: { colour: string; onLive: (hex: string) => void; onCancel: () => void; onDone?: () => void; onPressOutside?: () => void; children?: ReactNode }) {
  const [hsv, setHsv] = useState<Hsv>(() => hexToHsv(colour));
  const [text, setText] = useState(colour);
  const [shown, setShown] = useState(colour);
  const eyeDropper = useBrowserValue(hasEyeDropper, false);
  // Once cancelled, the hex field losing focus as the picker closes mustn't bring back what was typed.
  const cancelled = useRef(false);
  // Escape also ends the eyedropper: that one is the eyedropper's, not a cancel.
  const dropping = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  const square = useRef<HTMLDivElement>(null);

  useEffect(() => {
    square.current?.focus({ preventScroll: true });
  }, []);

  const onEscape = useEffectEvent((event: KeyboardEvent) => {
    const node = root.current;
    // Not while hidden with its panel, nor once something has handled this Escape.
    if (event.key !== "Escape" || event.defaultPrevented || dropping.current || !node?.getClientRects().length) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target && !node.contains(target) && target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], dialog')) return;
    if ([...document.querySelectorAll('[aria-modal="true"]')].some((modal) => !modal.contains(node))) return;
    event.preventDefault();
    cancelled.current = true;
    onCancel();
  });
  useDismiss(true, [root], () => {
    if (!dropping.current) (onPressOutside ?? onDone)?.();
  }, { escape: false });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onEscape(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  // The colour changed from outside (undo, Shuffle, another swatch's value): follow it, keeping the hue strip
  // where it was for a grey and the hex field as typed while it already says this colour.
  if (colour !== shown) {
    setShown(colour);
    if (hsvToHex(hsv) !== colour) setHsv(hexToHsv(colour, hsv[0]));
    if (toHex(text) !== colour) setText(colour);
  }

  const apply = (next: Hsv) => {
    setHsv(next);
    const hex = hsvToHex(next);
    setText(hex);
    if (hex !== colour) onLive(hex);
  };
  // The hue strip on touch: a sideways drag moves it, a vertical swipe scrolls past it.
  const hueTouch = useTouchSlider({ value: Math.round(hsv[0]), min: 0, max: 359, step: 1, onLive: (hue) => apply([hue, hsv[1], hsv[2]]) });
  const fromSquare = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    apply([hsv[0], clamp((event.clientX - rect.left) / rect.width), clamp(1 - (event.clientY - rect.top) / rect.height)]);
  };
  const landText = () => {
    if (cancelled.current) return;
    const hex = toHex(text);
    if (!hex) return setText(colour); // not a colour: back to the one shown
    setText(hex);
    if (hex !== colour) {
      setHsv(hexToHsv(hex, hsv[0]));
      onLive(hex);
    }
  };

  return (
    <div ref={root} className={styles.colourEditor}>
      <div
        ref={square}
        className={styles.svSquare}
        style={{ background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(${hsv[0]} 100% 50%))` }}
        role="slider"
        tabIndex={0}
        aria-label="Saturation and brightness"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(hsv[1] * 100)}
        aria-valuetext={`Saturation ${Math.round(hsv[1] * 100)}%, brightness ${Math.round(hsv[2] * 100)}%`}
        onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); fromSquare(event); }}
        onPointerMove={(event) => event.buttons === 1 && fromSquare(event)}
        onKeyDown={(event) => {
          const d = event.shiftKey ? 0.1 : 0.02;
          const step = ({ ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, d], ArrowDown: [0, -d] } as Record<string, [number, number]>)[event.key];
          if (!step) return;
          event.preventDefault();
          apply([hsv[0], clamp(hsv[1] + step[0]), clamp(hsv[2] + step[1])]);
        }}
      >
        <i style={{ left: `${hsv[1] * 100}%`, top: `${(1 - hsv[2]) * 100}%`, background: colour }} />
      </div>
      <div className={styles.hueTrack} {...hueTouch}>
        <input
          type="range"
          min={0}
          max={359}
          value={Math.round(hsv[0])}
          aria-label="Hue"
          aria-valuetext={`Hue ${Math.round(hsv[0])}°`}
          className={styles.hue}
          onChange={(event) => apply([Number(event.target.value), hsv[1], hsv[2]])}
          onKeyDown={(event) => {
            // 4° an arrow (Shift: 30°), where a range's own 1° hardly shows
            const sign = ({ ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 } as Record<string, number>)[event.key];
            if (!sign) return;
            event.preventDefault();
            apply([Math.max(0, Math.min(359, Math.round(hsv[0]) + sign * (event.shiftKey ? 30 : 4))), hsv[1], hsv[2]]);
          }}
        />
      </div>
      <div className={styles.colourRow}>
        <span className={styles.colourChip} style={{ background: colour }} aria-hidden="true" />
        <input
          className={styles.hexField}
          value={text}
          aria-label="Hex code"
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          maxLength={9}
          onChange={(event) => {
            setText(event.target.value);
            // Six digits show at once; three wait for Enter or leaving the field (they may be the start of six).
            const hex = /^\s*#?[0-9a-f]{6}\s*$/i.test(event.target.value) ? toHex(event.target.value) : null;
            if (hex && hex !== colour) {
              setHsv(hexToHsv(hex, hsv[0]));
              onLive(hex);
            }
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            landText();
            if (toHex(text)) onDone?.();
          }}
          onBlur={landText}
        />
        {eyeDropper ? (
          <button
            type="button"
            className={styles.iconButton}
            aria-label="Pick a colour from the screen"
            data-tip="Pick from the screen"
            onClick={async () => {
              dropping.current = true;
              try {
                const { sRGBHex } = await new (window as EyeDropperWindow).EyeDropper!().open();
                const hex = toHex(sRGBHex);
                if (hex) apply(hexToHsv(hex, hsv[0]));
              } catch {
                // the person pressed Escape
              } finally {
                dropping.current = false;
              }
            }}
          >
            <Pipette size={16} aria-hidden="true" />
          </button>
        ) : null}
        {children}
      </div>
    </div>
  );
}
