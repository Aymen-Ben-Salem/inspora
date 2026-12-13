"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PictureProblem } from "@/features/tools/effects/engine/picture";
import { createIntake, type IntakeClient } from "@/features/tools/effects/pictures/intake-client";
import { createKept, type Kept, type KeptImage, type StoreProblem } from "@/features/tools/effects/pictures/kept";
import { browserImageStore } from "@/features/tools/effects/pictures/kept-store";
import type { OwnImage } from "./pictures";

// Your images in the editor: read from this browser when the editor opens, added by picking, dropping or pasting
// (checked and decoded off the page), and removed one by one. The page shows each by an address of its own (an object
// URL), let go when it leaves.

/** How long the editor waits for what this browser kept before opening without it. */
const OPEN_MS = 3000;

/** An id for one of your images: random, so it says nothing about the picture or when it came in. */
const ownId = () => `i${Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("")}`;

export type AddOutcome =
  | {
      readonly ok: true;
      readonly image: OwnImage;
      readonly duplicate: boolean;
      /** The size the tool works on, when the picture was larger than this device takes. */
      readonly scaled: { readonly width: number; readonly height: number } | null;
      /** Why it lasts for this visit only, when it does. */
      readonly problem: StoreProblem | null;
    }
  | { readonly ok: false; readonly problem: PictureProblem };

/** The picture types the intake takes, as a Blob's type. */
const PICTURE_TYPE = /^image\/(png|jpeg|webp|gif|avif)$/;

/**
 * A kept picture with a type it can be shown by: a picture kept before its type came from its bytes, under some other
 * type a file claimed, is given none of its own (an image element still reads it; a page can't open it as a document).
 */
const asPicture = (file: Blob) => (PICTURE_TYPE.test(file.type) ? file : new Blob([file], { type: "application/octet-stream" }));

function withUrls(image: KeptImage): OwnImage {
  const file = asPicture(image.file);
  return { id: image.id, file, url: URL.createObjectURL(file), tile: image.tile, tileUrl: URL.createObjectURL(image.tile), w: image.width, h: image.height };
}

function letGo(image: OwnImage) {
  URL.revokeObjectURL(image.url);
  URL.revokeObjectURL(image.tileUrl);
}

/**
 * `opened` turns true once what this browser kept has been read (the editor then opens its draft, which may be on one
 * of them), or once the editor stops waiting for it: `late` says so.
 */
export function useOwnImages() {
  const [own, setOwn] = useState<OwnImage[]>([]);
  const [opened, setOpened] = useState(false);
  const [late, setLate] = useState(false);
  // how many pictures are on their way in
  const [adding, setAdding] = useState(0);
  const kept = useRef<Kept | null>(null);
  // where an add goes: settled once the store answers, or the editor stops waiting for it
  const ready = useRef<Promise<Kept> | null>(null);
  const alive = useRef(false);
  const tried = useRef(false);
  const intake = useRef<IntakeClient | null>(null);
  // the addresses made on this page, by picture: kept until it is removed, or the editor goes
  const live = useRef(new Map<string, OwnImage>());

  const sync = useCallback(() => {
    // an add that finishes after the editor has gone makes no addresses nobody would let go
    if (!alive.current) return;
    const list = kept.current?.list() ?? [];
    const next = list.map((image) => {
      let made = live.current.get(image.id);
      if (!made) live.current.set(image.id, (made = withUrls(image)));
      return made;
    });
    for (const [id, image] of live.current) {
      if (list.some((i) => i.id === id)) continue;
      letGo(image);
      live.current.delete(id);
    }
    setOwn(next);
  }, []);

  useEffect(() => {
    let current = true;
    let waited = false;
    alive.current = true;
    const opening = createKept(browserImageStore(), { newId: ownId });
    let settle: (store: Kept) => void = () => {};
    ready.current = new Promise<Kept>((resolve) => (settle = resolve));
    // A browser whose storage never answers (seen in old Safari) doesn't hold the editor up: past OPEN_MS, pictures
    // are kept for this visit only, unless the storage answers before one is added.
    const wait = setTimeout(() => {
      if (!current) return;
      waited = true;
      const visit = createKept(null, { newId: ownId });
      kept.current = visit;
      settle(visit);
      setLate(true);
      setOpened(true);
    }, OPEN_MS);
    void opening.open().then(() => {
      clearTimeout(wait);
      if (!current || (waited && tried.current)) return;
      kept.current = opening;
      ready.current = Promise.resolve(opening);
      settle(opening);
      sync();
      setOpened(true);
    });
    const made = live.current;
    return () => {
      current = false;
      alive.current = false;
      clearTimeout(wait);
      intake.current?.dispose();
      intake.current = null;
      for (const image of made.values()) letGo(image);
      made.clear();
    };
  }, [sync]);

  const add = useCallback(async (file: Blob): Promise<AddOutcome | null> => {
    if (!ready.current) return null;
    tried.current = true;
    // the bytes alone: a File would keep its name in this browser's storage, and its claimed type means nothing
    const bytes = new Blob([file]);
    setAdding((n) => n + 1);
    try {
      intake.current ??= createIntake();
      const taken = await intake.current.take(bytes);
      if (!taken.ok) return taken;
      const store = await ready.current;
      // kept with the type the intake read from its bytes, not the one the file claimed
      const picture = new Blob([bytes], { type: `image/${taken.type}` });
      const added = await store.add({ hash: taken.hash, file: picture, tile: taken.tile, width: taken.width, height: taken.height });
      sync();
      const image = live.current.get(added.image.id);
      if (!image) return null;
      return { ok: true, image, duplicate: added.duplicate, scaled: taken.scaled ? taken.used : null, problem: added.problem };
    } finally {
      setAdding((n) => n - 1);
    }
  }, [sync]);

  const remove = useCallback(async (id: string) => {
    await kept.current?.remove(id);
    sync();
  }, [sync]);

  return { own, opened, late, adding: adding > 0, add, remove };
}
