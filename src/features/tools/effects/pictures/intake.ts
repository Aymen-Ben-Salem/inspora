import { fitWithin, type Limits } from "../engine/limits";
import { BROKEN, checkPicture, fileTooLarge, type PictureProblem, type PictureType, readPictureHeader } from "../engine/picture";

// Your image on its way in, as the intake worker runs it: the file checked by its bytes and its header before any
// memory is set aside for its pixels, then decoded once, small, for its tile. The decoder is passed in, so the same
// steps run in the worker (createImageBitmap) and in tests (sharp). Nothing here sends anything anywhere.

/** The long side of a picture's tile, and its JPEG quality, as the library's tiles. */
export const TILE_SIDE = 480;
export const TILE_QUALITY = 0.86;

type TileContext = { fillStyle: string | CanvasGradient | CanvasPattern; fillRect(x: number, y: number, w: number, h: number): void; drawImage(image: ImageBitmap, x: number, y: number, w: number, h: number): void };

/** A tile drawn from the decoded picture, on white: a JPEG has no transparency, and the engine works on the picture flattened on white. */
export function paintTile(context: TileContext, picture: ImageBitmap, size: { width: number; height: number }) {
  context.fillStyle = "#fff";
  context.fillRect(0, 0, size.width, size.height);
  context.drawImage(picture, 0, 0, size.width, size.height);
}

/**
 * The file's first frame decoded and turned as its file says, scaled to the width asked for (worked out from the stored
 * size, so the tile's decode stays small; a browser that turns before scaling still keeps the shape). The tile is drawn
 * from it within TILE_SIDE a side.
 */
export type Decoded<T> = { readonly width: number; readonly height: number; readonly tile: T };

export type Intake<T> =
  | {
      readonly ok: true;
      /** The file's SHA-256, kept on this device to know the same picture added twice. Never sent. */
      readonly hash: string;
      readonly type: PictureType;
      /** The picture as seen, turned as its file says. */
      readonly width: number;
      readonly height: number;
      /** The size the tool works on, on this device. */
      readonly used: { readonly width: number; readonly height: number };
      readonly scaled: boolean;
      readonly tile: T;
    }
  | { readonly ok: false; readonly problem: PictureProblem };

type Deps<T> = {
  decode(file: Blob, width: number): Promise<Decoded<T> | null>;
};

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * A camera that held the phone sideways stores the picture unturned and says how to turn it. The header gives the
 * stored size; the decoder turns it. When their shapes disagree, the picture as seen is the header's size turned.
 */
function asSeen(header: { width: number; height: number }, decoded: { width: number; height: number }) {
  const turned = header.width !== header.height && header.width > header.height !== decoded.width > decoded.height;
  return turned ? { width: header.height, height: header.width } : { width: header.width, height: header.height };
}

/** Your file, checked and decoded for its tile, or why it can't be used on this device. */
export async function takeIn<T>(file: Blob, limits: Pick<Limits, "maxFileBytes" | "maxSourcePixels" | "maxSide">, deps: Deps<T>): Promise<Intake<T>> {
  const large = fileTooLarge(file.size, limits);
  if (large) return { ok: false, problem: large };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const problem = checkPicture(bytes, limits);
  if (problem) return { ok: false, problem };
  const header = readPictureHeader(bytes)!;
  const decoded = await deps.decode(file, fitWithin(header.width, header.height, TILE_SIDE).width).catch(() => null);
  if (!decoded) return { ok: false, problem: BROKEN };
  const seen = asSeen(header, decoded);
  const used = fitWithin(seen.width, seen.height, limits.maxSide);
  return { ok: true, hash: await sha256(bytes), type: header.type, ...seen, used, scaled: used.width < seen.width, tile: decoded.tile };
}

/** The line shown when your picture is scaled down to fit the device. */
export const scaledNote = (used: { width: number; height: number }) => `Your picture is larger than this device can work on, so it’s used at ${used.width} × ${used.height}.`;
