"use client";

import { type FocusEvent as ReactFocusEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject, memo, useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Bookmark, Check, Maximize2, Minus, Pencil, Star, X } from "lucide-react";
import { BUILT_EFFECTS, builtEffect } from "@/features/tools/effects/built";
import { type Design, type Layer, type LayerSource, newLayer } from "@/features/tools/effects/design";
import { effectPicture, libraryUrl } from "@/features/tools/effects/library";
import { LOUPE_EFFECTS } from "@/features/tools/effects/loupe";
import { EFFECT_CATEGORIES, type EffectCategory, type EffectEntry } from "@/features/tools/effects/table";
import { fold, searchWords } from "@/features/tools/search";
import { Option, OptionGroup, Switcher } from "../picker";
import styles from "../tools.module.css";
import { SearchField } from "../panel";
import type { EditorApi } from "./editor-api";
import type { EnginePicture } from "./pictures";
import { Tile } from "./tiles";
import type { SavedDesign, SavedDesigns } from "./design-storage";
import { presetItems } from "./presets-panel";
import { focusSoon } from "./focus";
import fx from "./effects.module.css";

// The sidebar, titled Effects: on a computer from 1200px it sits left of the picture, and below that it is the rail's
// Effects tab. A switch picks what it lists:
// - Effects: the effects the engine draws (all 80 once built), two a row, each drawn on a picture of its own. Picking
//   one adds it as a new layer on top, and the rail's Adjust tab shows it; it then shows as chosen, and picking it
//   again takes it out. Hovering tries what a pick would do on the stage. The search brings out filters by category
//   and Favourites.
// - Presets: the presets after works on Inspora, each on its own picture. A preset is an effect with a work's settings,
//   with a name of its own and the work's creator under it; its layer counts for that effect's tile
//   too. They go in and come out as the effects do.
// - Saved: your saved designs, kept in the account: signed out, it offers sign-in instead.

export type SidebarView = "effects" | "presets" | "saved";
type Filter = "all" | "favourites" | EffectCategory;

const CATEGORY_LABEL = Object.fromEntries(EFFECT_CATEGORIES.map((c) => [c.id, c.label])) as Record<EffectCategory, string>;
/** Recent shows this many: two rows. */
const RECENT_SHOWN = 4;

/** Every word typed must match an effect's name, its category or its description. */
export function findEffects(query: string): EffectEntry[] {
  const words = searchWords(query);
  if (!words.length) return [...BUILT_EFFECTS];
  return BUILT_EFFECTS.filter((effect) => {
    const text = fold(`${effect.name} ${CATEGORY_LABEL[effect.category]} ${effect.description}`);
    return words.every((word) => text.includes(word));
  });
}

/** A library picture as tiles take it, made once an address so a tile isn't asked for again. */
const libraryTiles = new Map<string, EnginePicture>();
export function libraryTile(media: string, image: string): EnginePicture {
  const url = libraryUrl(media, image, "tile");
  let source = libraryTiles.get(url);
  if (!source) libraryTiles.set(url, (source = { key: url, url }));
  return source;
}

// Each effect's tile shows it at its defaults: one layer per effect, made once, so a tile draws once.
const TILE_LAYERS = new Map<string, Layer[]>();
function tileLayers(effect: string): Layer[] {
  let layers = TILE_LAYERS.get(effect);
  if (!layers) {
    layers = [{ ...newLayer(effect), id: `tile-${effect}` }];
    TILE_LAYERS.set(effect, layers);
  }
  return layers;
}

/** The mark of a tile in the design: a check, which turns to a minus under the mouse, since a click takes it out. */
function InDesign() {
  return (
    <span className={fx.inDesign} aria-hidden="true">
      <Check size={12} strokeWidth={2.75} />
      <Minus size={12} strokeWidth={2.75} />
    </span>
  );
}

type GridProps = {
  effects: readonly EffectEntry[];
  /** What a search keeps: the rest stay mounted but hidden, so their tiles aren't drawn again. */
  shown: ReadonlySet<string> | null;
  /** The effects with a layer of their own in the design. */
  chosen: ReadonlySet<string>;
  media: string;
  favourites: ReadonlySet<string>;
  onFavourite: (id: string) => void;
  onTry: (id: string) => void;
  onPick: (id: string) => void;
  labelledBy: string;
};

/** A group's effects as tiles: arrow keys move, Enter adds the effect or takes it out, F marks a favourite. Those in
 *  the design show as chosen. */
// Kept as it was while its props are (a slider's tick changes none of them), so its tiles aren't drawn again.
const EffectGrid = memo(function EffectGrid({ effects, shown, chosen, media, favourites, onFavourite, onTry, onPick, labelledBy }: GridProps) {
  const [focus, setFocus] = useState<string | null>(null);
  const visible = shown ? effects.filter((e) => shown.has(e.id)) : effects;
  const stop = (visible.find((e) => e.id === focus) ?? visible[0])?.id;
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="option"]:not([hidden])')];
    const index = items.indexOf(document.activeElement as HTMLElement);
    if (index < 0) return;
    const id = items[index].dataset.effect ?? "";
    const columns = Math.max(1, Math.round(event.currentTarget.clientWidth / Math.max(1, items[0].offsetWidth)));
    const next = { ArrowRight: index + 1, ArrowLeft: index - 1, ArrowDown: index + columns, ArrowUp: index - columns, Home: 0, End: items.length - 1 }[event.key];
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onPick(id);
    } else if (event.key.toLowerCase() === "f" && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      onFavourite(id);
    } else if (next !== undefined && next >= 0 && next < items.length) {
      event.preventDefault();
      items[next].focus();
    }
  };
  return (
    <div role="listbox" aria-labelledby={labelledBy} aria-multiselectable="true" aria-orientation="horizontal" className={styles.optionGrid} onKeyDown={onKeyDown}>
      {effects.map((effect) => {
        const favourite = favourites.has(effect.id);
        const picture = effectPicture(effect.id);
        const on = chosen.has(effect.id);
        return (
          <div
            key={effect.id}
            role="option"
            data-effect={effect.id}
            aria-selected={on}
            aria-label={`${effect.name}${favourite ? ", favourite" : ""}: ${effect.description}`}
            hidden={shown ? !shown.has(effect.id) : undefined}
            tabIndex={effect.id === stop ? 0 : -1}
            className={`${styles.option} ${fx.effectTile}`}
            onClick={() => onPick(effect.id)}
            onFocus={() => setFocus(effect.id)}
            onPointerEnter={(event) => event.pointerType === "mouse" && onTry(effect.id)}
          >
            <span className={fx.effectThumb}>
              <Tile source={picture ? libraryTile(media, picture) : null} layers={tileLayers(effect.id)} className={styles.tileThumb} width={160} height={112} loupe={LOUPE_EFFECTS.has(effect.id)} />
              {on ? <InDesign /> : null}
              <span
                className={fx.star}
                data-on={favourite || undefined}
                aria-hidden="true"
                title={favourite ? "Unfavourite · F" : "Favourite · F"}
                onClick={(event) => {
                  event.stopPropagation();
                  onFavourite(effect.id);
                }}
              >
                <Star size={13} strokeWidth={2} fill={favourite ? "currentColor" : "none"} />
              </span>
            </span>
            <span className={styles.tileName}>{effect.name}</span>
          </div>
        );
      })}
    </div>
  );
});

/** The categories with an effect the engine draws, each with its effects: the same lists every time. */
const CATEGORIES = EFFECT_CATEGORIES.map((c) => ({ ...c, effects: BUILT_EFFECTS.filter((e) => e.category === c.id) })).filter((c) => c.effects.length);
/** The effects of a list of ids, those the engine draws. */
const listed = (ids: readonly string[]) => ids.map(builtEffect).filter((e): e is EffectEntry => Boolean(e));

type Props = {
  api: EditorApi;
  media: string;
  view: SidebarView;
  onView: (view: SidebarView) => void;
  favouriteIds: readonly string[];
  recent: readonly string[];
  onFavourite: (id: string) => void;
  /** Hovering an effect's or a preset's tile, and picking it: in, or out when the design has it. */
  onTry: (source: LayerSource) => void;
  onPick: (source: LayerSource) => void;
  saved: SavedDesigns;
  savedMatch: SavedDesign | undefined;
  /** Opens sign-in over the page; null where the site has none. */
  signIn: (() => void) | null;
  /** How many designs the mockup saved in this browser, which move into the account at sign-in. */
  browserSaves: number;
  onRename: (item: SavedDesign, name: string) => void;
  /** The tile picture of a saved design: its own picture while this device has it, else the design's now. */
  savedPicture: (design: Design) => EnginePicture | null;
  onSave: () => void;
  onRemoveSaved: (item: SavedDesign) => void;
  onLoadSaved: (item: SavedDesign) => void;
  /** Hovering a saved design: tries what opening it keeps. */
  onTrySaved: (item: SavedDesign) => void;
  onViewPreset: (id: string) => void;
  searchRef: RefObject<HTMLInputElement | null>;
};

/** The sidebar's switch, search and filters (`top`, kept in view), and its three views (`body`, all kept mounted). */
export function useSidebar(props: Props): { top: ReactNode; body: ReactNode } {
  const { api, media, view, onView, favouriteIds, recent, onFavourite, onTry, onPick, saved, savedMatch, signIn, browserSaves, onRename, savedPicture, onSave, onRemoveSaved, onLoadSaved, onTrySaved, onViewPreset, searchRef } = props;
  // The effect grids' actions, one function each for the page's life, calling the editor's latest.
  const actions = useRef({ onTry, onPick });
  useLayoutEffect(() => {
    actions.current = { onTry, onPick };
  });
  const tryEffect = useCallback((effect: string) => actions.current.onTry({ effect }), []);
  const pickEffect = useCallback((effect: string) => actions.current.onPick({ effect }), []);
  const id = useId();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [searchFocused, setSearchFocused] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  // a rename ends once: Enter ends it by leaving the field, Escape drops it (and the field's leaving after)
  const renameDropped = useRef(false);
  // Favourites and Recent hold still while the mouse is over the effects, so no tile moves under a click.
  const [held, setHeld] = useState<{ favourites: readonly string[]; recent: readonly string[] } | null>(null);
  // Below 1200px a pick moves to the Adjust tab, taking the effects away from under the mouse with no pointerleave:
  // the hold goes with them.
  const releaseHold = useCallback(() => () => setHeld(null), []);
  // A press on a tile takes the focus from the search on its way down. The filters it brought out stay until the press
  // is let go, after its click: hiding them at once would move the tile from under the pointer, and the click would miss.
  const press = useRef({ down: false, hide: false });
  const notePress = () => {
    press.current.down = true;
    const letGo = () => {
      window.removeEventListener("pointerup", letGo, true);
      window.removeEventListener("pointercancel", letGo, true);
      setTimeout(() => {
        press.current.down = false;
        if (press.current.hide) setSearchFocused(false);
        press.current.hide = false;
      });
    };
    window.addEventListener("pointerup", letGo, true);
    window.addEventListener("pointercancel", letGo, true);
  };
  const leaveSearch = (event: ReactFocusEvent<HTMLDivElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    if (press.current.down) press.current.hide = true;
    else setSearchFocused(false);
  };
  const { works, design, leaveTrial } = api;
  const presets = useMemo(() => presetItems(works), [works]);
  const favourites = useMemo(() => new Set(favouriteIds), [favouriteIds]);
  // What the design holds, by tile (as heldBy counts): the effects of all its layers, a preset's included, and the presets
  // (by their names, so a change to a layer's settings keeps the same set)
  const effectIds = design.layers.map((l) => l.effect).join(" ");
  const chosenEffects = useMemo(() => new Set(effectIds.split(" ").filter(Boolean)), [effectIds]);
  const chosenPresets = useMemo(() => new Set(design.layers.flatMap((l) => (l.preset === null ? [] : [l.preset]))), [design.layers]);
  const words = searchWords(query);
  const searching = words.length > 0;

  // ---- effects ----
  const matches = useMemo(() => (searching ? new Set(findEffects(query).map((e) => e.id)) : null), [searching, query]);
  const favouriteIdsShown = held?.favourites ?? favouriteIds;
  const recentShown = held?.recent ?? recent;
  const favouriteList = useMemo(() => listed(favouriteIdsShown), [favouriteIdsShown]);
  const recentList = useMemo(() => listed(recentShown).slice(0, RECENT_SHOWN), [recentShown]);
  // the categories that have an effect the engine draws, each with its count (of those a search finds, while searching)
  const categories = CATEGORIES;
  const groups = [
    { key: "favourites", label: "Favourites", effects: favouriteList, shown: null, count: favouriteList.length, on: !searching && (filter === "favourites" || (filter === "all" && favouriteList.length > 0)) },
    { key: "recent", label: "Recent", effects: recentList, shown: null, count: 0, on: !searching && filter === "all" && recentList.length > 0 },
    ...categories.map((c) => {
      const count = matches ? c.effects.filter((e) => matches.has(e.id)).length : c.effects.length;
      return { key: c.id, label: c.label, effects: c.effects, shown: matches, count, on: matches ? count > 0 : filter === "all" || filter === c.id };
    }),
  ];
  const found = matches?.size ?? 0;
  const filtersOn = view === "effects" && (searchFocused || searching || filter !== "all");
  const filters: { value: Filter; label: string }[] = [{ value: "all", label: "All" }, { value: "favourites", label: "Favourites" }, ...categories.map((c) => ({ value: c.id as Filter, label: c.label }))];

  // ---- presets and saved designs ----
  const presetsShown = searching ? presets.filter((p) => words.every((w) => p.find.includes(w))) : presets;
  const presetStop = presetsShown.find((p) => chosenPresets.has(p.id))?.id ?? presetsShown[0]?.id;
  // The view button of the preset with the focus (else the list's first stop) is the one Tab reaches: from the preset,
  // Tab goes to its button.
  const [presetFocus, setPresetFocus] = useState<string | null>(null);
  const viewStop = presetsShown.some((p) => p.id === presetFocus) ? presetFocus : presetStop;
  const savedShown = searching ? saved.items.filter((s) => words.every((w) => fold(s.name).includes(w))) : saved.items;

  // Saved designs are the account's: signed out, the view offers sign-in; the mockup's saves move in at sign-in.
  const savedNote = (title: string, text: string, action: ReactNode, busy?: boolean) => (
    <div className={styles.savedEmpty} aria-busy={busy || undefined}>
      <span className={styles.savedEmptyIcon}><Bookmark size={18} strokeWidth={1.75} aria-hidden="true" /></span>
      <p><b>{title}</b>{text}</p>
      {action}
    </div>
  );
  const fromBrowser = browserSaves ? ` ${browserSaves === 1 ? "The design saved in this browser moves" : `The ${browserSaves} designs saved in this browser move`} there when you sign in.` : "";

  // Removing a saved design moves the focus on to the next one shown, or the one before, or what the view offers then
  // (Save this design), or the view's switch.
  const removeSaved = (item: SavedDesign) => {
    onRemoveSaved(item);
    if (!item.id) return; // still being saved: it stays
    const at = savedShown.indexOf(item);
    const next = savedShown[at + 1] ?? savedShown[at - 1];
    const panel = () => document.getElementById("sidebar-view-saved-panel");
    focusSoon([() => next && panel()?.querySelector(`[data-saved="${next.key}"]`), () => panel()?.querySelector("button"), () => document.getElementById("sidebar-view-saved")]);
  };

  const switchView = (next: SidebarView) => {
    api.endTrial();
    setQuery("");
    setFilter("all");
    onView(next);
  };
  const noMatch = (
    <div className={styles.empty}>
      <p>Nothing matches “{query.trim()}”.</p>
      <button type="button" className={styles.textButton} onClick={() => { setQuery(""); searchRef.current?.focus(); }}>Clear search</button>
    </div>
  );

  const top = (
    <div className={styles.panelTop}>
      <Switcher
        id="sidebar-view"
        label="Show"
        value={view}
        onChange={switchView}
        options={[{ value: "effects", label: "Effects" }, { value: "presets", label: "Presets" }, { value: "saved", label: "Saved", count: (saved.status === "ready" && saved.items.length) || undefined }]}
      />
      {view !== "saved" || (saved.status === "ready" && saved.items.length) ? (
        <div
          className={fx.find}
          onFocus={() => {
            press.current.hide = false;
            setSearchFocused(true);
          }}
          onBlur={leaveSearch}
        >
          <SearchField
            value={query}
            // a search looks through every effect; the filter comes back when it is cleared
            onChange={setQuery}
            inputRef={searchRef}
            placeholder={view === "effects" ? "Search effects" : view === "presets" ? "Search presets" : "Search saved"}
            label={view === "effects" ? "Search effects" : view === "presets" ? "Search presets" : "Search saved designs"}
            shortcut="/"
          />
          {filtersOn ? (
            <div className={`${fx.chips} ${fx.filters}`} role="group" aria-label="Show">
              {filters.map((f) => (
                <button
                  key={f.value}
                  type="button"
                  aria-pressed={!searching && filter === f.value}
                  // a click keeps the search focused, so the filters stay out
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    api.endTrial();
                    setQuery("");
                    setFilter(f.value);
                  }}
                >
                  {f.value === "favourites" ? <Star size={12} strokeWidth={2} aria-hidden="true" /> : null}
                  {f.label}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );

  const body = (
    <>
      <div
        ref={releaseHold}
        id="sidebar-view-effects-panel"
        onPointerDownCapture={notePress}
        role="tabpanel"
        aria-labelledby="sidebar-view-effects"
        className={styles.view}
        hidden={view !== "effects"}
        onPointerEnter={(event) => event.pointerType === "mouse" && setHeld({ favourites: favouriteIds, recent })}
        onPointerLeave={() => {
          setHeld(null);
          leaveTrial();
        }}
      >
        {groups.map((group) => (
          <section key={group.key} className={styles.optionGroup} hidden={!group.on}>
            <h3 id={`${id}-${group.key}`}>
              {group.label}
              {group.count ? <span className={`${styles.count} ${fx.groupCount}`}>{group.count}</span> : null}
            </h3>
            {group.effects.length ? (
              <EffectGrid
                effects={group.effects}
                shown={group.shown}
                chosen={chosenEffects}
                media={media}
                favourites={favourites}
                onFavourite={onFavourite}
                onTry={tryEffect}
                onPick={pickEffect}
                labelledBy={`${id}-${group.key}`}
              />
            ) : (
              <p className={styles.note}>Star an effect to keep it here.</p>
            )}
          </section>
        ))}
        {searching && !found ? noMatch : null}
      </div>

      <div
        id="sidebar-view-presets-panel"
        role="tabpanel"
        aria-labelledby="sidebar-view-presets"
        className={`${styles.view} ${fx.presetsView}`}
        hidden={view !== "presets"}
        onPointerDownCapture={notePress}
        onFocus={(event) => {
          const option = event.target.closest('[role="option"]');
          const id = option?.querySelector<HTMLElement>("[data-view-preset]")?.dataset.viewPreset;
          if (id) setPresetFocus(id);
        }}
      >
        <OptionGroup label="After works on Inspora" multiple hidden={!presetsShown.length} onPreviewEnd={leaveTrial}>
          {presets.map((item) => (
            <Option
              key={item.id}
              label={`${item.name}, ${item.effect}, after ${item.after} by ${item.by.name}`}
              selected={chosenPresets.has(item.id)}
              focusable={item.id === presetStop}
              hidden={searching && !presetsShown.includes(item)}
              onPreview={() => onTry({ preset: item.id })}
              onSelect={() => onPick({ preset: item.id })}
            >
              <span className={fx.presetThumb}>
                <Tile source={libraryTile(media, item.image)} layers={item.layers} className={styles.tileThumb} width={160} height={112} />
                {chosenPresets.has(item.id) ? <InDesign /> : null}
                {item.poster ? (
                  // the work it is after, shown while the tile is hovered
                  // eslint-disable-next-line @next/next/no-img-element
                  <img className={fx.presetWork} src={item.poster} alt="" loading="lazy" decoding="async" />
                ) : null}
                {/* The viewer: under the mouse, and Tab from the preset reaches it */}
                <button
                  type="button"
                  className={fx.presetView}
                  data-view-preset={item.id}
                  tabIndex={item.id === viewStop ? 0 : -1}
                  aria-label={`View ${item.name} beside ${item.after}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    onViewPreset(item.id);
                  }}
                >
                  <Maximize2 size={11} strokeWidth={2} aria-hidden="true" />
                </button>
              </span>
              <span className={styles.tileName}>{item.name}</span>
              <span className={`${styles.tileMeta} ${fx.byline}`}>
                {item.by.avatar ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={item.by.avatar} alt="" loading="lazy" decoding="async" />
                ) : null}
                {item.by.name}
              </span>
            </Option>
          ))}
        </OptionGroup>
        {searching && !presetsShown.length ? noMatch : null}
      </div>

      <div id="sidebar-view-saved-panel" role="tabpanel" aria-labelledby="sidebar-view-saved" className={styles.view} hidden={view !== "saved"} onPointerDownCapture={notePress}>
        {saved.status === "signed-out" ? (
          savedNote("Save designs to your account", `Sign in to keep the designs you save and open them on any device.${fromBrowser}`, signIn ? <button type="button" className={styles.secondary} onClick={signIn}>Sign in</button> : null)
        ) : saved.status === "loading" ? (
          savedNote("Saved designs", "Loading your saved designs…", null, true)
        ) : saved.status === "failed" ? (
          savedNote("Couldn’t load your saved designs", "Check your connection and try again.", <button type="button" className={styles.secondary} onClick={saved.retry}>Try again</button>)
        ) : saved.items.length ? (
          <>
            <ul className={`${styles.savedGrid} ${fx.savedGrid}`} aria-label="Saved designs" onPointerLeave={leaveTrial}>
              {saved.items.map((item) => (
                <li key={item.key} hidden={!savedShown.includes(item)}>
                  {renaming === item.key ? (
                    <div className={styles.savedTile} data-renaming>
                      <Tile source={savedPicture(item.design)} layers={item.design.layers} className={styles.tileThumb} width={160} height={112} />
                      <input
                        className={styles.savedNameInput}
                        defaultValue={item.name}
                        maxLength={60}
                        aria-label={`New name for ${item.name}`}
                        autoFocus
                        autoComplete="off"
                        spellCheck={false}
                        enterKeyHint="done"
                        onFocus={(event) => {
                          renameDropped.current = false;
                          event.currentTarget.select();
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") event.currentTarget.blur();
                          else if (event.key === "Escape") {
                            event.stopPropagation();
                            renameDropped.current = true;
                            setRenaming(null);
                          }
                        }}
                        onBlur={(event) => {
                          if (renameDropped.current) return;
                          renameDropped.current = true;
                          const name = event.currentTarget.value.replace(/\s+/g, " ").trim();
                          if (name && name !== item.name) onRename(item, name);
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
                      data-saved={item.key}
                      onPointerEnter={(event) => event.pointerType === "mouse" && onTrySaved(item)}
                    >
                      <Tile source={savedPicture(item.design)} layers={item.design.layers} className={styles.tileThumb} width={160} height={112} />
                      <span className={styles.tileName}>{item.name}</span>
                    </button>
                  )}
                  {renaming === item.key ? null : (
                    <>
                      <button type="button" className={styles.savedRename} aria-label={`Rename ${item.name}`} onClick={() => setRenaming(item.key)}>
                        <Pencil size={11} strokeWidth={2} aria-hidden="true" />
                      </button>
                      <button type="button" className={styles.savedRemove} aria-label={`Remove ${item.name}`} onClick={() => removeSaved(item)}>
                        <X size={12} strokeWidth={2.25} aria-hidden="true" />
                      </button>
                    </>
                  )}
                </li>
              ))}
            </ul>
            {searching && !savedShown.length ? noMatch : null}
          </>
        ) : (
          savedNote("No saved designs yet", "", <button type="button" className={styles.secondary} onClick={onSave}>Save this design</button>)
        )}
      </div>
      <p className={styles.srOnly} aria-live="polite">
        {!searching ? "" : view === "effects" ? `${found} ${found === 1 ? "effect" : "effects"} found` : view === "presets" ? `${presetsShown.length} ${presetsShown.length === 1 ? "preset" : "presets"} found` : `${savedShown.length} saved ${savedShown.length === 1 ? "design" : "designs"} found`}
      </p>
    </>
  );
  return { top, body };
}
