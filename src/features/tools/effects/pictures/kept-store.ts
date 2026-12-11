import { type ImageStore, type KeptImage, StoreError } from "./kept";

// Your images in this browser's IndexedDB, which holds files as they are (localStorage holds only short strings).
// Every row read back is checked, as a link is: a row that isn't one of ours is left out. Safari in a private window
// (and WebKit in a test browser) won't store a Blob, and may say it did: the first write is read back, and where it
// isn't there the bytes go in instead, and come back as a Blob.

const DB = "inspora-tools";
const VERSION = 1;
const IMAGES = "effects-images";

const ID = /^[a-z0-9-]{1,40}$/i;
const HASH = /^[0-9a-f]{64}$/;
const isSize = (n: unknown) => typeof n === "number" && Number.isInteger(n) && n > 0 && n <= 65_535;

type Bytes = { readonly type: string; readonly bytes: ArrayBuffer };
const asBytes = async (blob: Blob): Promise<Bytes> => ({ type: blob.type, bytes: await blob.arrayBuffer() });
function asBlob(value: unknown): Blob | null {
  if (value instanceof Blob) return value;
  if (typeof value !== "object" || value === null) return null;
  const v = value as Record<string, unknown>;
  return typeof v.type === "string" && v.bytes instanceof ArrayBuffer ? new Blob([v.bytes], { type: v.type }) : null;
}

function readRow(row: unknown): KeptImage | null {
  if (typeof row !== "object" || row === null) return null;
  const r = row as Record<string, unknown>;
  if (typeof r.id !== "string" || !ID.test(r.id) || typeof r.hash !== "string" || !HASH.test(r.hash)) return null;
  const file = asBlob(r.file);
  const tile = asBlob(r.tile);
  if (!file || !tile || !isSize(r.width) || !isSize(r.height)) return null;
  if (typeof r.added !== "number" || !Number.isFinite(r.added)) return null;
  return { id: r.id, hash: r.hash, file, tile, width: r.width as number, height: r.height as number, added: r.added };
}

/** A failed request as the editor tells it: full storage, or none to have. */
const storeError = (error: DOMException | null | undefined) => new StoreError(error?.name === "QuotaExceededError" ? "full" : "unavailable");

const request = <T,>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(storeError(req.error));
  });

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(DB, VERSION);
    } catch {
      return reject(new StoreError("unavailable")); // storage blocked for the page
    }
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IMAGES)) req.result.createObjectStore(IMAGES, { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(storeError(req.error));
    req.onblocked = () => reject(new StoreError("unavailable"));
  });
}

/** A write is done when its transaction is: a full disk shows up there, not on the request. */
function write(db: IDBDatabase, work: (store: IDBObjectStore) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    let tx: IDBTransaction;
    try {
      tx = db.transaction(IMAGES, "readwrite");
      work(tx.objectStore(IMAGES));
    } catch (error) {
      return reject(storeError(error instanceof DOMException ? error : null));
    }
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(storeError(tx.error));
    tx.onerror = (event) => event.preventDefault(); // the abort that follows says why
  });
}

/** The browser's store for your images, or null where the page has no IndexedDB. */
export function browserImageStore(): ImageStore | null {
  if (typeof indexedDB === "undefined") return null;
  let db: Promise<IDBDatabase> | null = null;
  let blobs: "unknown" | "kept" | "refused" = "unknown";
  const open = () => {
    db ??= openDatabase().then((d) => {
      d.onversionchange = () => {
        d.close();
        db = null;
      };
      return d;
    });
    db.catch(() => (db = null));
    return db;
  };
  return {
    async all() {
      const d = await open();
      const rows = await request(d.transaction(IMAGES, "readonly").objectStore(IMAGES).getAll());
      return rows.map(readRow).filter((r): r is KeptImage => r !== null);
    },
    async put(image) {
      const d = await open();
      if (blobs !== "refused") {
        try {
          await write(d, (store) => store.put(image));
          if (blobs === "kept") return;
          if (readRow(await request(d.transaction(IMAGES, "readonly").objectStore(IMAGES).get(image.id)))) {
            blobs = "kept";
            return;
          }
        } catch (error) {
          if (error instanceof StoreError && error.problem === "full") throw error;
        }
        blobs = "refused";
      }
      const row = { ...image, file: await asBytes(image.file), tile: await asBytes(image.tile) };
      await write(d, (store) => store.put(row));
    },
    async remove(id) {
      await write(await open(), (store) => store.delete(id));
    },
  };
}
