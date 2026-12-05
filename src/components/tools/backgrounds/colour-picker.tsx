"use client";

import { type PointerEvent, type ReactNode, useState, useSyncExternalStore } from "react";
import { Pipette } from "lucide-react";
import { type Hsv, hexToHsv, hsvToHex } from "@/features/tools/backgrounds/color/hsv";
import { toHex } from "@/features/tools/backgrounds/color/palette";
import styles from "../tools.module.css";

const unchanging = () => () => {};
type EyeDropperWindow = Window & { EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> } };
const hasEyeDropper = () => typeof (window as EyeDropperWindow).EyeDropper === "function";
const clamp = (v: number) => Math.max(0, Math.min(1, v));

/**
 * Our colour picker: a saturation and brightness square, a hue strip, the hex code (with or without #, 3 or 6
 * digits) and, where the browser has one, the eyedropper. Every move shows live (`onLive`); letting go, a key
 * coming up, Enter or leaving the hex field lands it (`onCommit`), so a drag is one undo step. `children` sit at
 * the end of the hex row (the editor's lock and remove).
 */
export function ColourPicker({ colour, onLive, onCommit, children }: { colour: string; onLive: (hex: string) => void; onCommit: () => void; children?: ReactNode }) {
  const [hsv, setHsv] = useState<Hsv>(() => hexToHsv(colour));
  const [text, setText] = useState(colour);
  const [shown, setShown] = useState(colour);
  const eyeDropper = useSyncExternalStore(unchanging, hasEyeDropper, () => false);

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
  const fromSquare = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    apply([hsv[0], clamp((event.clientX - rect.left) / rect.width), clamp(1 - (event.clientY - rect.top) / rect.height)]);
  };
  const landText = () => {
    const hex = toHex(text);
    if (!hex) return setText(colour); // not a colour: back to the one shown
    setText(hex);
    if (hex !== colour) {
      setHsv(hexToHsv(hex, hsv[0]));
      onLive(hex);
    }
    onCommit();
  };

  return (
    <div className={styles.colourEditor}>
      <div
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
        onPointerUp={onCommit}
        onKeyDown={(event) => {
          const d = event.shiftKey ? 0.1 : 0.02;
          const step = ({ ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, d], ArrowDown: [0, -d] } as Record<string, [number, number]>)[event.key];
          if (!step) return;
          event.preventDefault();
          apply([hsv[0], clamp(hsv[1] + step[0]), clamp(hsv[2] + step[1])]);
        }}
        onKeyUp={(event) => event.key.startsWith("Arrow") && onCommit()}
      >
        <i style={{ left: `${hsv[1] * 100}%`, top: `${(1 - hsv[2]) * 100}%`, background: colour }} />
      </div>
      <input
        type="range"
        min={0}
        max={359}
        value={Math.round(hsv[0])}
        aria-label="Hue"
        aria-valuetext={`Hue ${Math.round(hsv[0])}°`}
        className={styles.hue}
        onChange={(event) => apply([Number(event.target.value), hsv[1], hsv[2]])}
        onPointerUp={onCommit}
        onKeyUp={onCommit}
      />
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
              try {
                const { sRGBHex } = await new (window as EyeDropperWindow).EyeDropper!().open();
                const hex = toHex(sRGBHex);
                if (!hex) return;
                apply(hexToHsv(hex, hsv[0]));
                onCommit();
              } catch {
                // the person pressed Escape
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
