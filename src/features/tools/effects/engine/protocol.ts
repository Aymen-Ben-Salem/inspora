import type { Framing, Layer, TextBlock } from "../design";
import type { GpuFacts } from "./gpu/gpu";
import type { DeviceHints, Limits } from "./limits";
import type { PictureProblem } from "./picture";
import type { Quality } from "./schedule";

// The messages between the page and the engine's worker. The page owns the design and the canvases on screen; the
// worker owns the GPU, the picture and every cache, and sends back finished frames as ImageBitmaps.

/** A design to draw, as far as the engine is concerned. */
export type RenderJob = {
  readonly quality: Quality;
  /** The full render's size in pixels; a draft is drawn at about half of it. */
  readonly width: number;
  readonly height: number;
  readonly framing: Framing;
  /** Bottom first, as in the design. */
  readonly layers: readonly Layer[];
  /** The design's text blocks, drawn where their placement says (In, Inside or Over). */
  readonly texts?: readonly TextBlock[];
  /** Wait for the GPU and report how long the render took (the effects sheet's timings). */
  readonly timed?: boolean;
  /** Send the frame's pixels too (the tests compare them with stored results). */
  readonly pixels?: boolean;
};

export type Timings = {
  /** From the request starting to the frame ready, the GPU finished when `timed`. */
  readonly total: number;
  /** Each effect's own drawing, the first time it was drawn in this render: id and milliseconds. */
  readonly effects: readonly { id: string; ms: number }[];
};

/** A text block's box as the engine laid it out: its width and height, shares of the frame's. */
export type TextBox = { readonly id: string; readonly width: number; readonly height: number };

export type RenderResult =
  | {
      readonly status: "done";
      readonly bitmap: ImageBitmap;
      readonly width: number;
      readonly height: number;
      readonly timings: Timings;
      /** Layers left out because their effect isn't built yet. */
      readonly skipped: readonly string[];
      /** Each text block's box, for the stage's handles. */
      readonly texts: readonly TextBox[];
      /** Fonts whose files didn't load in time: their blocks are set in the device's fonts until they do. */
      readonly missingFonts: readonly string[];
      readonly pixels?: Uint8Array;
    }
  | { readonly status: "superseded" }
  | { readonly status: "cancelled" }
  | {
      readonly status: "failed";
      /** Words for the person. */
      readonly message: string;
      /** The picture as it is, framed and sized as the render would have been, to show in its place; absent when even that couldn't be drawn. */
      readonly still?: ImageBitmap;
    };

export type PictureSource = { readonly url: string } | { readonly blob: Blob };
export type PictureResult = { readonly ok: true; readonly width: number; readonly height: number } | { readonly ok: false; readonly code: PictureProblem["code"] | "unloadable"; readonly message: string };

export type ToWorker =
  /** `media`: the media storage's address, where the text fonts are ("" for none: text in the device's fonts). */
  | { readonly type: "init"; readonly hints: DeviceHints; readonly media?: string }
  | { readonly type: "picture"; readonly id: number; readonly source: PictureSource }
  | { readonly type: "render"; readonly id: number; readonly job: RenderJob }
  | { readonly type: "cancel" }
  /** Tests only: lose the GPU context and get it back, as a hidden page or a driver reset does. */
  | { readonly type: "lose-context"; readonly restoreAfter: number };

export type FromWorker =
  | { readonly type: "ready"; readonly facts: GpuFacts; readonly limits: Limits }
  | { readonly type: "unsupported"; readonly message: string }
  | { readonly type: "picture"; readonly id: number; readonly result: PictureResult }
  | { readonly type: "progress"; readonly id: number; readonly value: number }
  | { readonly type: "rendered"; readonly id: number; readonly result: RenderResult }
  /** The GPU context was lost (true) or is back (false); a frame on screen stays until the next one. */
  | { readonly type: "context"; readonly lost: boolean }
  /** Something a frame was drawn without has come since (a late font): draw the design again. */
  | { readonly type: "redraw" };
