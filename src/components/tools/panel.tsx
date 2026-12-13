"use client";

import { type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject, useCallback, useRef, useState } from "react";
import { type LucideIcon, PanelLeftClose, PanelRightClose, Search, X } from "lucide-react";
import type { ExportKind } from "@/features/tools/export/kinds";
import styles from "./tools.module.css";

// Every tool's editor around its stage: the sidebar on the left (presets, or a tool's own list), and on the right
// the rail of tabs and the panel the chosen tab shows. On phones the rail is the bar at the foot.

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

/**
 * A search field. Escape clears it; in a dialog (a sheet, a menu) that Escape goes no further, so the dialog stays
 * open, and elsewhere it goes on as any Escape does (a tooltip showing hides).
 */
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
          if (event.currentTarget.closest('dialog, [role="dialog"]')) event.stopPropagation();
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

/**
 * The sidebar on wide screens (element `id`, its contents called `name` in its buttons' words): open, or folded away
 * to give the picture more room. Hiding it gives the focus to the toolbar's button that brings it back
 * (ShowSidebarButton); showing it, to `focusOnShow` (its search, say). `onHide` hears it hidden.
 */
export function useSidebarState({ id, name, onHide, focusOnShow }: { id: string; name: string; onHide?: () => void; focusOnShow: () => HTMLElement | null }) {
  const [open, setOpen] = useState(true);
  const trigger = useRef<HTMLButtonElement>(null);
  const hide = () => {
    onHide?.();
    setOpen(false);
    requestAnimationFrame(() => trigger.current?.focus());
  };
  const show = () => {
    setOpen(true);
    requestAnimationFrame(() => focusOnShow()?.focus());
  };
  return { id, name, open, trigger, hide, show };
}

export type SidebarState = ReturnType<typeof useSidebarState>;

/** The sidebar, headed `title`: what stays at its top, then what scrolls under it. */
export function Sidebar({ sidebar, title, top, children }: { sidebar: SidebarState; title: string; top?: ReactNode; children: ReactNode }) {
  const { id, name, open, hide } = sidebar;
  return (
    <aside id={id} className={styles.library} aria-labelledby={`${id}-title`} hidden={!open}>
      <div className={styles.panelHead}>
        <h2 id={`${id}-title`} className={styles.panelTitle}>{title}</h2>
        <button type="button" className={styles.iconButton} aria-label={`Hide ${name}`} data-tip={`Hide ${name}`} onClick={hide}>
          <PanelLeftClose size={16} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>
      {top}
      <div ref={scrollFade} className={styles.sections}>
        <div className={styles.sectionBody}>{children}</div>
      </div>
    </aside>
  );
}

/** A tab of the rail. "export" is Export, the rail's last, with a chip of its own. */
export type Tab<S extends string> = { id: S; label: string; icon: LucideIcon };

/**
 * The rail's tabs and the panel they show. The tab chosen shows, else `opening` (the one last open in this browser,
 * say), else the rail's first. While Export is open, the rail's chip stays on the part of the design last edited
 * (`firstEdited` before any is). On a computer the chosen tab, clicked again, hides the panel; a newly chosen tab
 * starts at its top. `onOpen` hears every tab opened; `onChoose` every click on one, or arrow key to one, first.
 */
export function useSections<S extends string>({ tabs, opening, firstEdited = null, phone, scrollRef, onOpen, onChoose }: {
  tabs: readonly Tab<S>[];
  opening: string | null;
  firstEdited?: S | null;
  phone: boolean;
  scrollRef: RefObject<HTMLElement | null>;
  onOpen?: (id: S) => void;
  onChoose?: () => void;
}) {
  const [chosen, setChosen] = useState<S | null>(null);
  const section: S = [chosen, opening].find((id): id is S => tabs.some((s) => s.id === id)) ?? tabs[0].id;
  const [lastEdited, setLastEdited] = useState<S | null>(firstEdited);
  const designTabs = tabs.filter((s) => s.id !== "export");
  const chipTab = section !== "export" ? section : lastEdited && designTabs.some((s) => s.id === lastEdited) ? lastEdited : designTabs[0].id;
  const [panelOpen, setPanelOpen] = useState(true);
  const panelShown = phone || panelOpen;
  const hidePanel = useCallback(() => setPanelOpen(false), []);
  // Kept while the same tab shows, for the tool's own callbacks that open one.
  const openSection = useCallback((id: S) => {
    // a newly chosen tab starts at its top, not where the last one was scrolled to
    if (id !== section) scrollRef.current?.scrollTo({ top: 0 });
    setChosen(id);
    onOpen?.(id);
    if (id !== "export") setLastEdited(id);
    setPanelOpen(true);
  }, [section, scrollRef, onOpen]);
  const chooseSection = (id: S) => {
    onChoose?.();
    if (!phone && id === section && panelOpen) return hidePanel();
    openSection(id);
  };
  // Arrow keys move along the rail and show that part, as tabs do; Home and End jump to the ends.
  const moveTab = (event: ReactKeyboardEvent<HTMLElement>) => {
    const index = tabs.findIndex((s) => s.id === section);
    const offset = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1, Home: -tabs.length, End: tabs.length }[event.key];
    if (!offset) return;
    event.preventDefault();
    const next = tabs[Math.max(0, Math.min(tabs.length - 1, index + offset))].id;
    // a tab chosen by key ends a hover's try as a click does (its tile may go with the old part)
    onChoose?.();
    openSection(next);
    event.currentTarget.querySelector<HTMLElement>(`#tab-${next}`)?.focus();
  };
  return { tabs, section, designTabs, chipTab, panelOpen, panelShown, hidePanel, openSection, chooseSection, moveTab };
}

export type Sections<S extends string> = ReturnType<typeof useSections<S>>;

/**
 * The rail: its tabs (`label` names them for assistive tech), each with a count when `count` gives one (keyed by
 * the number, so a new one pops in), and under them whatever a tool keeps at the rail's foot.
 */
export function Rail<S extends string>({ sections, label, phone, count, className, children }: { sections: Sections<S>; label: string; phone: boolean; count?: (id: S) => number; className?: string; children?: ReactNode }) {
  const { tabs, section, designTabs, chipTab, panelShown, chooseSection, moveTab } = sections;
  return (
    <div
      className={className ? `${styles.rail} ${className}` : styles.rail}
      data-on-export={section === "export" || undefined}
      style={{ ["--tab" as string]: designTabs.findIndex((s) => s.id === chipTab) } as CSSProperties}
    >
      <div className={styles.railTabs} role="tablist" aria-label={label} aria-orientation={phone ? "horizontal" : "vertical"} onKeyDown={moveTab}>
        {tabs.map(({ id, label: name, icon: Icon }) => {
          const n = count?.(id) ?? 0;
          return (
            <button
              key={id}
              id={`tab-${id}`}
              type="button"
              role="tab"
              data-export={id === "export" || undefined}
              aria-selected={section === id}
              aria-expanded={phone ? undefined : section === id && panelShown}
              aria-controls="edit-panel"
              tabIndex={section === id ? 0 : -1}
              aria-label={n ? `${name}: ${n}` : undefined}
              onClick={() => chooseSection(id)}
            >
              <span className={styles.railIcon}>
                <Icon size={18} strokeWidth={1.75} aria-hidden="true" />
                {n ? <span key={n} className={styles.railCount} aria-hidden="true">{n}</span> : null}
              </span>
              <span>{name}</span>
            </button>
          );
        })}
      </div>
      {children}
    </div>
  );
}

/**
 * The panel the chosen tab shows: its title and (on a computer) Hide panel; `top` stays over what scrolls on a
 * computer and scrolls with it on a phone. Export's body is the tab panel of the export kind chosen
 * (`exportKind`); `foot` is pinned under the scroll. `scrollRef` is the part that scrolls.
 */
export function Panel<S extends string>({ sections, phone, top, scrollRef, sectionsClassName, exportKind, foot, children }: {
  sections: Sections<S>;
  phone: boolean;
  top?: ReactNode;
  scrollRef: RefObject<HTMLDivElement | null>;
  sectionsClassName?: string;
  exportKind: ExportKind;
  foot?: ReactNode;
  children: ReactNode;
}) {
  const { tabs, section, panelShown, hidePanel } = sections;
  const scrolling = useCallback((node: HTMLDivElement | null) => {
    scrollRef.current = node;
    const stop = scrollFade(node);
    return () => {
      scrollRef.current = null;
      stop?.();
    };
  }, [scrollRef]);
  return (
    <section id="edit-panel" className={styles.panel} role="tabpanel" aria-labelledby={`tab-${section}`} hidden={!panelShown}>
      <div className={styles.panelHead}>
        <h2 className={styles.panelTitle}>{tabs.find((s) => s.id === section)?.label}</h2>
        {!phone ? (
          <button type="button" className={styles.iconButton} aria-label="Hide panel" data-tip="Hide panel" data-tip-side="bottom-end" onClick={() => { hidePanel(); document.getElementById(`tab-${section}`)?.focus(); }}>
            <PanelRightClose size={16} strokeWidth={1.75} aria-hidden="true" />
          </button>
        ) : null}
      </div>
      {phone ? null : top}
      <div ref={scrolling} className={sectionsClassName ? `${styles.sections} ${sectionsClassName}` : styles.sections}>
        {phone ? top : null}
        {section === "export" ? (
          <div key={`export-${exportKind}`} id={`export-kind-${exportKind}-panel`} role="tabpanel" aria-labelledby={`export-kind-${exportKind}`} className={styles.sectionBody}>
            {children}
          </div>
        ) : (
          <div key={section} className={styles.sectionBody}>{children}</div>
        )}
      </div>
      {foot}
    </section>
  );
}
