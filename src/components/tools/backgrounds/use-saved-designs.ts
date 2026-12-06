"use client";

import { useCallback, useEffect, useMemo, useReducer, useRef } from "react";
import { decodeDesign, encodeDesign } from "@/features/tools/backgrounds/code/link";
import { type Design, fromLink } from "@/features/tools/backgrounds/editor-state";
import { deleteMyDesign, listMyDesigns, renameMyDesign, saveMyDesign } from "@/features/tools/designs/actions";
import type { DesignsFailure, SavedDesign } from "@/features/tools/designs/service";
import type { ToolsAccount } from "../tools-account";
import { keepBrowserSaves, readBrowserSaves } from "./editor-storage";

// The Saved view's designs, kept in the account. Every change shows at once and is sent to the server; one the server
// refuses goes back as it was. The list is read again when the tab comes back into view (another tab or device may
// have changed it). Saves this browser made before they were kept in the account move into it at the first
// signed-in visit.

/** A saved design in the editor. `key` stays the same while it's on screen; `id` is the account's (null until kept). */
export type SavedPreset = { key: string; id: string | null; name: string; design: Design; savedAt: string };
export type SavedStatus = "signed-out" | "loading" | "ready" | "failed";
export type SaveFailure = DesignsFailure;

type Change =
  | { kind: "save"; key: string; preset: SavedPreset; at: number }
  | { kind: "remove"; id: string }
  | { kind: "rename"; id: string; name: string };

type State = { owner: string | null; status: "loading" | "ready" | "failed"; server: SavedPreset[]; pending: Change[] };
type Action =
  | { type: "loaded"; owner: string; items: SavedPreset[] }
  | { type: "failed"; owner: string }
  | { type: "begin"; owner: string; change: Change }
  | { type: "settle"; owner: string; change: Change; kept: SavedPreset | null; ok: boolean };

const TOOL = "backgrounds";
const NONE: SavedPreset[] = [];
const EMPTY: State = { owner: null, status: "loading", server: [], pending: [] };

function designOf(code: string, locks: boolean[] | null): Design | null {
  const link = decodeDesign(code);
  if (!link) return null;
  const design = fromLink(link);
  return locks && locks.length === design.colours.length ? { ...design, locks } : design;
}

function presetOf(saved: SavedDesign, key = saved.id): SavedPreset | null {
  const design = designOf(saved.code, saved.locks);
  return design && { key, id: saved.id, name: saved.name, design, savedAt: saved.savedAt };
}

const insertAt = (items: SavedPreset[], at: number, item: SavedPreset) => [...items.slice(0, at), item, ...items.slice(at)];

/** The list as shown: what the server last said, with the changes still on their way laid over it. */
function shown(server: SavedPreset[], pending: Change[]): SavedPreset[] {
  let items = server;
  for (const change of pending) {
    if (change.kind === "save") items = insertAt(items.filter((p) => p.key !== change.key), change.at, change.preset);
    else if (change.kind === "remove") items = items.filter((p) => p.id !== change.id);
    else items = items.map((p) => (p.id === change.id ? { ...p, name: change.name } : p));
  }
  return items;
}

function reducer(state: State, action: Action): State {
  const mine = state.owner === action.owner ? state : { ...EMPTY, owner: action.owner };
  switch (action.type) {
    case "loaded": {
      // Tiles already on screen keep their keys, so nothing redraws or loses the focus.
      const keys = new Map(mine.server.flatMap((p) => (p.id ? [[p.id, p.key] as const] : [])));
      return { ...mine, status: "ready", server: action.items.map((p) => ({ ...p, key: keys.get(p.id!) ?? p.key })) };
    }
    case "failed":
      return mine.status === "ready" ? mine : { ...mine, status: "failed" };
    case "begin":
      return { ...mine, pending: [...mine.pending, action.change] };
    case "settle": {
      const pending = mine.pending.filter((c) => c !== action.change);
      let server = mine.server;
      const { change, kept } = action;
      if (action.ok && change.kind === "save" && kept && !server.some((p) => p.id === kept.id)) server = insertAt(server, Math.min(change.at, server.length), kept);
      if (action.ok && change.kind === "remove") server = server.filter((p) => p.id !== change.id);
      if (action.ok && change.kind === "rename") server = server.map((p) => (p.id === change.id ? { ...p, name: kept?.name ?? change.name } : p));
      return { ...mine, server, pending };
    }
  }
}

export type SavedDesigns = {
  status: SavedStatus;
  items: SavedPreset[];
  /** Saves a design (or, with `back`, puts a removed one back where it was); null when kept, else why not. */
  save: (name: string, design: Design, back?: { preset: SavedPreset; at: number }) => Promise<SaveFailure | null>;
  remove: (item: SavedPreset) => Promise<SaveFailure | null>;
  rename: (item: SavedPreset, name: string) => Promise<SaveFailure | null>;
  retry: () => void;
};

let made = 0;

/** `onMoved`: how many saves this browser made before ticket 09 were moved into the account. */
export function useSavedDesigns(account: ToolsAccount, onMoved: (count: number) => void): SavedDesigns {
  const [state, dispatch] = useReducer(reducer, EMPTY);
  const owner = account.userId;
  const settled = useRef(0); // changes the server has answered: a list read meanwhile may miss them
  const moved = useRef<string | null>(null);
  const movedNotice = useRef(onMoved);
  const ownerNow = useRef(owner); // a list read for an account no longer signed in is dropped
  useEffect(() => {
    movedNotice.current = onMoved;
    ownerNow.current = owner;
  });

  const load = useCallback(async (who: string) => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const before = settled.current;
      const result = await listMyDesigns(TOOL).catch(() => null);
      if (ownerNow.current !== who) return;
      if (!result?.ok) return dispatch({ type: "failed", owner: who });
      if (settled.current !== before) continue; // a change landed while this was read: read again
      dispatch({ type: "loaded", owner: who, items: result.designs.flatMap((d) => presetOf(d) ?? []) });
      return;
    }
  }, []);

  // Saves this browser made before they were kept in the account move into it, oldest first, once per visit.
  const moveBrowserSaves = useCallback(async (who: string) => {
    if (moved.current === who) return;
    moved.current = who;
    const saves = readBrowserSaves();
    if (!saves.length) return;
    const left = [];
    let count = 0;
    for (const item of [...saves].reverse()) {
      const result = await saveMyDesign({ tool: TOOL, name: item.name, code: encodeDesign(item.design), locks: item.design.locks }).catch(() => null);
      if (result?.ok) count++;
      else left.unshift(item);
    }
    keepBrowserSaves(left);
    settled.current++;
    await load(who);
    if (count) movedNotice.current(count);
  }, [load]);

  useEffect(() => {
    if (!owner) return;
    let live = true;
    void load(owner).then(() => {
      if (live) void moveBrowserSaves(owner);
    });
    const onVisible = () => {
      if (document.visibilityState === "visible") void load(owner);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [owner, load, moveBrowserSaves]);

  const change = useCallback(
    async (who: string, next: Change, send: () => Promise<{ ok: true; design?: SavedDesign } | { ok: false; reason: DesignsFailure }>, keyFor?: string) => {
      dispatch({ type: "begin", owner: who, change: next });
      const result = await send().catch(() => ({ ok: false as const, reason: "unavailable" as const }));
      settled.current++;
      const kept = result.ok && result.design ? presetOf(result.design, keyFor ?? result.design.id) : null;
      dispatch({ type: "settle", owner: who, change: next, kept, ok: result.ok });
      return result.ok ? null : result.reason;
    },
    [],
  );

  const save = useCallback<SavedDesigns["save"]>(
    (name, design, back) => {
      if (!owner) return Promise.resolve("signed-out");
      const key = back?.preset.key ?? `new-${++made}`;
      const preset: SavedPreset = back ? { ...back.preset, id: null } : { key, id: null, name, design, savedAt: new Date().toISOString() };
      return change(
        owner,
        { kind: "save", key, preset, at: back?.at ?? 0 },
        () => saveMyDesign({ tool: TOOL, name, code: encodeDesign(design), locks: design.locks, savedAt: back?.preset.savedAt }),
        key,
      );
    },
    [owner, change],
  );

  const remove = useCallback<SavedDesigns["remove"]>(
    (item) => (owner && item.id ? change(owner, { kind: "remove", id: item.id }, () => deleteMyDesign({ tool: TOOL, id: item.id })) : Promise.resolve("missing")),
    [owner, change],
  );

  const rename = useCallback<SavedDesigns["rename"]>(
    (item, name) => (owner && item.id ? change(owner, { kind: "rename", id: item.id, name }, () => renameMyDesign({ tool: TOOL, id: item.id, name }), item.key) : Promise.resolve("missing")),
    [owner, change],
  );

  const retry = useCallback(() => {
    if (owner) void load(owner);
  }, [owner, load]);

  const current = state.owner === owner ? state : null;
  const status: SavedStatus = !account.loaded ? "loading" : !owner ? "signed-out" : (current?.status ?? "loading");
  const items = useMemo(() => (current ? shown(current.server, current.pending) : NONE), [current]);
  return { status, items, save, remove, rename, retry };
}
