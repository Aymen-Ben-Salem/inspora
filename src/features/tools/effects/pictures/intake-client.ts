import { deviceHints } from "../engine/client";
import { type DeviceHints, fitWithin } from "../engine/limits";
import { type Intake, TILE_QUALITY, TILE_SIDE, paintTile } from "./intake";
import type { FromIntake, IntakeTile, ToIntake } from "./intake-worker";

// Your file taken in off the page: the intake worker checks it, reads its size and decodes its tile, so a large photo
// never holds up the page. The worker starts with the first file and stays for the next.

export type IntakeClient = {
  /** The file checked on this device, with its tile as a JPEG. */
  take(file: Blob): Promise<Intake<Blob>>;
  dispose(): void;
};

const LOST = "This picture couldn’t be opened, perhaps for lack of memory. Try a smaller copy, or close other tabs.";

/** A tile the worker couldn't encode (no OffscreenCanvas there), made into a JPEG here: a small picture, quickly. */
async function encodeTile(tile: IntakeTile): Promise<Blob | null> {
  if (tile instanceof Blob) return tile;
  try {
    const size = fitWithin(tile.width, tile.height, TILE_SIDE);
    const canvas = document.createElement("canvas");
    Object.assign(canvas, size);
    const context = canvas.getContext("2d");
    if (!context) return null;
    paintTile(context, tile, size);
    return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", TILE_QUALITY));
  } finally {
    tile.close();
  }
}

export function createIntake(
  spawn: () => Worker = () => new Worker(new URL("./intake-worker.ts", import.meta.url), { type: "module", name: "image-effects-intake" }),
  hints: DeviceHints = deviceHints(),
): IntakeClient {
  let worker: Worker | null = null;
  let next = 0;
  const waiting = new Map<number, (result: Intake<IntakeTile>) => void>();
  const fail = (message: string) => {
    for (const [, resolve] of waiting) resolve({ ok: false, problem: { code: "broken", message } });
    waiting.clear();
  };
  const start = () => {
    if (worker) return worker;
    const started = spawn();
    started.onmessage = ({ data }: MessageEvent<FromIntake>) => {
      waiting.get(data.id)?.(data.result);
      waiting.delete(data.id);
    };
    // the worker ended (out of memory on a phone, say): what it held fails, and the next file starts a new one
    started.onerror = (event) => {
      event.preventDefault();
      started.terminate();
      if (worker === started) worker = null;
      fail(LOST);
    };
    worker = started;
    return started;
  };
  return {
    async take(file) {
      const id = ++next;
      const result = await new Promise<Intake<IntakeTile>>((resolve) => {
        waiting.set(id, resolve);
        start().postMessage({ id, file, hints } satisfies ToIntake);
      });
      if (!result.ok) return result;
      const tile = await encodeTile(result.tile);
      return tile ? { ...result, tile } : { ok: false, problem: { code: "broken", message: LOST } };
    },
    dispose() {
      worker?.terminate();
      worker = null;
      fail("Closed.");
    },
  };
}
