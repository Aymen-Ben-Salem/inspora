// Your images, kept in this browser so a reload doesn't lose them (the spec: the last 12, each removable; the same
// picture added twice is kept once). Only this device holds them: the file, its tile, its size and a fingerprint to
// know it again. Each has an id of its own that says nothing about the picture, so a design that names it carries
// nothing of the picture. No file name is kept.
//
// The store is passed in (IndexedDB in the browser, see kept-store.ts); where it is full or missing, pictures are kept
// for this visit only and the caller is told why.

export const MAX_KEPT = 12;

export type KeptImage = {
  readonly id: string;
  /** SHA-256 of the file, to know the same picture added twice. Stays on this device. */
  readonly hash: string;
  readonly file: Blob;
  readonly tile: Blob;
  /** The picture as seen, turned as its file says. */
  readonly width: number;
  readonly height: number;
  /** When it was added, or added again: the newest comes first. */
  readonly added: number;
};

export type NewImage = Omit<KeptImage, "id" | "added">;

/** Why the browser keeps nothing more: its storage is full, or it gives the page none. */
export type StoreProblem = "full" | "unavailable";

export class StoreError extends Error {
  constructor(readonly problem: StoreProblem) {
    super(problem === "full" ? "This browser’s storage is full." : "This browser keeps no pictures for this page.");
  }
}

export type ImageStore = {
  all(): Promise<KeptImage[]>;
  put(image: KeptImage): Promise<void>;
  remove(id: string): Promise<void>;
};

export type Added = {
  readonly image: KeptImage;
  /** It was already kept: it moved to the front. */
  readonly duplicate: boolean;
  /** It will still be here after a reload. */
  readonly stored: boolean;
  readonly problem: StoreProblem | null;
  /** Older pictures let go to keep the last 12. */
  readonly dropped: readonly KeptImage[];
};

export type Kept = {
  /** Reads what the browser kept. */
  open(): Promise<{ problem: StoreProblem | null }>;
  /** Newest first. */
  list(): readonly KeptImage[];
  add(image: NewImage): Promise<Added>;
  remove(id: string): Promise<void>;
};

const problemOf = (error: unknown): StoreProblem => (error instanceof StoreError ? error.problem : "unavailable");
const newestFirst = (a: KeptImage, b: KeptImage) => b.added - a.added;

export function createKept(store: ImageStore | null, { max = MAX_KEPT, now = Date.now, newId }: { max?: number; now?: () => number; newId: () => string }): Kept {
  let images: KeptImage[] = [];
  let unavailable = store === null;
  // one change at a time, so two quick adds can't both find room for a 12th
  let turn: Promise<unknown> = Promise.resolve();
  const inTurn = <T,>(work: () => Promise<T>): Promise<T> => {
    const next = turn.then(work);
    turn = next.catch(() => undefined);
    return next;
  };
  const forget = (id: string) => (store && !unavailable ? store.remove(id).catch(() => undefined) : Promise.resolve());

  return {
    open: () =>
      inTurn(async () => {
        if (!store) return { problem: "unavailable" as const };
        try {
          const all = (await store.all()).sort(newestFirst);
          images = all.slice(0, max);
          await Promise.all(all.slice(max).map((image) => forget(image.id)));
          return { problem: null };
        } catch (error) {
          unavailable = true;
          return { problem: problemOf(error) };
        }
      }),
    list: () => images,
    add: (image) =>
      inTurn(async (): Promise<Added> => {
        const known = images.find((i) => i.hash === image.hash);
        const next: KeptImage = known ? { ...known, added: now() } : { ...image, id: newId(), added: now() };
        const dropped = known ? [] : images.slice(max - 1);
        images = [next, ...images.filter((i) => i.id !== next.id)].slice(0, max);
        if (!store || unavailable) return { image: next, duplicate: Boolean(known), stored: false, problem: "unavailable", dropped };
        try {
          await store.put(next);
          // the oldest goes only once the newest is safely in: a full store loses none of what it held
          await Promise.all(dropped.map((i) => forget(i.id)));
          return { image: next, duplicate: Boolean(known), stored: true, problem: null, dropped };
        } catch (error) {
          return { image: next, duplicate: Boolean(known), stored: false, problem: problemOf(error), dropped };
        }
      }),
    remove: (id) =>
      inTurn(async () => {
        if (!images.some((i) => i.id === id)) return;
        images = images.filter((i) => i.id !== id);
        await forget(id);
      }),
  };
}
