"use client";

import { type CSSProperties, type ReactNode, type RefObject, useId, useState } from "react";
import { ChevronDown, Search, X } from "lucide-react";
import { chooseRadio } from "../picker";
import { useTouchSlider } from "../touch-slider";
import styles from "../tools.module.css";
import fx from "./effects.module.css";

/** No visible scrollbar in a panel: a soft fade at the top or bottom says there is more to scroll to. */
export function scrollFade(node: HTMLElement | null) {
  if (!node) return;
  const update = () => {
    node.toggleAttribute("data-more-above", node.scrollTop > 2);
    node.toggleAttribute("data-more-below", node.scrollTop + node.clientHeight < node.scrollHeight - 2);
  };
  update();
  const resize = new ResizeObserver(update);
  resize.observe(node);
  for (const child of node.children) resize.observe(child);
  const mutations = new MutationObserver(() => {
    for (const child of node.children) resize.observe(child);
    update();
  });
  mutations.observe(node, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
  node.addEventListener("scroll", update, { passive: true });
  return () => {
    resize.disconnect();
    mutations.disconnect();
    node.removeEventListener("scroll", update);
  };
}

/** A search field; Escape clears it. */
export function SearchField({ value, onChange, inputRef, placeholder, label, shortcut }: { value: string; onChange: (value: string) => void; inputRef?: RefObject<HTMLInputElement | null>; placeholder: string; label: string; shortcut?: string }) {
  return (
    <div className={styles.search}>
      <Search size={15} strokeWidth={1.75} aria-hidden="true" />
      <input
        ref={inputRef}
        type="search"
        value={value}
        placeholder={placeholder}
        aria-label={label}
        aria-keyshortcuts={shortcut}
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="search"
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || !value) return;
          event.preventDefault();
          event.stopPropagation();
          onChange("");
        }}
      />
      {value ? (
        <button type="button" aria-label="Clear search" onClick={() => { onChange(""); inputRef?.current?.focus(); }}>
          <X size={14} strokeWidth={2} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

const decimals = (step: number) => (step >= 1 ? 0 : Math.min(3, Math.ceil(-Math.log10(step))));

/** A value as its slider shows it: whole steps as integers, fine ones with up to two decimals. */
export function formatValue(value: number, step: number, unit = "") {
  const places = Math.min(2, decimals(step));
  return `${value.toFixed(places)}${unit}`;
}

/** A labelled range with its value beside it, filling in ink up to a white thumb. */
export function Slider({ label, name, value, min, max, step, unit, onLive, onCommit }: { label: string; name?: string; value: number; min: number; max: number; step: number; unit?: string; onLive: (v: number) => void; onCommit: () => void }) {
  const fill = { ["--fill" as string]: `${(((value - min) / (max - min || 1)) * 100).toFixed(1)}%` } as CSSProperties;
  const touch = useTouchSlider({ value, min, max, step, onLive, onCommit });
  return (
    <label className={`${styles.slider} ${fx.slider}`} {...touch}>
      <span className={styles.sliderLabel} title={label}>{label}</span>
      <input type="range" aria-label={name ?? label} min={min} max={max} step={step} value={value} style={fill} onChange={(e) => onLive(Number(e.target.value))} onPointerUp={onCommit} onPointerCancel={onCommit} onKeyUp={onCommit} onBlur={onCommit} />
      <output aria-hidden="true">{formatValue(value, step, unit)}</output>
    </label>
  );
}

/** Two or three choices as a switch of buttons; more as a menu. */
export function Choice({ label, name, value, options, onChange }: { label: string; name?: string; value: string; options: readonly { value: string; label: string }[]; onChange: (value: string) => void }) {
  const id = useId();
  if (options.length <= 3) {
    const at = Math.max(0, options.findIndex((o) => o.value === value));
    return (
      <div className={`${styles.field} ${fx.choice}`}>
        <span className={styles.fieldLabel} aria-hidden="true">{label}</span>
        <div className={styles.segmented} role="radiogroup" aria-label={name ?? label} data-count={options.length} onKeyDown={chooseRadio}>
          {options.map((option, i) => (
            <button key={option.value} type="button" role="radio" aria-checked={option.value === value} tabIndex={i === at ? 0 : -1} onClick={() => onChange(option.value)}>{option.label}</button>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className={fx.menuRow}>
      <label htmlFor={id} className={styles.fieldLabel}>{label}</label>
      <span className={fx.select}>
        <select id={id} aria-label={name ?? label} value={value} onChange={(event) => onChange(event.target.value)}>
          {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
        <ChevronDown size={14} aria-hidden="true" />
      </span>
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

/** Settings past the first few, folded under "Advanced" until asked for. */
export function Fold({ label, count, children }: { label: string; count: number; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className={fx.fold}>
      <button type="button" className={fx.foldButton} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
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
    <button type="button" className={fx.role} aria-expanded={open} aria-label={`${label}, ${colour || "none"}`} onClick={onClick}>
      <i className={styles.swatch} style={{ background: colour || undefined }} data-none={!colour || undefined} />
      <span>{label}</span>
    </button>
  );
}
