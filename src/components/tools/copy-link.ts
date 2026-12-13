"use client";

import type { ToolSlug } from "@/features/tools/list";
import { createShareLink } from "@/features/tools/shares/actions";
import type { ShareFailure } from "@/features/tools/shares/service";
import type { SaveFailure } from "./use-account-designs";

// Copy link and saving, as every tool does them. Signed in, Copy link makes a short link (/s/<id>) whose preview shows
// the design on X, WhatsApp and Slack, made on the server from a picture drawn here; while it's made the clipboard
// waits (Safari copies only straight from the click), and if it can't be made, or the server is slow, the long link
// (#<code>) goes in its place. Signed out, the long link, which opens the design for anyone.

/** What a failed save, remove or rename says; `doing` is what was tried ("save “Dusk”"). */
export function savedFailureText(failure: SaveFailure, doing: string): string {
  if (failure === "full") return "Your account holds as many saved designs as it can. Remove some to save more.";
  if (failure === "signed-out") return "Sign in again to keep saving designs.";
  return `Couldn’t ${doing} just now. Try again.`;
}

/** What Copy link says once the link is on the clipboard. */
export function linkCopiedText(failure: ShareFailure | null, short: boolean): string {
  if (failure === "limited") return "Short links are paused on this account for a while, so the long link is copied.";
  if (failure === "taken-down") return "This design can’t have a short link, so the long link is copied.";
  if (failure === "signed-out") return "Sign in again for a short link. The long link is copied.";
  if (failure) return "Couldn’t make a short link just now, so the long link is copied.";
  return short ? "Link copied. Its preview shows this design." : "Link copied. It opens this design for anyone.";
}

export type LinkRequest = {
  tool: ToolSlug;
  code: string;
  /** The editor's own address, which the long link adds #<code> to. */
  toolPath: string;
  /** Whether to make a short link: signed in, and none made for this code yet. */
  short: boolean;
  /** A short link already made for this code in this visit, copied at once. */
  known?: string;
  /** The 1200×630 preview picture, drawn only when a short link is made. */
  preview: () => Promise<Blob>;
  /** How long to wait for the short link before copying the long one. */
  waitMs: number;
  /** Hears a short link made, even one made after the wait (it's there for the next copy). */
  onMade: (path: string) => void;
};

/** The link copied (`copied`: false where the clipboard refused it), and why it's the long one if it is. */
export type CopiedLink = { copied: boolean; path: string; failure: ShareFailure | null };

export async function copyLink({ tool, code, toolPath, short, known, preview, waitMs, onMade }: LinkRequest): Promise<CopiedLink> {
  const longPath = `${toolPath}#${code}`;
  const making = known || !short ? Promise.resolve({ path: known ?? longPath, failure: null }) : makeShortLink({ tool, code, longPath, preview, waitMs, onMade });
  let copied = false;
  try {
    const text = making.then(({ path }) => new Blob([window.location.origin + path], { type: "text/plain" }));
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) await navigator.clipboard.write([new ClipboardItem({ "text/plain": text })]);
    else await navigator.clipboard.writeText(await text.then((blob) => blob.text()));
    copied = true;
  } catch {
    copied = false;
  }
  return { copied, ...(await making) };
}

async function makeShortLink({ tool, code, longPath, preview, waitMs, onMade }: Pick<LinkRequest, "tool" | "code" | "preview" | "waitMs" | "onMade"> & { longPath: string }): Promise<{ path: string; failure: ShareFailure | null }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const made = (async () => {
    try {
      const form = new FormData();
      form.set("tool", tool);
      form.set("code", code);
      form.set("image", await preview(), "preview.jpg");
      const result = await createShareLink(form);
      if (!result.ok) return { path: longPath, failure: result.reason };
      onMade(result.path);
      return { path: result.path, failure: null };
    } catch {
      return { path: longPath, failure: "unavailable" as const };
    }
  })();
  // a slow server: the long link now (a short one made meanwhile is there for the next copy)
  const slow = new Promise<{ path: string; failure: ShareFailure }>((done) => (timer = setTimeout(() => done({ path: longPath, failure: "unavailable" }), waitMs)));
  try {
    return await Promise.race([made, slow]);
  } finally {
    clearTimeout(timer);
  }
}
