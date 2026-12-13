"use client";

import { type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode, useId, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { choiceControl, valueLabel } from "@/features/tools/effects/settings-form";
import { MenuSelect } from "../menu-select";
import { chooseRadio } from "../picker";
import { useTouchSlider } from "../touch-slider";
import styles from "../tools.module.css";
import fx from "./effects.module.css";

/** A setting's tip: a few words under its control, read with it by screen readers. */
const Tip = ({ id, tip }: { id: string; tip: string }) => <small id={id} className={fx.tip}>{tip}</small>;

/** Two taps on a slider within this long put it back (`reset`), as in his build. */
const DOUBLE_TAP_MS = 320;
/** A tap that moves further than this is a drag. */
const TAP_SLOP_PX = 6;

/**
 * Two quick taps of a finger on a slider put its value back to `reset`, as one step; nothing without `reset`, and
 * nothing for a mouse or a pen. A drag in between, or a tap on another slider, starts the count again.
 */
function useDoubleTapReset({ value, reset, onLive, onCommit }: { value: number; reset?: number; onLive: (v: number) => void; onCommit: () => void }) {
  const taps = useRef<{ down: { id: number; x: number; y: number } | null; last: number }>({ down: null, last: -Infinity });
  return {
    down: (event: ReactPointerEvent<HTMLElement>) => {
      if (reset === undefined || event.pointerType !== "touch") return;
      taps.current.down = { id: event.pointerId, x: event.clientX, y: event.clientY };
    },
    up: (event: ReactPointerEvent<HTMLElement>) => {
      const down = taps.current.down;
      taps.current.down = null;
      if (reset === undefined || event.pointerType !== "touch" || !down || down.id !== event.pointerId || Math.hypot(event.clientX - down.x, event.clientY - down.y) > TAP_SLOP_PX) {
        taps.current.last = -Infinity;
        return;
      }
      if (event.timeStamp - taps.current.last > DOUBLE_TAP_MS) {
        taps.current.last = event.timeStamp;
        return;
      }
      taps.current.last = -Infinity;
      if (value === reset) return;
      // one step: a live change landed at once
      onLive(reset);
      onCommit();
    },
    cancel: () => {
      taps.current.down = null;
      taps.current.last = -Infinity;
    },
  };
}

/**
 * A labelled range with its value beside it, filling in ink up to a white thumb. With `reset`, two quick taps of a
 * finger put it back to that value.
 */
export function Slider({ label, name, tip, value, min, max, step, unit, reset, onLive, onCommit }: { label: string; name?: string; tip?: string; value: number; min: number; max: number; step: number; unit?: string; reset?: number; onLive: (v: number) => void; onCommit: () => void }) {
  const tipId = useId();
  const fill = { ["--fill" as string]: `${(((value - min) / (max - min || 1)) * 100).toFixed(1)}%` } as CSSProperties;
  const touch = useTouchSlider({ value, min, max, step, onLive, onCommit });
  const taps = useDoubleTapReset({ value, reset, onLive, onCommit });
  const slider = (
    <label
      className={`${styles.slider} ${fx.slider}`}
      {...touch}
      onPointerDown={(event) => {
        touch.onPointerDown(event);
        taps.down(event);
      }}
      onPointerUp={(event) => {
        touch.onPointerUp(event);
        taps.up(event);
      }}
      onPointerCancel={(event) => {
        touch.onPointerCancel(event);
        taps.cancel();
      }}
    >
      <span className={styles.sliderLabel} title={label}>{label}</span>
      <input type="range" aria-label={name ?? label} aria-describedby={tip ? tipId : undefined} min={min} max={max} step={step} value={value} style={fill} onChange={(e) => onLive(Number(e.target.value))} onPointerUp={onCommit} onPointerCancel={onCommit} onKeyUp={onCommit} onBlur={onCommit} />
      <output aria-hidden="true">{valueLabel({ step }, value, unit)}</output>
    </label>
  );
  if (!tip) return slider;
  return (
    <div className={fx.withTip}>
      {slider}
      <Tip id={tipId} tip={tip} />
    </div>
  );
}

/** A few words or a code typed in, with its tip read with it. */
export function WordField({ label, name, tip, value, maxLength, onLive, onCommit }: { label: string; name?: string; tip?: string; value: string; maxLength?: number; onLive: (value: string) => void; onCommit: () => void }) {
  const tipId = useId();
  return (
    <label className={fx.wordField}>
      <span className={styles.fieldLabel}>{label}</span>
      <input className={styles.hexField} value={value} maxLength={maxLength} spellCheck={false} aria-label={name ?? label} aria-describedby={tip ? tipId : undefined} onChange={(e) => onLive(e.target.value)} onBlur={onCommit} />
      {tip ? <Tip id={tipId} tip={tip} /> : null}
    </label>
  );
}

/**
 * Up to three choices as a switch of buttons, more as a menu (or as `menu` says). A menu's rows can be tried on the
 * stage while the mouse is on them (`onPreview`), the try ending when the mouse leaves them or the menu closes.
 */
export function Choice({
  label,
  name,
  tip,
  value,
  options,
  menu,
  onChange,
  onPreview,
  onPreviewEnd,
}: {
  label: string;
  name?: string;
  tip?: string;
  value: string;
  options: readonly { value: string; label: string }[];
  menu?: boolean;
  onChange: (value: string) => void;
  onPreview?: (value: string) => void;
  onPreviewEnd?: () => void;
}) {
  const tipId = useId();
  if (!(menu ?? choiceControl(options.length) === "menu")) {
    const at = Math.max(0, options.findIndex((o) => o.value === value));
    return (
      <div className={`${styles.field} ${fx.choice}`}>
        <span className={styles.fieldLabel} aria-hidden="true">{label}</span>
        <div className={styles.segmented} role="radiogroup" aria-label={name ?? label} aria-describedby={tip ? tipId : undefined} data-count={options.length} onKeyDown={chooseRadio}>
          {options.map((option, i) => (
            <button key={option.value} type="button" role="radio" aria-checked={option.value === value} tabIndex={i === at ? 0 : -1} onClick={() => onChange(option.value)}>{option.label}</button>
          ))}
        </div>
        {tip ? <Tip id={tipId} tip={tip} /> : null}
      </div>
    );
  }
  return (
    <div className={fx.menuRow}>
      <span className={styles.fieldLabel} aria-hidden="true">{label}</span>
      <MenuSelect label={name ?? label} value={value} options={options} describedBy={tip ? tipId : undefined} onChange={onChange} onPreview={onPreview} onPreviewEnd={onPreviewEnd} />
      {tip ? <Tip id={tipId} tip={tip} /> : null}
    </div>
  );
}

/** An on/off setting as a switch, with its words beside it. */
export function Toggle({ label, note, checked, onChange }: { label: string; note?: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className={styles.switchRow}>
      <span>{label}{note ? <small>{note}</small> : null}</span>
      <span className={styles.switch}>
        <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        <i aria-hidden="true" />
      </span>
    </label>
  );
}

/** The folds opened in this visit, by their label: once opened, Advanced stays open for every effect and layer, as in his build. */
const openFolds = new Set<string>();

/** Settings past the first few, folded under "Advanced" until asked for; opened, it stays open for this visit. */
export function Fold({ label, count, children }: { label: string; count: number; children: ReactNode }) {
  const [open, setOpen] = useState(() => openFolds.has(label));
  const id = useId();
  const toggle = () => {
    if (open) openFolds.delete(label);
    else openFolds.add(label);
    setOpen(!open);
  };
  return (
    <div className={fx.fold}>
      <button type="button" className={fx.foldButton} aria-expanded={open} aria-controls={id} onClick={toggle}>
        <ChevronDown size={14} aria-hidden="true" />
        {label}
        <span className={styles.count}>{count}</span>
      </button>
      {open ? <div id={id} className={fx.foldBody}>{children}</div> : null}
    </div>
  );
}

/** A small swatch that opens a colour, with its role's name under it. */
export function RoleSwatch({ label, colour, open, onClick }: { label: string; colour: string; open: boolean; onClick: () => void }) {
  return (
    <button type="button" className={fx.role} aria-expanded={open} aria-label={`${label}, ${colour || "none"}`} onClick={onClick} data-swatch>
      <i className={styles.swatch} style={{ background: colour || undefined }} data-none={!colour || undefined} />
      <span>{label}</span>
    </button>
  );
}
