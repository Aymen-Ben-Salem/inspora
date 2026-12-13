"use client";

import { type KeyboardEvent, useCallback, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { MenuHighlight } from "./menu-highlight";
import { Option, OptionGroup, Picker, usePhone } from "./picker";
import styles from "./tools.module.css";

// A setting with more choices than a switch holds, in Inspora's dropdown look (the site navbar's "…" menu) instead of
// the browser's own menu: a button showing the choice now, opening a flat light menu whose grey row slides to the one
// pointed at, with a check on the chosen one. On a phone the menu is a bottom sheet. The arrows move through the
// rows, a letter jumps to the next row starting with it, Enter or a click chooses, and Escape closes it. With
// `onPreview`, a row the mouse is on is tried (never on touch, nor on a phone, whose sheet covers the stage), and
// `onPreviewEnd` ends the try when the mouse leaves the rows, a row is chosen or the menu closes.

export type MenuSelectOption<T extends string> = { value: T; label: string };

/** The menu's room below its button, against the panel it scrolls in (or the window), so it can open upwards instead. */
function opensUp(button: HTMLElement, menu: HTMLElement) {
  let box: HTMLElement | null = button.parentElement;
  while (box && !/(auto|scroll)/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
  const area = box?.getBoundingClientRect();
  const top = Math.max(0, area?.top ?? 0), bottom = Math.min(window.innerHeight, area?.bottom ?? window.innerHeight);
  const at = button.getBoundingClientRect(), need = menu.offsetHeight + 8;
  return bottom - at.bottom < need && at.top - top > bottom - at.bottom;
}

export function MenuSelect<T extends string>({
  label,
  value,
  options,
  onChange,
  describedBy,
  className,
  onPreview,
  onPreviewEnd,
}: {
  /** What the setting is, as a screen reader hears it with the choice ("Dither method: Bayer") and as a phone's sheet is titled. */
  label: string;
  value: T;
  options: readonly MenuSelectOption<T>[];
  onChange: (value: T) => void;
  /** The id of a tip read with the button. */
  describedBy?: string;
  /** More classes for the button. */
  className?: string;
  /** A row the mouse is on, to try before choosing it. */
  onPreview?: (value: T) => void;
  /** The try is over: the mouse left the rows, or the menu closed. */
  onPreviewEnd?: () => void;
}) {
  const phone = usePhone();
  const [open, setOpen] = useState(false);
  const [up, setUp] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLSpanElement>(null);
  const previewEnd = useRef(onPreviewEnd);
  useLayoutEffect(() => {
    previewEnd.current = onPreviewEnd;
  });
  const close = useCallback(() => {
    setOpen(false);
    previewEnd.current?.();
  }, []);
  const at = options.findIndex((o) => o.value === value);
  const current = options[at] ?? options[0];

  // Placed before it shows: under the button, or over it when the panel has no room below.
  useLayoutEffect(() => {
    if (!open || phone) return;
    const menu = box.current?.querySelector<HTMLElement>('[role="dialog"]');
    if (button.current && menu) setUp(opensUp(button.current, menu));
  }, [open, phone]);

  // A letter goes to the next row whose name starts with it, as a browser's menu does.
  const jump = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey || !/\S/.test(event.key)) return;
    const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="option"]')];
    const from = rows.indexOf(document.activeElement as HTMLElement);
    const key = event.key.toLocaleLowerCase();
    const next = [...rows.slice(from + 1), ...rows.slice(0, from + 1)].find((row) => (row.textContent ?? "").trim().toLocaleLowerCase().startsWith(key));
    if (!next) return;
    event.preventDefault();
    rows.forEach((row) => (row.tabIndex = row === next ? 0 : -1));
    next.focus();
  };

  return (
    <span ref={box} className={styles.menuSelect}>
      <button
        ref={button}
        type="button"
        className={`${styles.menuSelectButton} ${className ?? ""}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${label}: ${current?.label ?? ""}`}
        aria-describedby={describedBy}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <span>{current?.label}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      <Picker open={open} onClose={close} title={label} className={`${styles.popMenu} ${styles.popSelect} ${up ? styles.popSelectUp : ""}`} returnFocus={button} bare>
        <div className={styles.menuList} onKeyDown={jump}>
          {phone ? null : <MenuHighlight />}
          <OptionGroup label={label} columns="list" labelHidden onPreviewEnd={onPreview ? onPreviewEnd : undefined}>
            {options.map((option, i) => (
              <Option
                key={option.value}
                selected={option.value === value}
                focusable={at < 0 ? i === 0 : i === at}
                onPreview={onPreview && !phone ? () => onPreview(option.value) : undefined}
                onSelect={() => {
                  close();
                  button.current?.focus();
                  if (option.value !== value) onChange(option.value);
                }}
              >
                <span className={styles.listName}>{option.label}</span>
              </Option>
            ))}
          </OptionGroup>
        </div>
      </Picker>
    </span>
  );
}
