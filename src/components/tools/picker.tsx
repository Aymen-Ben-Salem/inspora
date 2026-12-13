"use client";

import { type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, X } from "lucide-react";
import { BottomSheet } from "@/components/bottom-sheet";
import styles from "./tools.module.css";

/** Phones, and a phone held sideways (a short touch screen): the same media as the stylesheet's phone layout. */
const PHONE = "(max-width: 767px), (orientation: landscape) and (max-height: 520px) and (pointer: coarse)";
const WIDE = "(min-width: 1200px)";

function useMedia(media: string, onServer: boolean) {
  return useSyncExternalStore(
    (notify) => {
      const query = window.matchMedia(media);
      query.addEventListener("change", notify);
      return () => query.removeEventListener("change", notify);
    },
    () => window.matchMedia(media).matches,
    () => onServer,
  );
}

/** True on phone-sized screens (held either way), where pickers become bottom sheets. Server render assumes desktop. */
export function usePhone() {
  return useMedia(PHONE, false);
}

/** True on screens wide enough for the presets to have their own sidebar. Server render assumes a wide desktop. */
export function useWide() {
  return useMedia(WIDE, true);
}

/**
 * A roomy choosing moment: a non-modal popover on desktop (placed by `className`), a bottom sheet on phones.
 * Escape closes it and focus returns to the control that opened it; a press outside or a Tab out of it closes it
 * too. A press on an element marked `data-press-closes-picker` (the picture) does only that: it doesn't also
 * move the picture's centre.
 */
export function Picker({
  open,
  onClose,
  title,
  description,
  className,
  returnFocus,
  bare,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  /** The line under the title (a phone's sheet, or a desktop popover that isn't `bare`). */
  description?: string;
  className?: string;
  returnFocus?: RefObject<HTMLElement | null>;
  /** No title block on desktop (the menu explains itself); the title still names the dialog. */
  bare?: boolean;
  children: ReactNode;
}) {
  const phone = usePhone();
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useEffect(() => {
    if (!open || phone) return;
    const node = ref.current;
    const target = node?.querySelector<HTMLElement>('[role="option"][tabindex="0"], [role="radio"][tabindex="0"], input, button:not([data-picker-close])');
    target?.focus({ preventScroll: true });
    // A long menu opens with the chosen row in its middle.
    if (node && target && node.scrollHeight > node.clientHeight) node.scrollTop = target.offsetTop - (node.clientHeight - target.offsetHeight) / 2;
    const opener = returnFocus?.current;
    function onKey(event: globalThis.KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
      opener?.focus();
    }
    function onPointer(event: PointerEvent) {
      const target = event.target as Node;
      if (node?.contains(target) || opener?.contains(target)) return;
      onClose();
      // heard first (capture), so the press doesn't reach the picture
      if (target instanceof Element && target.closest("[data-press-closes-picker]")) event.stopPropagation();
    }
    function onFocusOut(event: FocusEvent) {
      const next = event.relatedTarget as Node | null;
      if (next && !node?.contains(next) && !opener?.contains(next)) onClose();
    }
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer, true);
    node?.addEventListener("focusout", onFocusOut);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer, true);
      node?.removeEventListener("focusout", onFocusOut);
    };
  }, [open, phone, onClose, returnFocus]);

  if (!open) return null;
  if (phone) {
    // Drawn at the page's top level: inside the editor, the toolbar's layer and the panel's fade mask would keep
    // the sheet under the panel's top controls and the site's header.
    return createPortal(
      <div className={styles.sheetHost}>
        <BottomSheet open onClose={onClose} title={title} description={description}>
          <div className={styles.sheetBody}>{children}</div>
        </BottomSheet>
      </div>,
      document.body,
    );
  }
  if (bare) {
    return (
      <div ref={ref} role="dialog" aria-label={title} className={`${styles.popover} ${className ?? ""}`}>
        {children}
      </div>
    );
  }
  return (
    <div ref={ref} role="dialog" aria-labelledby={titleId} className={`${styles.popover} ${className ?? ""}`}>
      <div className={styles.popoverHead}>
        <div>
          <h2 id={titleId}>{title}</h2>
          {description ? <p>{description}</p> : null}
        </div>
        <button type="button" data-picker-close aria-label="Close" className={styles.iconButton} onClick={() => { onClose(); returnFocus?.current?.focus(); }}>
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      <div className={styles.popoverBody}>{children}</div>
    </div>
  );
}

/** Settings that belong together, under a small heading, on one soft grey card (as in iOS settings). */
export function Group({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className={styles.group}>
      <div className={styles.sectionHead}>
        <h3>{title}</h3>
        {action}
      </div>
      <div className={styles.groupBody}>{children}</div>
    </section>
  );
}

/**
 * Two to four views of one place, as tabs in a soft track; the chosen one is a white thumb that slides to it.
 * Each tab controls the element with the id `${id}-${value}-panel`, which the caller renders.
 */
export function Switcher<T extends string>({
  id,
  label,
  options,
  value,
  onChange,
}: {
  id: string;
  label: string;
  options: { value: T; label: string; count?: number }[];
  value: T;
  onChange: (value: T) => void;
}) {
  const at = Math.max(0, options.findIndex((o) => o.value === value));
  return (
    <div
      role="tablist"
      aria-label={label}
      className={styles.switcher}
      style={{ "--count": options.length, "--at": at } as CSSProperties}
      onKeyDown={(event) => {
        const step = { ArrowRight: 1, ArrowLeft: -1, Home: -options.length, End: options.length }[event.key];
        if (!step) return;
        event.preventDefault();
        const next = options[Math.max(0, Math.min(options.length - 1, at + step))].value;
        onChange(next);
        document.getElementById(`${id}-${next}`)?.focus();
      }}
    >
      {options.map((o) => (
        <button
          key={o.value}
          id={`${id}-${o.value}`}
          type="button"
          role="tab"
          aria-selected={o.value === value}
          aria-controls={`${id}-${o.value}-panel`}
          tabIndex={o.value === value ? 0 : -1}
          onClick={() => onChange(o.value)}
        >
          {o.label}
          {/* Keyed by the number, so a new one pops in. */}
          {o.count ? <span key={o.count} className={styles.switcherCount}>{o.count}</span> : null}
        </button>
      ))}
    </div>
  );
}

/**
 * A radio group's keys: the arrows move to the previous or next radio and choose it, round the ends, and Home and
 * End go to the first and last. The group is one Tab stop: give its checked radio tabIndex 0 and the rest -1.
 */
export function chooseRadio(event: KeyboardEvent<HTMLElement>) {
  const radios = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')];
  const index = radios.indexOf(document.activeElement as HTMLElement);
  if (index < 0) return;
  const to = { ArrowRight: index + 1, ArrowDown: index + 1, ArrowLeft: index - 1, ArrowUp: index - 1, Home: 0, End: radios.length - 1 }[event.key];
  if (to === undefined) return;
  event.preventDefault();
  const next = radios[(to + radios.length) % radios.length];
  next.focus();
  if (next.getAttribute("aria-checked") !== "true") next.click();
}

/**
 * A menu's radios moved through without choosing: the arrows move the focus, up and down by one, left and right by
 * `across` (a column's rows, in a menu set out in columns); Home and End go to the first and last. Enter or a click
 * chooses. The menu is one Tab stop, which follows the focus.
 */
export function moveRadio(event: KeyboardEvent<HTMLElement>, across = 1) {
  const radios = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')];
  const index = radios.indexOf(document.activeElement as HTMLElement);
  if (index < 0) return;
  const step = { ArrowDown: 1, ArrowRight: across, ArrowUp: -1, ArrowLeft: -across, Home: -radios.length, End: radios.length }[event.key];
  if (!step) return;
  event.preventDefault();
  const next = radios[Math.max(0, Math.min(radios.length - 1, index + step))];
  radios.forEach((r) => (r.tabIndex = r === next ? 0 : -1));
  next.focus();
}

/**
 * Spread on a button whose `disabled` changes. Firefox brings back the disabled state a button had before a reload,
 * ahead of React, which then never corrects it (an Undo left enabled with nothing to undo); this attribute stops it.
 * React's types don't list it for buttons, so it comes as a spread.
 */
export const OWN_DISABLED_STATE = { autoComplete: "off" } as const;

/** Arrow keys move between options in a wrapping grid: left/right by one, up/down to the nearest option in the next row. */
function moveFocus(event: KeyboardEvent<HTMLElement>) {
  const options = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="option"]:not([hidden])')];
  const index = options.indexOf(document.activeElement as HTMLElement);
  if (index < 0) return;
  const current = options[index];
  let next: HTMLElement | undefined;
  if (event.key === "ArrowRight") next = options[index + 1];
  else if (event.key === "ArrowLeft") next = options[index - 1];
  else if (event.key === "Home") next = options[0];
  else if (event.key === "End") next = options.at(-1);
  else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    const down = event.key === "ArrowDown";
    const rows = options.filter((o) => (down ? o.offsetTop > current.offsetTop : o.offsetTop < current.offsetTop));
    const rowTop = down ? Math.min(...rows.map((o) => o.offsetTop)) : Math.max(...rows.map((o) => o.offsetTop));
    next = rows.filter((o) => o.offsetTop === rowTop).sort((a, b) => Math.abs(a.offsetLeft - current.offsetLeft) - Math.abs(b.offsetLeft - current.offsetLeft))[0];
  } else if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    current.click();
    return;
  } else return;
  event.preventDefault();
  if (!next) return;
  current.tabIndex = -1;
  next.tabIndex = 0;
  next.focus();
}

/**
 * A named grid of options. With `count`, the name becomes a button that folds the group away. With
 * `onPreviewEnd`, options can be tried by hovering (see `Option`), and leaving the grid ends the try.
 * `forceOpen` shows the options whatever the fold (search results), and `hidden` hides the whole group.
 * `labelHidden` keeps the name for screen readers only (a menu of one setting, whose button already names it).
 */
export function OptionGroup({
  label,
  multiple,
  columns = "tiles",
  count,
  forceOpen,
  hidden,
  labelHidden,
  onPreviewEnd,
  children,
}: {
  label: string;
  multiple?: boolean;
  columns?: "tiles" | "small" | "palettes" | "names" | "list" | "menu";
  count?: number;
  forceOpen?: boolean;
  hidden?: boolean;
  labelHidden?: boolean;
  onPreviewEnd?: () => void;
  children: ReactNode;
}) {
  const id = useId();
  const [folded, setFolded] = useState(false);
  const foldable = count !== undefined;
  const open = forceOpen || !folded;
  return (
    <section className={styles.optionGroup} data-foldable={foldable || undefined} hidden={hidden}>
      {foldable ? (
        <h3>
          <button type="button" id={id} aria-expanded={open} aria-controls={`${id}-options`} {...OWN_DISABLED_STATE} disabled={forceOpen} onClick={() => setFolded(!folded)}>
            <ChevronDown size={14} aria-hidden="true" />
            <span>{label}</span>
            <span className={styles.count}>{count}</span>
          </button>
        </h3>
      ) : (
        <h3 id={id} className={labelHidden ? styles.srOnly : undefined}>{label}</h3>
      )}
      {open ? (
        <div id={`${id}-options`} role="listbox" aria-labelledby={id} aria-multiselectable={multiple || undefined} aria-orientation="horizontal" className={styles.optionGrid} data-columns={columns} onKeyDown={moveFocus} onPointerLeave={onPreviewEnd}>
          {children}
        </div>
      ) : null}
    </section>
  );
}

/**
 * One choice in an `OptionGroup`. `onPreview` runs when a mouse comes over it (never on touch), to try it before
 * choosing. A `hidden` option (filtered out by a search) stays mounted, so its preview isn't drawn again.
 */
export function Option({ selected, focusable, hidden, onSelect, onPreview, children, label }: { selected: boolean; focusable: boolean; hidden?: boolean; onSelect: () => void; onPreview?: () => void; children: ReactNode; label?: string }) {
  return (
    <div
      role="option"
      aria-selected={selected}
      aria-label={label}
      hidden={hidden}
      tabIndex={focusable ? 0 : -1}
      className={styles.option}
      onClick={onSelect}
      onPointerEnter={onPreview ? (event) => event.pointerType === "mouse" && onPreview() : undefined}
    >
      {children}
    </div>
  );
}
