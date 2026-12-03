"use client";

import { type PointerEvent, useState, useSyncExternalStore } from "react";
import { Lock, LockOpen, Pipette, Trash2 } from "lucide-react";
import { hexToHsv, hsvToHex } from "@/features/tools/backgrounds/mockup-state";
import styles from "../tools.module.css";

const noop = () => () => {};
type EyeDropperWindow = Window & { EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> } };

/** Saturation/brightness square, hue strip, hex field and EyeDropper where the browser has one. */
export function ColourEditor({
  colour,
  locked,
  canRemove,
  onLive,
  onCommit,
  onToggleLock,
  onRemove,
}: {
  colour: string;
  locked: boolean;
  canRemove: boolean;
  onLive: (hex: string) => void;
  onCommit: () => void;
  onToggleLock: () => void;
  onRemove: () => void;
}) {
  const [hsv, setHsv] = useState(() => hexToHsv(colour));
  const [hex, setHex] = useState(colour);
  const hasDropper = useSyncExternalStore(noop, () => typeof (window as EyeDropperWindow).EyeDropper === "function", () => false);

  const apply = (next: [number, number, number]) => {
    setHsv(next);
    const value = hsvToHex(...next);
    setHex(value);
    onLive(value);
  };
  const fromSquare = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const s = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const v = Math.max(0, Math.min(1, 1 - (event.clientY - rect.top) / rect.height));
    apply([hsv[0], s, v]);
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
          const keys: Record<string, [number, number]> = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, d], ArrowDown: [0, -d] };
          const k = keys[event.key];
          if (!k) return;
          event.preventDefault();
          apply([hsv[0], Math.max(0, Math.min(1, hsv[1] + k[0])), Math.max(0, Math.min(1, hsv[2] + k[1]))]);
        }}
        onKeyUp={(event) => event.key.startsWith("Arrow") && onCommit()}
      >
        <i style={{ left: `${hsv[1] * 100}%`, top: `${(1 - hsv[2]) * 100}%` }} />
      </div>
      <input
        type="range"
        min={0}
        max={359}
        value={Math.round(hsv[0])}
        aria-label="Hue"
        className={styles.hue}
        onChange={(event) => apply([Number(event.target.value), hsv[1], hsv[2]])}
        onPointerUp={onCommit}
        onKeyUp={onCommit}
      />
      <div className={styles.colourRow}>
        <span className={styles.colourChip} style={{ background: hex }} aria-hidden="true" />
        <input
          className={styles.hexField}
          value={hex}
          aria-label="Hex code"
          spellCheck={false}
          onChange={(event) => {
            const value = event.target.value.trim();
            setHex(value);
            if (/^#[0-9a-f]{6}$/i.test(value)) {
              setHsv(hexToHsv(value.toLowerCase()));
              onLive(value.toLowerCase());
            }
          }}
          onBlur={onCommit}
        />
        {hasDropper ? (
          <button
            type="button"
            className={styles.iconButton}
            aria-label="Pick a colour from the screen"
            onClick={async () => {
              try {
                const result = await new (window as EyeDropperWindow).EyeDropper!().open();
                apply(hexToHsv(result.sRGBHex));
                onCommit();
              } catch { /* the person cancelled */ }
            }}
          >
            <Pipette size={16} aria-hidden="true" />
          </button>
        ) : null}
        <button type="button" className={styles.iconButton} aria-pressed={locked} aria-label={locked ? "Unlock this colour" : "Lock this colour (Shuffle keeps it)"} onClick={onToggleLock}>
          {locked ? <Lock size={16} aria-hidden="true" /> : <LockOpen size={16} aria-hidden="true" />}
        </button>
        <button type="button" className={styles.iconButton} aria-label="Remove this colour" disabled={!canRemove} onClick={onRemove}>
          <Trash2 size={16} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
