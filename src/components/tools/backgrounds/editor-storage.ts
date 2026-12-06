"use client";

import { useSyncExternalStore } from "react";
import { toHex } from "@/features/tools/backgrounds/color/palette";
import { decodeDesign, encodeDesign } from "@/features/tools/backgrounds/code/link";
import { type Design, fromLink } from "@/features/tools/backgrounds/editor-state";
import { effectById } from "@/features/tools/backgrounds/effects";
import { isFrame } from "@/features/tools/backgrounds/frames";
import { isLookId } from "@/features/tools/backgrounds/looks";

// What this browser keeps for the editor: conveniences only (the spec's "last tab, current draft, pointer
// setting"). Saved designs live in the account (ticket 09); saves made here before then wait to move into it.
// Designs are kept as link codes, so they pass the same checks as a link when they come back. Storage that is
// full or blocked keeps nothing.

const DRAFT_KEY = "inspora.tools.backgrounds.draft";
const TAB_KEY = "inspora.tools.backgrounds.tab";
const FOLLOW_KEY = "inspora.tools.followPointer";
const SAVED_KEY = "inspora.tools.backgrounds.saved";

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // full or blocked: nothing is kept
  }
}
function forget(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    // blocked: nothing was kept
  }
}

/** A design and its colour locks as kept: its link code and the locks beside it. */
type Kept = { code: string; locks?: boolean[] };
const keep = (design: Design): Kept => ({ code: encodeDesign(design), locks: [...design.locks] });
function restore(kept: Kept): Design | null {
  const link = decodeDesign(kept.code);
  if (!link) return null;
  const design = fromLink(link);
  const locks = Array.isArray(kept.locks) && kept.locks.length === design.colours.length && kept.locks.every((on) => typeof on === "boolean") ? kept.locks : null;
  return locks ? { ...design, locks } : design;
}

// ---- the draft: the design on the stage, so the editor opens where you left it ----

export function readDraft(): Design | null {
  try {
    const kept = JSON.parse(read(DRAFT_KEY) ?? "null") as Kept | null;
    return kept && typeof kept.code === "string" ? restore(kept) : null;
  } catch {
    return null;
  }
}

export const writeDraft = (design: Design) => write(DRAFT_KEY, JSON.stringify(keep(design)));

// ---- this tab's steps: after a reload, undo and redo still reach what they did, around the draft ----

const STEPS_KEY = "inspora.tools.backgrounds.steps";
type Steps = { past: readonly Design[]; present: Design; future: readonly Design[] };
type KeptSteps = { past: Kept[]; present: Kept; future: Kept[] };

/** The steps this tab kept, when they lead to this design (the draft just opened); otherwise null. */
export function readSteps(design: Design): Steps | null {
  try {
    const kept = JSON.parse(sessionStorage.getItem(STEPS_KEY) ?? "null") as KeptSteps | null;
    if (!kept || !Array.isArray(kept.past) || !Array.isArray(kept.future) || kept.present?.code !== encodeDesign(design)) return null;
    const designs = (list: Kept[]) => list.map(restore).filter((d): d is Design => d !== null);
    return { past: designs(kept.past), present: design, future: designs(kept.future) };
  } catch {
    return null;
  }
}

export function writeSteps(steps: Steps) {
  try {
    sessionStorage.setItem(STEPS_KEY, JSON.stringify({ past: steps.past.map(keep), present: keep(steps.present), future: steps.future.map(keep) }));
  } catch {
    // full or blocked: a reload starts with no steps behind it
  }
}

// ---- the last tab of the rail ----

const tabListeners = new Set<() => void>();
const readTab = () => read(TAB_KEY);
function subscribeTab(notify: () => void) {
  tabListeners.add(notify);
  return () => tabListeners.delete(notify);
}

/** The rail's tab last opened in this browser (null on the server, so the first render matches it). */
export const useLastTab = () => useSyncExternalStore(subscribeTab, readTab, () => null);

export function writeTab(tab: string) {
  write(TAB_KEY, tab);
  tabListeners.forEach((notify) => notify());
}

// ---- pointer-follow: a setting of this device, not of the design ----

const followListeners = new Set<() => void>();
const readFollow = () => read(FOLLOW_KEY) === "1";

function subscribeFollow(notify: () => void) {
  const onStorage = (event: StorageEvent) => event.key === FOLLOW_KEY && notify();
  followListeners.add(notify);
  window.addEventListener("storage", onStorage);
  return () => {
    followListeners.delete(notify);
    window.removeEventListener("storage", onStorage);
  };
}

/** Whether the stage follows the pointer on this device, and a way to change it. */
export function useFollowPointer(): [boolean, (on: boolean) => void] {
  const on = useSyncExternalStore(subscribeFollow, readFollow, () => false);
  return [
    on,
    (next: boolean) => {
      write(FOLLOW_KEY, next ? "1" : "0");
      followListeners.forEach((notify) => notify());
    },
  ];
}

// ---- saves from before ticket 09, kept in this browser: they move into the account at the first signed-in visit ----

export type BrowserSave = { id: string; name: string; design: Design };

/** A design kept by the mockup (before ticket 06), in its own shape; brought into this one, on the link's grid. */
type MockupDesign = {
  look?: unknown;
  cols?: unknown;
  locks?: unknown;
  size?: unknown;
  warp?: unknown;
  speed?: unknown;
  extra?: unknown;
  seed?: unknown;
  centre?: unknown;
  mirrorX?: unknown;
  mirrorY?: unknown;
  effects?: unknown;
  frame?: unknown;
  presetSlug?: unknown;
  origin?: { preset?: unknown; palette?: unknown };
};

const num = (value: unknown, fallback: number) => (typeof value === "number" && Number.isFinite(value) ? value : fallback);
const text = (value: unknown) => (typeof value === "string" ? value : null);

function fromMockup(old: MockupDesign): Design | null {
  const look = old.look === "flow" ? "silk" : old.look; // Silk was "flow" before ticket 05
  if (!isLookId(look) || !Array.isArray(old.cols)) return null;
  const colours = old.cols.map((c) => (typeof c === "string" ? toHex(c) : null)).filter((c): c is string => c !== null).slice(0, 6);
  if (colours.length < 2) return null;
  const effects = (Array.isArray(old.effects) ? old.effects : []).flatMap((e: { id?: unknown; a?: unknown; b?: unknown; modes?: unknown }) => {
    const effect = typeof e?.id === "string" ? effectById(e.id) : undefined;
    if (!effect) return [];
    const modes = Array.isArray(e.modes) ? e.modes : [];
    return [{ id: effect.id, a: num(e.a, effect.a.value), b: num(e.b, effect.b?.value ?? 0.5), modes: effect.modes.map((mode, i) => Math.min(mode.options.length - 1, Math.max(0, Math.round(num(modes[i], 0))))) }];
  });
  const centre = Array.isArray(old.centre) ? old.centre : [];
  const candidate = {
    look,
    colours,
    size: num(old.size, 1),
    warp: num(old.warp, 0.5),
    speed: num(old.speed, 0.5),
    extra: num(old.extra, 0.5),
    seed: Math.round(num(old.seed, 0)),
    centre: [num(centre[0], 0), num(centre[1], 0)] as const,
    mirror: [old.mirrorX === true, old.mirrorY === true] as const,
    effects,
    frame: isFrame(old.frame) ? old.frame : "fill",
    origin: { preset: text(old.origin?.preset) ?? text(old.presetSlug), palette: text(old.origin?.palette) },
  };
  const link = decodeDesign(encodeDesign(candidate));
  if (!link) return null;
  const design = fromLink(link);
  const locks = Array.isArray(old.locks) && old.locks.length === design.colours.length ? old.locks.map((on) => on === true) : design.locks;
  return { ...design, locks };
}

const NO_SAVES: BrowserSave[] = [];
let savesCache: BrowserSave[] | undefined;
const savesListeners = new Set<() => void>();

type StoredSave = { id?: unknown; name?: unknown; code?: unknown; locks?: unknown; design?: unknown };

/** The designs this browser saved before they were kept in the account, newest first. */
export function readBrowserSaves(): BrowserSave[] {
  if (savesCache) return savesCache;
  try {
    const raw: unknown = JSON.parse(read(SAVED_KEY) ?? "[]");
    savesCache = (Array.isArray(raw) ? (raw as StoredSave[]) : []).flatMap((item) => {
      if (typeof item?.id !== "string" || typeof item.name !== "string") return [];
      const design =
        typeof item.code === "string"
          ? restore({ code: item.code, locks: Array.isArray(item.locks) ? (item.locks as boolean[]) : undefined })
          : item.design && typeof item.design === "object"
            ? fromMockup(item.design as MockupDesign)
            : null;
      return design ? [{ id: item.id, name: item.name, design }] : [];
    });
  } catch {
    savesCache = [];
  }
  return savesCache;
}

/** Keeps only these of the browser's old saves (the ones not in the account yet); with none left, they're gone. */
export function keepBrowserSaves(remaining: BrowserSave[]) {
  savesCache = remaining.length ? remaining : NO_SAVES;
  if (remaining.length) write(SAVED_KEY, JSON.stringify(remaining.map((item) => ({ id: item.id, name: item.name, ...keep(item.design) }))));
  else forget(SAVED_KEY);
  savesListeners.forEach((notify) => notify());
}

function subscribeSaves(notify: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key !== SAVED_KEY && event.key !== null) return;
    savesCache = undefined;
    notify();
  };
  savesListeners.add(notify);
  window.addEventListener("storage", onStorage);
  return () => {
    savesListeners.delete(notify);
    window.removeEventListener("storage", onStorage);
  };
}

/** The designs this browser saved before ticket 09, still to move into an account. */
export const useBrowserSaves = () => useSyncExternalStore(subscribeSaves, readBrowserSaves, () => NO_SAVES);

// ---- a save asked for while signed out: held through sign-in (this tab only), then made ----

const HELD_KEY = "inspora.tools.backgrounds.saveAfterSignIn";
const HELD_FOR_MS = 30 * 60 * 1000;

export function holdSaveForSignIn(design: Design) {
  try {
    sessionStorage.setItem(HELD_KEY, JSON.stringify({ ...keep(design), at: Date.now() }));
  } catch {
    // blocked: the design is still the draft, so Save after signing in keeps it
  }
}

/** The design held for saving, once (it's forgotten as it's taken); null when none, or held too long ago. */
export function takeHeldSave(): Design | null {
  try {
    const raw = sessionStorage.getItem(HELD_KEY);
    if (raw === null) return null;
    sessionStorage.removeItem(HELD_KEY);
    const held = JSON.parse(raw) as (Kept & { at?: unknown }) | null;
    return held && typeof held.code === "string" && typeof held.at === "number" && Date.now() - held.at < HELD_FOR_MS ? restore(held) : null;
  } catch {
    return null;
  }
}
