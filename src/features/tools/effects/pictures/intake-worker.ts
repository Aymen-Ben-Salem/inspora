import { deviceClass, type DeviceHints, fitWithin, limitsFor } from "../engine/limits";
import { BROKEN } from "../engine/picture";
import { type Decoded, type Intake, TILE_QUALITY, TILE_SIDE, paintTile, takeIn } from "./intake";

// The intake's worker: your file in, checked and decoded off the page, its tile and facts out. Nothing it is given
// leaves the device: it has no network code, and its errors carry no file name or bytes. Started by intake-client.ts.

export type IntakeTile = Blob | ImageBitmap;
export type ToIntake = { readonly id: number; readonly file: Blob; readonly hints: DeviceHints };
export type FromIntake = { readonly id: number; readonly result: Intake<IntakeTile> };

// typed by hand: the webworker lib would change the DOM types of every other file in the program
type WorkerScope = { postMessage(message: unknown, transfer?: Transferable[]): void; onmessage: ((event: MessageEvent<ToIntake>) => void) | null };
const scope = self as unknown as WorkerScope;

/** The first frame, turned as the file says, scaled on the way in; then its tile, on white, as a JPEG where the worker can draw. */
async function decode(file: Blob, width: number): Promise<Decoded<IntakeTile> | null> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image", resizeWidth: Math.max(1, width), resizeQuality: "high" });
  } catch {
    return null;
  }
  const size = fitWithin(bitmap.width, bitmap.height, TILE_SIDE);
  const seen = { width: bitmap.width, height: bitmap.height };
  if (typeof OffscreenCanvas === "undefined") {
    // WebKit on Windows draws nothing off the page: the page makes the JPEG from this small bitmap
    if (size.width === bitmap.width && size.height === bitmap.height) return { ...seen, tile: bitmap };
    const small = await createImageBitmap(bitmap, { resizeWidth: size.width, resizeHeight: size.height, resizeQuality: "high" });
    bitmap.close();
    return { ...seen, tile: small };
  }
  try {
    const canvas = new OffscreenCanvas(size.width, size.height);
    const context = canvas.getContext("2d");
    if (!context) return { ...seen, tile: bitmap };
    paintTile(context, bitmap, size);
    const tile = await canvas.convertToBlob({ type: "image/jpeg", quality: TILE_QUALITY });
    bitmap.close();
    return { ...seen, tile };
  } catch {
    // the page makes the JPEG instead
    return { ...seen, tile: bitmap };
  }
}

scope.onmessage = async ({ data }) => {
  const limits = limitsFor(deviceClass(data.hints));
  let result: Intake<IntakeTile>;
  try {
    result = await takeIn(data.file, limits, { decode });
  } catch {
    result = { ok: false, problem: BROKEN };
  }
  const transfer: Transferable[] = result.ok && typeof ImageBitmap !== "undefined" && result.tile instanceof ImageBitmap ? [result.tile] : [];
  try {
    scope.postMessage({ id: data.id, result } satisfies FromIntake, transfer);
  } catch {
    // always an answer, so the page never waits on one
    scope.postMessage({ id: data.id, result: { ok: false, problem: BROKEN } } satisfies FromIntake);
  }
};
