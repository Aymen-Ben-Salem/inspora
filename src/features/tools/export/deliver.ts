// Getting a file to the person: a download on a computer and on Android; on an iPhone or iPad, the share sheet,
// whose Save Image or Save Video puts it in Photos. The share sheet opens only from a tap, so after a long export
// it may need a fresh one: the panel then offers a Save button.

/** An iPhone or iPad (iPadOS says it's a Mac, but has touch). */
export function isAppleTouch(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

/**
 * The app whose own browser this is (Instagram, TikTok…), where saving a file often does nothing; "this app" for
 * another app's web view (an iPhone's without Safari's mark, Android's marked "wv"); null in a browser.
 */
export function inAppBrowser(): string | null {
  if (typeof navigator === "undefined") return null;
  const ua = navigator.userAgent;
  const apps: [RegExp, string][] = [
    [/Instagram/, "Instagram"],
    [/FB_IAB\/MESSENGER|Messenger/, "Messenger"],
    [/FBAN|FBAV|FB_IAB/, "Facebook"],
    [/Barcelona/, "Threads"],
    [/LinkedInApp/, "LinkedIn"],
    [/musical_ly|BytedanceWebview|TikTok/, "TikTok"],
    [/Snapchat/, "Snapchat"],
    [/Pinterest/, "Pinterest"],
    [/\bLine\//, "LINE"],
    [/MicroMessenger/, "WeChat"],
    [/Twitter/, "X"],
    [/\bReddit\//, "Reddit"],
    [/WhatsApp/, "WhatsApp"],
    [/Telegram/, "Telegram"],
  ];
  const app = apps.find(([pattern]) => pattern.test(ua))?.[1];
  if (app) return app;
  if (/iPhone|iPad|iPod/.test(ua) && !/Safari\//.test(ua)) return "this app";
  if (/Android/.test(ua) && /; wv\)/.test(ua)) return "this app";
  return null;
}

/** Whether these files go to the share sheet here rather than downloading. */
export function sharesFiles(files: File[]): boolean {
  return isAppleTouch() && typeof navigator.canShare === "function" && navigator.canShare({ files });
}

/** Downloads a file under its name. */
export function download(file: File) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  link.rel = "noopener";
  link.style.display = "none";
  document.body.append(link);
  link.click();
  link.remove();
  // the download has its own copy once it starts
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * How files were handed over: "shared" (the share sheet finished), "downloaded", "needs-tap" (the share sheet needs a
 * fresh tap) or "dismissed" (the share sheet was closed without saving).
 */
export type Delivered = "shared" | "downloaded" | "needs-tap" | "dismissed";

/**
 * Hands the files over: to the share sheet on an iPhone or iPad, else as downloads. `share` (a phone's Post to X)
 * takes them to the share sheet wherever the browser has one.
 */
export async function deliver(files: File[], { share = false }: { share?: boolean } = {}): Promise<Delivered> {
  const sheet = share ? typeof navigator.canShare === "function" && navigator.canShare({ files }) : sharesFiles(files);
  if (sheet) {
    try {
      await navigator.share({ files });
      return "shared";
    } catch (error) {
      const name = error instanceof Error || error instanceof DOMException ? error.name : "";
      if (name === "AbortError") return "dismissed";
      if (name === "NotAllowedError") return "needs-tap";
      // any other trouble with the share sheet: download instead
    }
  }
  files.forEach((file, i) => (i === 0 ? download(file) : setTimeout(() => download(file), 400 * i)));
  return "downloaded";
}
