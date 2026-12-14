import type { TextBlock } from "../design";
import { FONT_FALLBACK as FALLBACK, fontById, fontFileFor, fontUrl, type TextFont } from "../text/fonts";

// The text blocks' fonts in the engine's worker. A worker starts with no web fonts and can't see the page's, so it
// loads each file itself (FontFace and the worker's own font set, ticket 03), the first time a block needs it: only
// the file for the block's weight, from the media storage's address and the table's key, never an address taken
// from a design. Each family goes in under a name of its own, so a copy installed on the device never stands in.
// The worker fetches the file's bytes itself and makes the face from them: Safari on an iPhone doesn't load a face
// from an address on another origin inside a worker (the user's iPhone, 2026-12-14: no text font ever landed there),
// while a fetch from the worker reaches the media storage, as the pictures' does.
//
// A render waits a while for the files it needs. A file that is late or fails leaves its blocks in the device's own
// fonts, and the render says which families are missing; a late file that lands afterwards says so (onLanded), so
// the design is drawn again; a failed one is asked for again after a rest. Characters a family lacks (other
// scripts) come from the device's fonts too.

/** The name a family's file goes in under (the exported script loads its files under the same). */
export const faceName = (fontId: string) => `Inspora Text ${fontId}`;

/** The CSS family list a block is set in: its family's own name in the worker, then the device's fonts. */
export const familyOf = (font: TextFont) => `"${faceName(font.id)}", ${FALLBACK[font.group]}`;

/**
 * How long a render waits for the files it needs: a family's file is 10 to 75 KB, so on most connections it is in by
 * then; on a slow one the stage doesn't stall, it shows a stand-in and draws again when the file lands.
 */
const WAIT_MS = 1500;
/** How long a file that failed rests before it is asked for again (offline, it would be asked for at every render). */
const REST_MS = 15_000;

type Load = { state: "loading" | "ready" | "failed"; done: Promise<void>; failedAt: number; missed: boolean };

export type TextFonts = {
  /**
   * Loads the files these blocks need and waits for them a while (`wait` ms, the stage's 1.5 s unless given): resolves
   * with the ids of the families not in yet.
   */
  ready(blocks: readonly TextBlock[], wait?: number): Promise<string[]>;
  /** Called when a file a render drew without has landed since. */
  onLanded(listener: () => void): void;
};

function fontSet(): FontFaceSet | null {
  if (typeof document !== "undefined") return document.fonts;
  return (globalThis as { fonts?: FontFaceSet }).fonts ?? null;
}

/** The text fonts, loaded from under `base`, the media storage's address ("" where there is none: the device's fonts). */
export function createTextFonts(base: string, options: { wait?: number; rest?: number } = {}): TextFonts {
  const wait = options.wait ?? WAIT_MS, rest = options.rest ?? REST_MS;
  const loads = new Map<string, Load>();
  const listeners = new Set<() => void>();

  function start(font: TextFont, key: string, weight: string): Load {
    const load: Load = { state: "loading", done: Promise.resolve(), failedAt: 0, missed: false };
    const face = fetch(fontUrl(base, key), { mode: "cors", credentials: "omit" })
      .then((answer) => (answer.ok ? answer.arrayBuffer() : Promise.reject(new Error(String(answer.status)))))
      .then((bytes) => new FontFace(faceName(font.id), bytes, { weight }).load());
    load.done = face.then(
      (loaded) => {
        fontSet()?.add(loaded);
        load.state = "ready";
        if (load.missed) for (const listener of listeners) listener();
      },
      () => {
        load.state = "failed";
        load.failedAt = Date.now();
      },
    );
    return load;
  }

  return {
    async ready(blocks, waitFor = wait) {
      const can = Boolean(base) && typeof FontFace !== "undefined" && typeof fetch === "function" && fontSet() !== null;
      const needed = new Map<string, { font: TextFont; load: Load | null }>();
      for (const block of blocks) {
        const font = fontById(block.font);
        if (!font || !block.text.trim()) continue;
        const file = fontFileFor(font, block.weight);
        if (needed.has(file.key)) continue;
        let load = loads.get(file.key) ?? null;
        if (can && (!load || (load.state === "failed" && Date.now() - load.failedAt > rest))) loads.set(file.key, (load = start(font, file.key, file.weight)));
        needed.set(file.key, { font, load: can ? load : null });
      }
      const waiting = [...needed.values()].filter((n) => n.load?.state === "loading").map((n) => n.load!.done);
      if (waiting.length) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([Promise.all(waiting), new Promise<void>((resolve) => (timer = setTimeout(resolve, waitFor)))]);
        clearTimeout(timer);
      }
      const missing = new Set<string>();
      for (const { font, load } of needed.values()) {
        if (load?.state === "ready") continue;
        if (load?.state === "loading") load.missed = true;
        missing.add(font.id);
      }
      return [...missing];
    },
    onLanded: (listener) => void listeners.add(listener),
  };
}
