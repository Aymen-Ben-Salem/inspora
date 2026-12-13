"use client";

import { useCallback, useEffect, useMemo, useReducer, useRef } from "react";
import { deleteMyDesign, listMyDesigns, renameMyDesign, saveMyDesign } from "@/features/tools/designs/actions";
import type { DesignsFailure, SavedDesign } from "@/features/tools/designs/service";
import type { ToolSlug } from "@/features/tools/list";
import type { ToolsAccount } from "./tools-account";

// A tool's saved designs, kept in the account. Every change shows at once and is sent to the server; one the server
// refuses goes back as it was. The list is read again when the tab comes back into view (another tab or device may
// have changed it). Saves this browser made before they were kept in the account move into it at the first
// signed-in visit. Each tool brings its own codec: how a design is written for the server and read back.

/** A saved design in the editor. `key` stays the same while it's on screen; `id` is the account's (null until kept). */
export type AccountDesign<D> = { key: string; id: string | null; name: string; design: D; savedAt: string };
export type SavedStatus = "signed-out" | "loading" | "ready" | "failed";
export type SaveFailure = DesignsFailure;

/** How a tool's designs travel: written as a code (and colour locks), and read back from what the account kept. */
export type DesignCodec<D> = {
  write: (design: D) => { code: string; locks?: readonly boolean[] | null };
  read: (saved: SavedDesign) => D | null;
};

/** The designs a tool saved in this browser before they were kept in the account, newest first, and how to keep the rest. */
export type BrowserSaves<D, Item extends { name: string; design: D } = { name: string; design: D }> = {
  read: () => readonly Item[];
  keep: (remaining: Item[]) => void;
};

type Change<D> =
  | { kind: "save"; key: string; preset: AccountDesign<D>; at: number }
  | { kind: "remove"; id: string }
  | { kind: "rename"; id: string; name: string };

type State<D> = { owner: string | null; status: "loading" | "ready" | "failed"; server: AccountDesign<D>[]; pending: Change<D>[] };
type Action<D> =
  | { type: "loaded"; owner: string; items: AccountDesign<D>[] }
  | { type: "failed"; owner: string }
  | { type: "begin"; owner: string; change: Change<D> }
  | { type: "settle"; owner: string; change: Change<D>; kept: AccountDesign<D> | null; ok: boolean };

const NONE: never[] = [];
const EMPTY: State<never> = { owner: null, status: "loading", server: [], pending: [] };

const insertAt = <T,>(items: T[], at: number, item: T) => [...items.slice(0, at), item, ...items.slice(at)];

/** The list as shown: what the server last said, with the changes still on their way laid over it. */
function shown<D>(server: AccountDesign<D>[], pending: Change<D>[]): AccountDesign<D>[] {
  let items = server;
  for (const change of pending) {
    if (change.kind === "save") items = insertAt(items.filter((p) => p.key !== change.key), change.at, change.preset);
    else if (change.kind === "remove") items = items.filter((p) => p.id !== change.id);
    else items = items.map((p) => (p.id === change.id ? { ...p, name: change.name } : p));
  }
  return items;
}

function reducer<D>(state: State<D>, action: Action<D>): State<D> {
  const mine: State<D> = state.owner === action.owner ? state : { ...EMPTY, owner: action.owner };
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

export type AccountDesigns<D> = {
  status: SavedStatus;
  items: AccountDesign<D>[];
  /** Saves a design (or, with `back`, puts a removed one back where it was); null when kept, else why not. */
  save: (name: string, design: D, back?: { preset: AccountDesign<D>; at: number }) => Promise<SaveFailure | null>;
  remove: (item: AccountDesign<D>) => Promise<SaveFailure | null>;
  rename: (item: AccountDesign<D>, name: string) => Promise<SaveFailure | null>;
  retry: () => void;
};

let made = 0;

/**
 * The tool's saved designs. `codec`, `browserSaves` and the tool are fixed for the page's life (module constants).
 * `onMoved`: how many saves this browser made before they were kept in the account were moved into it.
 */
export function useAccountDesigns<D, Item extends { name: string; design: D }>(
  tool: ToolSlug,
  account: ToolsAccount,
  codec: DesignCodec<D>,
  browserSaves: BrowserSaves<D, Item>,
  onMoved: (count: number) => void,
): AccountDesigns<D> {
  const [state, dispatch] = useReducer(reducer<D>, EMPTY as State<D>);
  const owner = account.userId;
  const settled = useRef(0); // changes the server has answered: a list read meanwhile may miss them
  const moved = useRef<string | null>(null);
  const movedNotice = useRef(onMoved);
  const ownerNow = useRef(owner); // a list read for an account no longer signed in is dropped
  useEffect(() => {
    movedNotice.current = onMoved;
    ownerNow.current = owner;
  });

  const presetOf = useCallback((saved: SavedDesign, key = saved.id): AccountDesign<D> | null => {
    const design = codec.read(saved);
    return design && { key, id: saved.id, name: saved.name, design, savedAt: saved.savedAt };
  }, [codec]);

  const load = useCallback(async (who: string) => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const before = settled.current;
      const result = await listMyDesigns(tool).catch(() => null);
      if (ownerNow.current !== who) return;
      if (!result?.ok) return dispatch({ type: "failed", owner: who });
      if (settled.current !== before) continue; // a change landed while this was read: read again
      dispatch({ type: "loaded", owner: who, items: result.designs.flatMap((d) => presetOf(d) ?? []) });
      return;
    }
  }, [tool, presetOf]);

  // Saves this browser made before they were kept in the account move into it, oldest first, once per visit.
  const moveBrowserSaves = useCallback(async (who: string) => {
    if (moved.current === who) return;
    moved.current = who;
    const saves = browserSaves.read();
    if (!saves.length) return;
    const left: Item[] = [];
    let count = 0;
    for (const item of [...saves].reverse()) {
      const result = await saveMyDesign({ tool, name: item.name, ...codec.write(item.design) }).catch(() => null);
      if (result?.ok) count++;
      else left.unshift(item);
    }
    browserSaves.keep(left);
    settled.current++;
    await load(who);
    if (count) movedNotice.current(count);
  }, [tool, codec, browserSaves, load]);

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
    async (who: string, next: Change<D>, send: () => Promise<{ ok: true; design?: SavedDesign } | { ok: false; reason: DesignsFailure }>, keyFor?: string) => {
      dispatch({ type: "begin", owner: who, change: next });
      const result = await send().catch(() => ({ ok: false as const, reason: "unavailable" as const }));
      settled.current++;
      const kept = result.ok && result.design ? presetOf(result.design, keyFor ?? result.design.id) : null;
      dispatch({ type: "settle", owner: who, change: next, kept, ok: result.ok });
      return result.ok ? null : result.reason;
    },
    [presetOf],
  );

  const save = useCallback<AccountDesigns<D>["save"]>(
    (name, design, back) => {
      if (!owner) return Promise.resolve("signed-out");
      const key = back?.preset.key ?? `new-${++made}`;
      const preset: AccountDesign<D> = back ? { ...back.preset, id: null } : { key, id: null, name, design, savedAt: new Date().toISOString() };
      return change(
        owner,
        { kind: "save", key, preset, at: back?.at ?? 0 },
        () => saveMyDesign({ tool, name, ...codec.write(design), savedAt: back?.preset.savedAt }),
        key,
      );
    },
    [owner, tool, codec, change],
  );

  const remove = useCallback<AccountDesigns<D>["remove"]>(
    (item) => (owner && item.id ? change(owner, { kind: "remove", id: item.id }, () => deleteMyDesign({ tool, id: item.id })) : Promise.resolve("missing")),
    [owner, tool, change],
  );

  const rename = useCallback<AccountDesigns<D>["rename"]>(
    (item, name) => (owner && item.id ? change(owner, { kind: "rename", id: item.id, name }, () => renameMyDesign({ tool, id: item.id, name }), item.key) : Promise.resolve("missing")),
    [owner, tool, change],
  );

  const retry = useCallback(() => {
    if (owner) void load(owner);
  }, [owner, load]);

  const current = state.owner === owner ? state : null;
  const status: SavedStatus = !account.loaded ? "loading" : !owner ? "signed-out" : (current?.status ?? "loading");
  const items = useMemo(() => (current ? shown(current.server, current.pending) : (NONE as AccountDesign<D>[])), [current]);
  return { status, items, save, remove, rename, retry };
}
