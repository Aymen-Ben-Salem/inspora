"use client";

import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Star, X } from "lucide-react";
import type { Layer } from "@/features/tools/effects/design";
import { newLayer } from "@/features/tools/effects/design";
import { EFFECT_CATEGORIES, EFFECTS, type EffectCategory, type EffectEntry, effectById } from "@/features/tools/effects/table";
import styles from "../tools.module.css";
import { Choice, SearchField, scrollFade } from "./controls";
import { Tile } from "./pictures";
import type { Picture } from "./render";
import fx from "./effects.module.css";

export type BrowserView = "all" | "favourites" | "recent" | EffectCategory;

const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const CATEGORY_LABEL = Object.fromEntries(EFFECT_CATEGORIES.map((c) => [c.id, c.label])) as Record<EffectCategory, string>;
/** Every word typed must match an effect's name, its category or its description. */
export function findEffects(query: string): EffectEntry[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [...EFFECTS];
  return EFFECTS.filter((effect) => {
    const text = fold(`${effect.name} ${CATEGORY_LABEL[effect.category]} ${effect.description}`);
    return words.every((word) => text.includes(word));
  });
}

type GridProps = {
  effects: readonly EffectEntry[];
  picture: Picture | null;
  current: string | null;
  favourites: ReadonlySet<string>;
  onFavourite: (id: string) => void;
  onTry: (id: string) => void;
  onTryEnd: () => void;
  onPick: (id: string) => void;
  small?: boolean;
  label: string;
};

// Each effect's tile shows it at its defaults: one layer per effect, made once, so a tile draws once.
const TILE_LAYERS = new Map<string, Layer[]>();
export function tileLayers(effect: string): Layer[] {
  let layers = TILE_LAYERS.get(effect);
  if (!layers) {
    layers = [{ ...newLayer(effect), id: `tile-${effect}` }];
    TILE_LAYERS.set(effect, layers);
  }
  return layers;
}

/** The effects as tiles of your picture: arrow keys move, Enter picks, F marks a favourite. */
export function EffectGrid({ effects, picture, current, favourites, onFavourite, onTry, onTryEnd, onPick, small, label }: GridProps) {
  const [focus, setFocus] = useState(0);
  const at = Math.min(focus, Math.max(0, effects.length - 1));
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="option"]')];
    const index = items.indexOf(document.activeElement as HTMLElement);
    if (index < 0) return;
    const columns = Math.max(1, Math.round(event.currentTarget.clientWidth / Math.max(1, items[0].offsetWidth)));
    const next = { ArrowRight: index + 1, ArrowLeft: index - 1, ArrowDown: index + columns, ArrowUp: index - columns, Home: 0, End: items.length - 1 }[event.key];
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onPick(effects[index].id);
    } else if (event.key.toLowerCase() === "f" && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      onFavourite(effects[index].id);
    } else if (next !== undefined && next >= 0 && next < items.length) {
      event.preventDefault();
      setFocus(next);
      items[next].focus();
    }
  };
  if (!effects.length) return null;
  return (
    <div role="listbox" aria-label={label} className={fx.effectGrid} data-small={small || undefined} onKeyDown={onKeyDown} onPointerLeave={onTryEnd}>
      {effects.map((effect, i) => {
        const favourite = favourites.has(effect.id);
        return (
          <div
            key={effect.id}
            role="option"
            aria-selected={current === effect.id}
            aria-label={`${effect.name}, ${CATEGORY_LABEL[effect.category]}${favourite ? ", favourite" : ""}: ${effect.description}`}
            tabIndex={i === at ? 0 : -1}
            className={fx.effectTile}
            onClick={() => onPick(effect.id)}
            onFocus={() => setFocus(i)}
            onPointerEnter={(event) => event.pointerType === "mouse" && onTry(effect.id)}
          >
            <span className={fx.effectThumb}>
              <Tile picture={picture} layers={tileLayers(effect.id)} className={styles.tileThumb} width={small ? 80 : 160} height={small ? 56 : 112} />
              <span
                className={fx.star}
                data-on={favourite || undefined}
                aria-hidden="true"
                title={favourite ? "Remove from favourites (F)" : "Add to favourites (F)"}
                onClick={(event) => {
                  event.stopPropagation();
                  onFavourite(effect.id);
                }}
              >
                <Star size={13} strokeWidth={2} fill={favourite ? "currentColor" : "none"} />
              </span>
            </span>
            <span className={styles.tileName}>{effect.name}</span>
            {small ? null : <span className={styles.tileMeta}>{CATEGORY_LABEL[effect.category]}</span>}
          </div>
        );
      })}
    </div>
  );
}

type BrowserProps = {
  /** Add a layer, or change the effect of one. */
  mode: { kind: "add"; at: number } | { kind: "change"; layer: Layer };
  picture: Picture | null;
  favourites: ReadonlySet<string>;
  recent: readonly string[];
  onFavourite: (id: string) => void;
  onTry: (id: string) => void;
  onTryEnd: () => void;
  onPick: (id: string) => void;
  onClose: () => void;
  phone: boolean;
  /** The preview pane: your design with the effect being tried (the stage is under the browser). */
  preview: (effect: string | null) => { layers: readonly Layer[] };
  previewPicture: Picture | null;
};

function useBrowserState(recent: readonly string[], favourites: ReadonlySet<string>) {
  const [view, setView] = useState<BrowserView>("all");
  const [query, setQuery] = useState("");
  const found = useMemo(() => findEffects(query), [query]);
  const shown = useMemo(() => {
    if (query) return found;
    if (view === "all") return found;
    if (view === "favourites") return EFFECTS.filter((e) => favourites.has(e.id));
    if (view === "recent") return recent.map((id) => effectById(id)).filter((e): e is EffectEntry => Boolean(e));
    return EFFECTS.filter((e) => e.category === view);
  }, [query, found, view, favourites, recent]);
  const views: { id: BrowserView; label: string; count: number }[] = [
    { id: "all", label: "All", count: EFFECTS.length },
    { id: "favourites", label: "Favourites", count: favourites.size },
    { id: "recent", label: "Recent", count: recent.length },
    ...EFFECT_CATEGORIES.map((c) => ({ id: c.id as BrowserView, label: c.label, count: EFFECTS.filter((e) => e.category === c.id).length })),
  ];
  return { view, setView, query, setQuery, shown, views };
}

/**
 * Add effect, over the stage: the 7 categories with their counts, All, Favourites and Recent, a search, and every
 * effect as a tile of your picture. The stage is covered while choosing, so the browser carries its own preview:
 * hovering a tile shows your design with that effect at a size you can judge.
 */
export function EffectBrowser({ mode, picture, favourites, recent, onFavourite, onTry, onTryEnd, onPick, onClose, phone, preview, previewPicture }: BrowserProps) {
  const { view, setView, query, setQuery, shown, views } = useBrowserState(recent, favourites);
  const [hovered, setHovered] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const current = mode.kind === "change" ? mode.layer.effect : null;
  useEffect(() => {
    if (!phone) search.current?.focus({ preventScroll: true });
  }, [phone]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  const tried = hovered ? effectById(hovered) : current ? effectById(current) : null;
  const title = mode.kind === "add" ? "Add effect" : "Change effect";
  const heading = query ? `${shown.length} ${shown.length === 1 ? "effect" : "effects"} for “${query}”` : views.find((v) => v.id === view)?.label;

  return (
    <div ref={root} className={fx.browser} role="dialog" aria-modal="false" aria-label={title}>
      <header className={fx.browserHead}>
        <div className={fx.browserTitle}>
          <h2>{title}</h2>
          <p>{mode.kind === "add" ? `Layer ${mode.at} of 4 · ${phone ? "tap one to add it" : "hover to try, click to add"}` : `Now ${effectById(current ?? "")?.name ?? ""} · ${phone ? "tap one to use it" : "hover to try, click to use"}`}</p>
        </div>
        <SearchField value={query} onChange={setQuery} inputRef={search} placeholder="Search 80 effects" label="Search effects" />
        <button type="button" className={styles.iconButton} aria-label="Close" data-tip="Close · Esc" data-tip-side="bottom-end" onClick={onClose}>
          <X size={16} aria-hidden="true" />
        </button>
      </header>
      <div className={fx.browserBody}>
        {/* The categories as a menu where the browser is narrow, else as a list down its side (the stylesheet picks). */}
        <div className={fx.browserViews}>
          <Choice label="Show" value={view} options={views.map((v) => ({ value: v.id, label: `${v.label} · ${v.count}` }))} onChange={(v) => { setView(v as BrowserView); setQuery(""); }} />
        </div>
        <nav className={fx.browserNav} aria-label="Effect categories">
          {views.map((v, i) => (
            <button key={v.id} type="button" aria-current={!query && view === v.id ? "true" : undefined} data-rule={i === 3 || undefined} onClick={() => { setView(v.id); setQuery(""); }}>
              <span>{v.label}</span>
              <span className={styles.count}>{v.count}</span>
            </button>
          ))}
        </nav>
        <div ref={scrollFade} className={`${styles.sections} ${fx.browserMain}`}>
          <h3 className={fx.browserHeading}>{heading}</h3>
          {shown.length ? (
            <EffectGrid
              effects={shown}
              picture={picture}
              current={current}
              favourites={favourites}
              onFavourite={onFavourite}
              onTry={(id) => { setHovered(id); onTry(id); }}
              onTryEnd={() => { setHovered(null); onTryEnd(); }}
              onPick={onPick}
              label={heading ?? "Effects"}
            />
          ) : (
            <div className={styles.empty}>
              <p>{view === "favourites" && !query ? "No favourites yet. Press the star on an effect, or F with it focused, to keep it here." : view === "recent" && !query ? "Effects you add show here." : "No effect matches. Try fewer words."}</p>
              {query ? <button type="button" className={styles.textButton} onClick={() => setQuery("")}>Clear search</button> : null}
            </div>
          )}
        </div>
        {phone ? null : (
          <aside className={fx.browserPreview} aria-label="Preview">
            <div className={fx.previewFrame}>
              <Tile picture={previewPicture} layers={preview(hovered).layers} className={fx.previewCanvas} width={360} height={260} />
            </div>
            {tried ? (
              <div className={fx.previewText}>
                <b>{hovered ? `Trying ${tried.name}` : tried.name}</b>
                <span>{tried.description}</span>
                <small>
                  {CATEGORY_LABEL[tried.category]} · {tried.settings.length} {tried.settings.length === 1 ? "setting" : "settings"}
                  {tried.files.length ? ` · also ${tried.files.map((f) => f.toUpperCase()).join(" and ")}` : ""}
                </small>
              </div>
            ) : (
              <p className={styles.note}>Hover an effect to see it on your picture here. Click to {mode.kind === "add" ? "add it as a new layer" : "use it on this layer"}.</p>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}

/** The alternative kept in the panel (?browser=panel): search, a category menu and small tiles; hovering tries on the stage. */
export function PanelBrowser({ mode, picture, favourites, recent, onFavourite, onTry, onTryEnd, onPick, onClose }: Omit<BrowserProps, "phone" | "preview" | "previewPicture">) {
  const { view, setView, query, setQuery, shown, views } = useBrowserState(recent, favourites);
  const current = mode.kind === "change" ? mode.layer.effect : null;
  return (
    <div className={fx.panelBrowser}>
      <div className={fx.panelBrowserHead}>
        <button type="button" className={styles.textButton} aria-label="Back to layers" onClick={onClose}><ArrowLeft size={14} aria-hidden="true" />Back</button>
        <b>{mode.kind === "add" ? `Add effect · layer ${mode.at} of 4` : "Change effect"}</b>
      </div>
      <SearchField value={query} onChange={setQuery} placeholder="Search 80 effects" label="Search effects" />
      <Choice label="Show" value={view} options={views.map((v) => ({ value: v.id, label: `${v.label} · ${v.count}` }))} onChange={(v) => { setView(v as BrowserView); setQuery(""); }} />
      {shown.length ? (
        <EffectGrid effects={shown} picture={picture} current={current} favourites={favourites} onFavourite={onFavourite} onTry={onTry} onTryEnd={onTryEnd} onPick={onPick} small label="Effects" />
      ) : (
        <p className={styles.note}>{view === "favourites" ? "No favourites yet: press the star on an effect." : view === "recent" ? "Effects you add show here." : "No effect matches."}</p>
      )}
    </div>
  );
}
