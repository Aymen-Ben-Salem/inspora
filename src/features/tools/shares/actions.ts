"use server";

import { deleteR2StorageKeys, putR2PublicObjectOnce } from "@/storage/r2";
import { toolsLimits } from "../access";
import { loadWorks } from "../credits/catalog";
import { designFormat } from "../formats";
import { toolsData } from "../server-data";
import { sessionViewer } from "../viewer";
import { type ShareResult, createShare } from "./service";

/**
 * Copy link, signed in: the short link for the design on the stage (see service.ts). Signed out, or when this
 * fails, the editor copies the long link instead.
 */
export async function createShareLink(form: FormData): Promise<ShareResult> {
  const viewer = await sessionViewer();
  const limits = toolsLimits(viewer);
  if (!viewer.userId || !limits) return { ok: false, reason: "signed-out" };
  try {
    return await createShare(
      {
        data: toolsData,
        formats: designFormat,
        works: (posts) => loadWorks(posts),
        storePreview: (storageKey, bytes) => putR2PublicObjectOnce({ storageKey, bytes, contentType: "image/jpeg" }),
        removePreview: (storageKey) => deleteR2StorageKeys([storageKey]),
      },
      { userId: viewer.userId, limits },
      form,
    );
  } catch (error) {
    console.error("Short links are unavailable.", error);
    return { ok: false, reason: "unavailable" };
  }
}
