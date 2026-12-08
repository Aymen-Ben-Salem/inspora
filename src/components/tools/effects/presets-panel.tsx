"use client";

import { type ReactNode, type RefObject, useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { Route } from "next";
import Link from "next/link";
import { Bookmark, ChevronLeft, ChevronRight, Maximize2, Pencil, X } from "lucide-react";
import type { Works } from "@/features/tools/backgrounds/presets/catalog-work";
import { workHref } from "@/features/tools/backgrounds/presets/catalog-work";
import { type Design, type Layer, applyPreset, presetLayer } from "@/features/tools/effects/design";
import { OPENING_IMAGE } from "@/features/tools/effects/library";
import { HOUSE_PRESETS, type PresetId, WORK_PRESETS, houseId, presetById } from "@/features/tools/effects/presets";
import { readDesign } from "@/features/tools/effects/stored";
import { effectById } from "@/features/tools/effects/table";
import { Option, OptionGroup, Switcher } from "../picker";
import styles from "../tools.module.css";
import { SearchField } from "./controls";
import type { EditorApi } from "./editor-api";
import { Tile } from "./pictures";
import fx from "./effects.module.css";

// The presets: Inspora's own nine and the looks after works on Inspora, each tile your picture in that preset; and
// your saved designs. Hovering a preset tries it on the stage, and its tile shows the work it is after.

export type PresetItem = {
  id: PresetId;
  title: string;
  /** The work's creator, for a preset after a work. */
  by?: { name: string; username: string; avatar: string | null };
  post?: string;
  poster?: string | null;
  find: string;
  layers: readonly Layer[];
};

const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const searchWords = (query: string) => fold(query).split(/\s+/).filter(Boolean);

// One layer per preset for its tiles, made once: a new layer id would draw the tile again.
const presetTiles = new Map<string, Layer[]>();
function tileOf(id: PresetId): Layer[] {
  let layers = presetTiles.get(id);
  if (!layers) {
    const preset = presetById(id);
    layers = preset ? [{ ...presetLayer(preset), id: `p-${id}` }] : [];
    presetTiles.set(id, layers);
  }
  return layers;
}

/** Inspora's presets: the nine house ones, then those after works that are public now (the catalog says). */
export function presetItems(works: Works): { house: PresetItem[]; after: PresetItem[] } {
  const house = HOUSE_PRESETS.map((effect) => {
    const name = effectById(effect)?.name ?? effect;
    return { id: houseId(effect), title: name, find: fold(`${name} inspora house`), layers: tileOf(houseId(effect)) };
  });
  const after = WORK_PRESETS.filter((p) => works[p.post]).map((p) => {
    const work = works[p.post];
    const effect = effectById(p.effect)?.name ?? p.effect;
    return {
      id: p.post,
      title: work.title,
      by: { name: work.creator.name, username: work.creator.username, avatar: work.avatar },
      post: p.post,
      poster: work.media?.poster ?? (work.media?.type === "image" ? work.media.src : null),
      find: fold(`${work.title} ${work.creator.name} ${work.creator.username} ${effect}`),
      layers: tileOf(p.post),
    };
  });
  return { house, after };
}

/** A preset's name as credited: Inspora's own, or "<title> by <creator>". */
export function presetName(id: PresetId | null, works: Works): string | null {
  const preset = presetById(id);
  if (!preset) return null;
  if (preset.kind === "house") return effectById(preset.effect)?.name ?? preset.effect;
  return works[preset.post]?.title ?? null;
}

// ---------- saved designs (the mockup keeps them in this browser; the real tool, in the account) ----------

export type SavedDesign = { key: string; name: string; design: Design };
const SAVED_KEY = "inspora.effects.saved.v1";
const listeners = new Set<() => void>();
let cache: { raw: string | null; items: SavedDesign[] } = { raw: null, items: [] };

function readSaved(): SavedDesign[] {
  const raw = window.localStorage.getItem(SAVED_KEY);
  if (raw === cache.raw) return cache.items;
  let items: SavedDesign[] = [];
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) {
      items = parsed.slice(0, 200).flatMap((entry) => {
        if (typeof entry !== "object" || entry === null) return [];
        const { key, name, design } = entry as Record<string, unknown>;
        // A design made on one of your images opens on the library's picture when that image isn't here.
        const read = readDesign(design) ?? readDesign(typeof design === "object" && design ? { ...design, picture: { kind: "library", id: OPENING_IMAGE } } : null);
        if (!read || typeof key !== "string" || typeof name !== "string") return [];
        return [{ key: key.slice(0, 40), name: [...name].slice(0, 60).join(""), design: read }];
      });
    }
  } catch {
    items = [];
  }
  cache = { raw, items };
  return items;
}
function writeSaved(items: readonly SavedDesign[]) {
  try {
    window.localStorage.setItem(SAVED_KEY, JSON.stringify(items));
  } catch {
    // a full or blocked storage keeps the list for this visit only
  }
  for (const listener of listeners) listener();
}
const NONE: SavedDesign[] = [];

/** Your saved designs, newest first. */
export function useSavedDesigns() {
  const items = useSyncExternalStore(
    (notify) => {
      listeners.add(notify);
      window.addEventListener("storage", notify);
      return () => {
        listeners.delete(notify);
        window.removeEventListener("storage", notify);
      };
    },
    readSaved,
    () => NONE,
  );
  const save = useCallback((name: string, design: Design, at = 0) => {
    const item = { key: `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name, design };
    const list = [...readSaved()];
    list.splice(Math.min(at, list.length), 0, item);
    writeSaved(list);
    return item;
  }, []);
  const remove = useCallback((key: string) => writeSaved(readSaved().filter((item) => item.key !== key)), []);
  const rename = useCallback((key: string, name: string) => writeSaved(readSaved().map((item) => (item.key === key ? { ...item, name } : item))), []);
  return { items, save, remove, rename };
}

/** What a saved design or a link compares by: its looks, not its picture or ids. */
export function designKey(design: Design) {
  return JSON.stringify([design.frame, design.layers.map((l) => [l.effect, l.values, l.tone, l.blend, l.opacity, l.mask, l.hidden]), design.texts.map((t) => ({ ...t, id: 0 }))]);
}

/** A saved design is named after its preset while it is one, else after its top effect: "Halftone", "Halftone 2". */
export function savedName(design: Design, saved: readonly SavedDesign[], works: Works) {
  const top = design.layers.at(-1);
  const base = presetName(design.origin.preset, works) ?? (top ? (effectById(top.effect)?.name ?? "Design") : "No effect");
  const taken = new Set(saved.map((s) => s.name));
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

// ---------- the sidebar ----------

type SidebarProps = {
  api: EditorApi;
  saved: ReturnType<typeof useSavedDesigns>;
  savedMatch: SavedDesign | undefined;
  onSave: () => void;
  onRemoveSaved: (item: SavedDesign) => void;
  onLoadSaved: (item: SavedDesign) => void;
  onChoose: (id: PresetId) => void;
  onView: (id: PresetId) => void;
  searchRef: RefObject<HTMLInputElement | null>;
};

/** The presets' switch and search (`top`), and the two views (`body`), which both stay mounted. */
export function usePresetsSidebar({ api, saved, savedMatch, onSave, onRemoveSaved, onLoadSaved, onChoose, onView, searchRef }: SidebarProps): { top: ReactNode; body: ReactNode } {
  const [view, setView] = useState<"inspora" | "saved">("inspora");
  const [query, setQuery] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const { works, design, tilePicture, tryOn, leaveTrial } = api;
  const items = useMemo(() => presetItems(works), [works]);
  const words = searchWords(query);
  const searching = words.length > 0;
  const matches = (item: PresetItem) => words.every((w) => item.find.includes(w));
  const chosen = design.origin.preset;
  const groups = [
    { label: "Inspora’s own", items: items.house },
    { label: "After works on Inspora", items: items.after },
  ].map((group) => {
    const shown = searching ? group.items.filter(matches) : group.items;
    const stop = shown.find((p) => p.id === chosen)?.id ?? shown[0]?.id;
    return { ...group, shown, stop };
  });
  const found = groups.reduce((n, g) => n + g.shown.length, 0);
  const savedShown = searching ? saved.items.filter((s) => words.every((w) => fold(s.name).includes(w))) : saved.items;
  const total = items.house.length + items.after.length;

  const noMatch = (what: string) => (
    <div className={styles.empty}>
      <p>No {what} match “{query.trim()}”.</p>
      <button type="button" className={styles.textButton} onClick={() => { setQuery(""); searchRef.current?.focus(); }}>Clear search</button>
    </div>
  );

  const top = (
    <div className={styles.panelTop}>
      <Switcher
        id="presets-view"
        label="Presets to show"
        value={view}
        onChange={(v) => { api.endTrial(); setView(v); }}
        options={[{ value: "inspora", label: "Inspora" }, { value: "saved", label: "Saved", count: saved.items.length || undefined }]}
      />
      {view === "inspora" || saved.items.length ? (
        <SearchField value={query} onChange={setQuery} inputRef={searchRef} placeholder={view === "saved" ? "Search saved designs" : `Search ${total} presets`} label={view === "saved" ? "Search saved designs" : "Search presets"} shortcut="/" />
      ) : null}
    </div>
  );

  const body = (
    <>
      <div id="presets-view-inspora-panel" role="tabpanel" aria-labelledby="presets-view-inspora" className={styles.view} hidden={view !== "inspora"}>
        {groups.map((group) => (
          <OptionGroup key={group.label} label={group.label} count={group.shown.length} columns="small" forceOpen={searching} hidden={!group.shown.length} onPreviewEnd={leaveTrial}>
            {group.items.map((item) => (
              <Option
                key={item.id}
                label={item.by ? `${item.title}, after ${item.by.name}` : item.title}
                selected={chosen === item.id}
                focusable={item.id === group.stop}
                hidden={searching && !group.shown.includes(item)}
                onPreview={() => tryOn(item.title, applyPreset(api.design, item.id))}
                onSelect={() => onChoose(item.id)}
              >
                <span className={fx.presetThumb}>
                  <Tile picture={tilePicture} layers={item.layers} className={styles.tileThumb} width={160} height={112} />
                  {item.poster ? (
                    // the work it is after, shown while the tile is hovered
                    // eslint-disable-next-line @next/next/no-img-element
                    <img className={fx.presetWork} src={item.poster} alt="" loading="lazy" decoding="async" />
                  ) : null}
                  {item.post ? (
                    // A mouse's shortcut to the viewer; keyboards and screen readers reach it from the stage's View original.
                    <span
                      className={fx.presetView}
                      aria-hidden="true"
                      onClick={(event) => {
                        event.stopPropagation();
                        onView(item.id);
                      }}
                    >
                      <Maximize2 size={11} strokeWidth={2} />
                    </span>
                  ) : null}
                </span>
                <span className={styles.tileName}>{item.title}</span>
                {item.by ? (
                  <span className={`${styles.tileMeta} ${fx.byline}`}>
                    {item.by.avatar ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={item.by.avatar} alt="" loading="lazy" decoding="async" />
                    ) : null}
                    {item.by.name}
                  </span>
                ) : null}
              </Option>
            ))}
          </OptionGroup>
        ))}
        {searching && !found ? noMatch("presets") : null}
      </div>
      <div id="presets-view-saved-panel" role="tabpanel" aria-labelledby="presets-view-saved" className={styles.view} hidden={view !== "saved"}>
        {saved.items.length ? (
          <>
            <ul className={styles.savedGrid} aria-label="Saved designs" onPointerLeave={leaveTrial}>
              {saved.items.map((item) => (
                <li key={item.key} hidden={!savedShown.includes(item)}>
                  {renaming === item.key ? (
                    <div className={styles.savedTile} data-renaming>
                      <Tile picture={tilePicture} layers={item.design.layers} texts={item.design.texts} className={styles.tileThumb} width={160} height={112} />
                      <input
                        className={styles.savedNameInput}
                        defaultValue={item.name}
                        maxLength={60}
                        aria-label={`New name for ${item.name}`}
                        autoFocus
                        autoComplete="off"
                        spellCheck={false}
                        enterKeyHint="done"
                        onFocus={(event) => event.currentTarget.select()}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            const name = event.currentTarget.value.replace(/\s+/g, " ").trim();
                            if (name) saved.rename(item.key, name);
                            setRenaming(null);
                          } else if (event.key === "Escape") {
                            event.stopPropagation();
                            setRenaming(null);
                          }
                        }}
                        onBlur={(event) => {
                          const name = event.currentTarget.value.replace(/\s+/g, " ").trim();
                          if (name && name !== item.name) saved.rename(item.key, name);
                          setRenaming(null);
                        }}
                      />
                    </div>
                  ) : (
                    <button
                      type="button"
                      className={styles.savedTile}
                      aria-current={item === savedMatch || undefined}
                      onClick={() => onLoadSaved(item)}
                      onPointerEnter={(event) => event.pointerType === "mouse" && tryOn(item.name, { ...item.design, picture: api.design.picture })}
                    >
                      <Tile picture={tilePicture} layers={item.design.layers} texts={item.design.texts} className={styles.tileThumb} width={160} height={112} />
                      <span className={styles.tileName}>{item.name}</span>
                    </button>
                  )}
                  {renaming === item.key ? null : (
                    <>
                      <button type="button" className={styles.savedRename} aria-label={`Rename ${item.name}`} onClick={() => setRenaming(item.key)}>
                        <Pencil size={11} strokeWidth={2} aria-hidden="true" />
                      </button>
                      <button type="button" className={styles.savedRemove} aria-label={`Remove ${item.name}`} onClick={() => onRemoveSaved(item)}>
                        <X size={12} strokeWidth={2.25} aria-hidden="true" />
                      </button>
                    </>
                  )}
                </li>
              ))}
            </ul>
            {searching && !savedShown.length ? noMatch("saved designs") : null}
            <p className={styles.note}>Opening a saved design puts it on the picture you have now. The mockup keeps them in this browser; the tool keeps them in your account.</p>
          </>
        ) : (
          <div className={styles.savedEmpty}>
            <span className={styles.savedEmptyIcon}><Bookmark size={18} strokeWidth={1.75} aria-hidden="true" /></span>
            <p><b>No saved designs yet</b>Designs you save with the bookmark in the toolbar show up here, ready for any picture.</p>
            <button type="button" className={styles.secondary} onClick={onSave}>Save this design</button>
          </div>
        )}
      </div>
      <p className={styles.srOnly} aria-live="polite">
        {!searching ? "" : view === "saved" ? `${savedShown.length} saved ${savedShown.length === 1 ? "design" : "designs"} found` : `${found} ${found === 1 ? "preset" : "presets"} found`}
      </p>
    </>
  );
  return { top, body };
}

// ---------- the viewer: a work beside your picture in its preset ----------

type ViewerProps = {
  items: readonly PresetItem[];
  at: number;
  onAt: (at: number) => void;
  onUse: (id: PresetId) => void;
  onClose: () => void;
  api: EditorApi;
  backRef: RefObject<HTMLButtonElement | null>;
};

/** Over the stage: the work a preset is after, your picture in that preset, previous and next, and Use this preset. */
export function PresetViewer({ items, at, onAt, onUse, onClose, api, backRef }: ViewerProps) {
  const item = items[at];
  const work = item?.post ? api.works[item.post] : undefined;
  const media = work?.media;
  const step = useCallback((by: number) => onAt((at + by + items.length) % items.length), [at, items.length, onAt]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.target as HTMLElement).closest("input, textarea, select")) return;
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        event.stopPropagation();
        step(event.key === "ArrowRight" ? 1 : -1);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose, step]);
  if (!item || !work) return null;
  const inUse = api.design.origin.preset === item.id;
  return (
    <div className={`${styles.original} ${fx.viewer}`} role="dialog" aria-label={`${work.title} by ${work.creator.name}`}>
      <div className={fx.viewerMedia}>
        {media?.type === "video" ? (
          <video key={media.src} src={media.src} poster={media.poster ?? undefined} muted loop playsInline autoPlay aria-label={media.alt || work.title} />
        ) : media ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={media.src} src={media.src} alt={media.alt || work.title} />
        ) : null}
      </div>
      <figure className={fx.viewerYours}>
        <Tile picture={api.tilePicture} layers={item.layers} className={fx.viewerTile} width={176} height={124} />
        <figcaption>Your picture in this preset</figcaption>
      </figure>
      <button type="button" className={`${fx.viewerStep} ${fx.viewerPrev}`} aria-label="Previous preset" data-tip="Previous · ←" onClick={() => step(-1)}><ChevronLeft size={18} aria-hidden="true" /></button>
      <button type="button" className={`${fx.viewerStep} ${fx.viewerNext}`} aria-label="Next preset" data-tip="Next · →" data-tip-side="bottom-end" onClick={() => step(1)}><ChevronRight size={18} aria-hidden="true" /></button>
      <div className={`${styles.originalCredit} ${fx.viewerCredit}`}>
        {item.by?.avatar ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img className={fx.avatar} src={item.by.avatar} alt="" />
        ) : null}
        <span><b>{work.title}</b> by {work.creator.name}<small>{at + 1} of {items.length}</small></span>
        <Link href={workHref(work.post) as Route} target="_blank">View on Inspora</Link>
        <button type="button" className={`${styles.creditButton} ${fx.useButton}`} aria-pressed={inUse} onClick={() => onUse(item.id)}>{inUse ? "In use" : "Use this preset"}</button>
        <button ref={backRef} type="button" className={styles.creditButton} onClick={onClose}>Back to yours</button>
      </div>
    </div>
  );
}
