"use client";

import { type CodeDesign, decodeDesign, encodeDesign } from "@/features/tools/effects/code/link";
import { CENTRED, type Design, type Framing, clampFraming } from "@/features/tools/effects/design";
import { OPENING_IMAGE } from "@/features/tools/effects/library";
import { layerName } from "@/features/tools/effects/presets";
import { ID, isObject, num } from "@/features/tools/effects/read";
import { readDesign } from "@/features/tools/effects/stored";
import { forgetKept, keep, readKept } from "../browser-storage";
import type { ToolsAccount } from "../tools-account";
import { type AccountDesign, type AccountDesigns, type BrowserSaves, type DesignCodec, useAccountDesigns } from "../use-account-designs";

// How Image Effects keeps a design outside the page: as its code (code/link.ts) in a link, the account and this
// browser's draft. A code never names a picture of your own; this browser alone remembers which of yours a design
// was made on (the picture notes below), so it comes back with the design here, and nowhere else.

/** The editor's own address; a short link (/s/<id>) is the editor too, opened on that link's design. */
export const TOOL_PATH = "/tools/effects";

/** A design read from a code: on its library picture, or, made on someone's own, on the opening picture. */
export type OpenedCode = { design: Design; own: boolean };

/** A code's design as the editor opens it. A design made on a picture of someone's own shows on the opening picture. */
export function openCode(code: string | null | undefined): OpenedCode | null {
  const read = code ? decodeDesign(code) : null;
  if (!read) return null;
  return read.picture.kind === "own" ? { design: { ...read, picture: { kind: "library", id: OPENING_IMAGE } }, own: true } : { design: read as Design, own: false };
}

/** What a saved design or a link compares by: what its layers and text draw, not its picture, framing, ids or credits. */
export function designKey(design: Design | CodeDesign): string {
  return encodeDesign({ ...design, picture: { kind: "own" }, layers: design.layers.map((layer) => ({ ...layer, preset: null, palette: null })) });
}

/** A saved design is named after its top layer, as layerName says: "Blueprint", "Halftone", "Halftone 2". */
export function savedName(design: Pick<Design, "layers">, saved: readonly { name: string }[]) {
  const top = design.layers.at(-1);
  const base = top ? layerName(top) : "No effect";
  const taken = new Set(saved.map((s) => s.name));
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

/** The address goes back to the editor's own, with no design in it (a link's #code or a short link's /s/<id>). */
export function clearAddressDesign() {
  const { pathname, search, hash } = window.location;
  if (pathname === TOOL_PATH && !hash) return;
  window.history.replaceState(window.history.state, "", TOOL_PATH + search);
}

// ---------- the picture notes: which of your pictures a design was made on, kept in this browser only ----------

/** A framing kept in this browser, read as strictly as a code's. */
function readFraming(value: unknown): Framing {
  const framing = isObject(value) ? value : {};
  return clampFraming({ x: num(framing.x, -1, 1, 0), y: num(framing.y, -1, 1, 0), zoom: num(framing.zoom, 1, 4, 1) });
}

const NOTES_KEY = "inspora.effects.picture-notes.v1";
const MOST_NOTES = 300;
type Note = { picture: string; framing: Framing };

/** A short, fixed name for a code (cyrb53): the notes are found by it, without keeping whole codes. */
function codeName(code: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < code.length; i++) {
    const c = code.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

function readNotes(): [string, Note][] {
  try {
    const raw: unknown = JSON.parse(readKept(NOTES_KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw.slice(0, MOST_NOTES).flatMap((entry) => {
      if (!Array.isArray(entry) || typeof entry[0] !== "string" || !/^[0-9a-z]{1,16}$/.test(entry[0]) || typeof entry[1] !== "string" || !ID.test(entry[1])) return [];
      return [[entry[0], { picture: entry[1], framing: readFraming(entry[2]) }]];
    });
  } catch {
    return [];
  }
}

/** Notes, in this browser, that a design (by its code) was made on one of your pictures, framed so. Newest first. */
function notePicture(code: string, note: Note) {
  const name = codeName(code);
  const notes = [[name, note] as const, ...readNotes().filter(([n]) => n !== name)].slice(0, MOST_NOTES);
  keep(NOTES_KEY, JSON.stringify(notes.map(([n, { picture, framing }]) => [n, picture, framing])));
}

/** The picture of yours a design (by its code) was made on in this browser, if it noted one. */
function notedPicture(code: string): Note | null {
  const name = codeName(code);
  return readNotes().find(([n]) => n === name)?.[1] ?? null;
}

/**
 * A design's code, for a link, the account or this browser. On a picture of yours, this browser notes which, and how
 * it was framed: the code says only that it was yours.
 */
export function storeCode(design: Design): string {
  const code = encodeDesign(design);
  if (design.picture.kind === "own" && design.picture.id) notePicture(code, { picture: design.picture.id, framing: design.framing });
  return code;
}

/**
 * A stored code's design: on its library picture; or, made on a picture of yours, on the one this browser noted,
 * framed as it was. With no note, its picture is a picture of yours this browser doesn't have (an empty id), which
 * the editor shows as the opening picture.
 */
export function restoreCode(code: string): Design | null {
  const read = decodeDesign(code);
  if (!read) return null;
  if (read.picture.kind === "library") return read as Design;
  const note = notedPicture(code);
  return { ...read, picture: { kind: "own", id: note?.picture ?? "" }, framing: note?.framing ?? CENTRED };
}

// ---------- the draft: the working design, so a reload (or a phone reloading a background tab) opens where you were ----------

const DRAFT_KEY = "inspora.effects.draft.v2";
/** Before ticket 17 the draft was the design as JSON. */
const OLD_DRAFT_KEY = "inspora.effects.draft.v1";

/** The draft: the design's code and, on a picture of yours, which one and its framing (this browser's own). */
export function keepDraft(design: Design) {
  const own = design.picture.kind === "own" ? { picture: design.picture.id, framing: design.framing } : {};
  keep(DRAFT_KEY, JSON.stringify({ code: encodeDesign(design), ...own }));
  forgetKept(OLD_DRAFT_KEY);
}

/**
 * The draft, or before ticket 17 the design as JSON (read as strictly), or nothing. `ownImages` are yours still here:
 * one made on a picture of yours this browser no longer has opens on the opening picture, centred, and says it's lost.
 */
export function readDraft(ownImages: readonly string[]): { design: Design; lost: boolean } | null {
  const design = readNewDraft() ?? readOldDraft(ownImages);
  if (!design) return null;
  if (design.picture.kind === "own" && !ownImages.includes(design.picture.id)) return { design: { ...design, picture: { kind: "library", id: OPENING_IMAGE }, framing: CENTRED }, lost: true };
  return { design, lost: false };
}

function readNewDraft(): Design | null {
  try {
    const raw: unknown = JSON.parse(readKept(DRAFT_KEY) ?? "null");
    if (!isObject(raw)) return null;
    const read = decodeDesign(raw.code);
    if (!read || read.picture.kind === "library") return read as Design | null;
    const picture = typeof raw.picture === "string" && ID.test(raw.picture) ? raw.picture : "";
    return { ...read, picture: { kind: "own", id: picture }, framing: readFraming(raw.framing) };
  } catch {
    return null;
  }
}

function readOldDraft(ownImages: readonly string[]): Design | null {
  let raw: unknown = null;
  try {
    raw = JSON.parse(readKept(OLD_DRAFT_KEY) ?? "null");
  } catch {
    return null;
  }
  if (!isObject(raw)) return null;
  const kept = readDesign(raw, ownImages);
  if (kept) return kept;
  // made on a picture of yours this browser no longer has
  const elsewhere = readDesign({ ...raw, picture: { kind: "library", id: OPENING_IMAGE } });
  return elsewhere && { ...elsewhere, picture: { kind: "own", id: "" } };
}

// ---------- a save asked for while signed out: held through sign-in (this tab only), then made ----------

const HELD_KEY = "inspora.tools.effects.saveAfterSignIn";
const HELD_FOR_MS = 30 * 60 * 1000;

export function holdSaveForSignIn(design: Design) {
  try {
    sessionStorage.setItem(HELD_KEY, JSON.stringify({ code: storeCode(design), at: Date.now() }));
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
    const held: unknown = JSON.parse(raw);
    return isObject(held) && typeof held.code === "string" && typeof held.at === "number" && Date.now() - held.at < HELD_FOR_MS ? restoreCode(held.code) : null;
  } catch {
    return null;
  }
}

// ---------- saved designs, in the account ----------

export type SavedDesign = AccountDesign<Design>;
export type SavedDesigns = AccountDesigns<Design>;

const CODEC: DesignCodec<Design> = {
  write: (design) => ({ code: storeCode(design) }),
  read: (saved) => restoreCode(saved.code),
};

// The mockup's saved designs, kept in this browser as JSON before ticket 17: they move into the account at the first
// signed-in visit, and then leave the browser.
const MOCKUP_SAVES_KEY = "inspora.effects.saved.v1";
type MockupSave = { name: string; design: Design };
let mockupCache: MockupSave[] | undefined;

function readMockupSaves(): MockupSave[] {
  if (mockupCache) return mockupCache;
  try {
    const raw: unknown = JSON.parse(readKept(MOCKUP_SAVES_KEY) ?? "[]");
    mockupCache = (Array.isArray(raw) ? raw : []).slice(0, 200).flatMap((entry) => {
      if (!isObject(entry) || typeof entry.name !== "string") return [];
      // one made on a picture of yours keeps it (read with every id it could name), else goes on the opening picture
      const picture = isObject(entry.design) && isObject(entry.design.picture) ? entry.design.picture : {};
      const design = readDesign(entry.design, typeof picture.id === "string" ? [picture.id] : []) ?? readDesign(isObject(entry.design) ? { ...entry.design, picture: { kind: "library", id: OPENING_IMAGE } } : null);
      return design ? [{ name: [...entry.name].slice(0, 60).join("").trim() || savedName(design, []), design }] : [];
    });
  } catch {
    mockupCache = [];
  }
  return mockupCache;
}

const MOCKUP_SAVES: BrowserSaves<Design, MockupSave> = {
  read: readMockupSaves,
  keep(remaining) {
    mockupCache = remaining;
    if (remaining.length) keep(MOCKUP_SAVES_KEY, JSON.stringify(remaining));
    else forgetKept(MOCKUP_SAVES_KEY);
  },
};

/** How many designs the mockup saved in this browser, still to move into an account. */
export const mockupSaveCount = () => readMockupSaves().length;

/** Your saved designs, kept in the account; `onMoved` hears how many of the mockup's moved into it. */
export function useSavedDesigns(account: ToolsAccount, onMoved: (count: number) => void): SavedDesigns {
  return useAccountDesigns("effects", account, CODEC, MOCKUP_SAVES, onMoved);
}
