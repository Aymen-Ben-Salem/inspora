"use client";

import { type CodeDesign, decodeDesign } from "@/features/tools/effects/code/link";
import { CENTRED } from "@/features/tools/effects/design";
import { startEngine } from "@/features/tools/effects/engine";
import { OPENING_IMAGE, libraryImage, libraryUrl } from "@/features/tools/effects/library";
import { fitFraming } from "@/features/tools/effects/stage";
import { ExportError } from "@/features/tools/export/job";
import { MAX_SHARE_IMAGE_BYTES, SHARE_IMAGE } from "@/features/tools/shares/limits";

// A short link's preview: what X, WhatsApp and Slack show, 1200 × 630, as a JPEG small enough for the server to take.
// It is drawn from the design's code, so it shows only what the link holds: on the design's library picture, or, for
// a design made on someone's own picture, on the opening picture. A picture of yours never reaches it. An engine of
// its own draws it, in its own worker, so the stage keeps drawing meanwhile.

const QUALITIES = [0.86, 0.76, 0.64, 0.5];

/** The picture a link's preview is drawn on: the design's library picture, else the opening one, centred. */
export function previewPicture(design: Pick<CodeDesign, "picture" | "framing">) {
  const id = design.picture.kind === "library" ? design.picture.id : OPENING_IMAGE;
  return { image: libraryImage(id)!, framing: design.picture.kind === "library" ? design.framing : CENTRED };
}

function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
}

/** The preview of the design a code holds. */
export async function sharePreview(code: string, media: string): Promise<Blob> {
  const design = decodeDesign(code);
  if (!design) throw new ExportError("This design couldn’t be read for its preview.");
  const { image, framing } = previewPicture(design);
  const { width, height } = SHARE_IMAGE;
  const engine = startEngine({ media });
  const canvas = document.createElement("canvas");
  try {
    await engine.ready;
    const picture = await engine.setPicture({ url: libraryUrl(media, image.id, "full") });
    if (!picture.ok) throw new ExportError(picture.message);
    const box = { w: width, h: height };
    const result = await engine.render({ quality: "full", width, height, framing: fitFraming(framing, box, { w: picture.width, h: picture.height }), layers: design.layers, texts: design.texts });
    if (result.status !== "done") throw new ExportError(result.status === "failed" ? result.message : "The link’s preview wasn’t drawn.");
    Object.assign(canvas, { width, height });
    const g = canvas.getContext("2d", { alpha: false });
    if (!g) throw new ExportError("This browser ran out of room for the link’s preview.");
    g.drawImage(result.bitmap, 0, 0, width, height);
    result.bitmap.close();
    for (const quality of QUALITIES) {
      const jpeg = await toJpeg(canvas, quality);
      if (jpeg && jpeg.type === "image/jpeg" && jpeg.size <= MAX_SHARE_IMAGE_BYTES) return jpeg;
    }
    throw new ExportError("The link’s preview couldn’t be made small enough.");
  } finally {
    engine.dispose();
    canvas.width = canvas.height = 0;
  }
}
