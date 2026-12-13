"use client";

import { decodeDesign, encodeDesign } from "@/features/tools/backgrounds/code/link";
import { type Design, fromLink } from "@/features/tools/backgrounds/editor-state";
import type { ToolsAccount } from "../tools-account";
import { type AccountDesign, type AccountDesigns, type BrowserSaves, type DesignCodec, type SaveFailure as Failure, type SavedStatus as Status, useAccountDesigns } from "../use-account-designs";
import { type BrowserSave, keepBrowserSaves, readBrowserSaves } from "./editor-storage";

// The Saved view's designs, kept in the account (the tools' shared saved designs, ../use-account-designs.ts): a
// design travels as its long-link code and its colour locks.

export type SavedPreset = AccountDesign<Design>;
export type SavedStatus = Status;
export type SaveFailure = Failure;
export type SavedDesigns = AccountDesigns<Design>;

const CODEC: DesignCodec<Design> = {
  write: (design) => ({ code: encodeDesign(design), locks: design.locks }),
  read(saved) {
    const link = decodeDesign(saved.code);
    if (!link) return null;
    const design = fromLink(link);
    return saved.locks && saved.locks.length === design.colours.length ? { ...design, locks: saved.locks } : design;
  },
};

const BROWSER_SAVES: BrowserSaves<Design, BrowserSave> = { read: readBrowserSaves, keep: keepBrowserSaves };

/** `onMoved`: how many saves this browser made before ticket 09 were moved into the account. */
export function useSavedDesigns(account: ToolsAccount, onMoved: (count: number) => void): SavedDesigns {
  return useAccountDesigns("backgrounds", account, CODEC, BROWSER_SAVES, onMoved);
}
