"use client";

import { type RefObject, useCallback, useEffect, useSyncExternalStore } from "react";
import type { Route } from "next";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Works } from "@/features/tools/backgrounds/presets/catalog-work";
import { workHref } from "@/features/tools/backgrounds/presets/catalog-work";
import { type Design, type Layer, presetLayer } from "@/features/tools/effects/design";
import { OPENING_IMAGE } from "@/features/tools/effects/library";
import { type PresetId, WORK_PRESETS, presetById, presetName } from "@/features/tools/effects/presets";
import { readDesign } from "@/features/tools/effects/stored";
import { effectById } from "@/features/tools/effects/table";
import styles from "../tools.module.css";
import type { EditorApi } from "./editor-api";
import { Tile } from "./pictures";
import fx from "./effects.module.css";

// The presets after works on Inspora, each shown on a picture of its own; your saved designs; and the viewer that
// shows a work beside your picture in its preset. The sidebar (sidebar.tsx) lists them. A preset is one of the
// effects with the settings that give a work's look: it has a name of its own for that look (names.ts), Adjust lists
// its layer by its effect with that name under it, and the work is its credit.

export type PresetItem = {
  id: PresetId;
  /** Its own name. */
  name: string;
  /** Its effect's name. */
  effect: string;
  /** The title of the work it is after. */
  after: string;
  /** The work's creator. */
  by: { name: string; username: string; avatar: string | null };
  post: string;
  poster: string | null;
  /** The library picture its tile is drawn on. */
  image: string;
  find: string;
  layers: readonly Layer[];
};

export const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
export const searchWords = (query: string) => fold(query).split(/\s+/).filter(Boolean);

/** A layer's effect's name: Adjust lists every layer by it, a preset's too (with the preset's name under it). */
export const effectName = (layer: { effect: string }) => effectById(layer.effect)?.name ?? layer.effect;
/** A layer as the messages and saved designs name it: its preset's name when it came from one, else its effect's. */
export const layerName = (layer: { effect: string; preset?: PresetId | null }) => presetName(layer.preset ?? null) ?? effectName(layer);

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

/** The presets after works that are public now (the catalog says). */
export function presetItems(works: Works): PresetItem[] {
  return WORK_PRESETS.filter((p) => works[p.post]).map((p) => {
    const work = works[p.post];
    const effect = effectName(p);
    const name = presetName(p.post) ?? effect;
    return {
      id: p.post,
      name,
      effect,
      after: work.title,
      by: { name: work.creator.name, username: work.creator.username, avatar: work.avatar },
      post: p.post,
      poster: work.media?.poster ?? (work.media?.type === "image" ? work.media.src : null),
      image: p.image,
      find: fold(`${name} ${effect} ${work.title} ${work.creator.name} ${work.creator.username}`),
      layers: tileOf(p.post),
    };
  });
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

/** A saved design is named after its top layer, as layerName says: "Blueprint", "Halftone", "Halftone 2". */
export function savedName(design: Design, saved: readonly SavedDesign[]) {
  const top = design.layers.at(-1);
  const base = top ? layerName(top) : "No effect";
  const taken = new Set(saved.map((s) => s.name));
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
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
  const inUse = api.design.layers.some((l) => l.preset === item.id);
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
        <figcaption>Your picture</figcaption>
      </figure>
      <button type="button" className={`${fx.viewerStep} ${fx.viewerPrev}`} aria-label="Previous preset" data-tip="Previous · ←" onClick={() => step(-1)}><ChevronLeft size={18} aria-hidden="true" /></button>
      <button type="button" className={`${fx.viewerStep} ${fx.viewerNext}`} aria-label="Next preset" data-tip="Next · →" data-tip-side="bottom-end" onClick={() => step(1)}><ChevronRight size={18} aria-hidden="true" /></button>
      <div className={`${styles.originalCredit} ${fx.viewerCredit}`}>
        {item.by?.avatar ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img className={fx.avatar} src={item.by.avatar} alt="" />
        ) : null}
        {/* the work, credited; under it, the preset's name, its effect and where it sits in the list */}
        <span><b>{work.title}</b> by {work.creator.name}<small>{item.name} · {item.effect} · {at + 1} of {items.length}</small></span>
        <Link href={workHref(work.post) as Route} target="_blank">View on Inspora</Link>
        {/* as a preset's tile: in the design, a click takes it out */}
        <button type="button" className={`${styles.creditButton} ${fx.useButton}`} aria-pressed={inUse} data-tip={inUse ? "In your design · click to remove" : undefined} data-tip-side="top-end" onClick={() => onUse(item.id)}>{inUse ? "In use" : "Use this preset"}</button>
        <button ref={backRef} type="button" className={styles.creditButton} onClick={onClose}>Back to yours</button>
      </div>
    </div>
  );
}
