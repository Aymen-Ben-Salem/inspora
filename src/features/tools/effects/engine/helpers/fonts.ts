import { RenderError } from "../errors";

// The effects' own type: DM Mono (SIL Open Font License 1.1), its Latin cut at weights 400 and 500, the face
// Typewriter types in and Receipt and Stamp print in. The site serves the files with their licence beside them
// (public/tools/effects/fonts); the engine's worker loads them the first time an effect asks, under a family
// name of its own, so a copy installed on the computer never stands in for them. Nor does any other face: an
// effect draws the same picture everywhere, so while the files can't load, a render fails with words for the
// person instead, and the next render tries again.

/** The font files, by weight. */
export const MONO_FILES = { 400: "/tools/effects/fonts/dm-mono-400.woff2", 500: "/tools/effects/fonts/dm-mono-500.woff2" } as const;
export type MonoFiles = Readonly<Record<keyof typeof MONO_FILES, string>>;

/** Where the files are read from: the site's, or the data: URLs exported code carries them in (setMonoFiles). */
let files: MonoFiles = MONO_FILES;

/**
 * Reads the files from elsewhere: the script the Code export carries holds them as data: URLs, so it loads nothing
 * from Inspora. Called before any effect sets type.
 */
export function setMonoFiles(next: MonoFiles) {
  if (next[400] === files[400] && next[500] === files[500]) return;
  files = next;
  load = null;
}

const FAMILY = "Inspora Effects Mono";
/** Draws what DM Mono's Latin cut doesn't hold: text in other scripts uses the device's own font. */
const BEYOND_LATIN = 'ui-monospace, Menlo, Consolas, "Liberation Mono", monospace';
/** How long a render waits for the files before it fails (the next render waits on the same load). */
const WAIT_MS = 8000;

type Load = { state: "loading" | "ready" | "failed"; done: Promise<void> };
let load: Load | null = null;

function fontSet(): FontFaceSet | null {
  if (typeof document !== "undefined") return document.fonts;
  return (globalThis as { fonts?: FontFaceSet }).fonts ?? null;
}

/** Starts loading both weights, or null where the worker can't load fonts. */
function start(): Load | null {
  const fonts = fontSet();
  if (typeof FontFace === "undefined" || !fonts) return null;
  const entry: Load = { state: "loading", done: Promise.resolve() };
  const faces = Object.entries(files).map(([weight, url]) => new FontFace(FAMILY, `url(${JSON.stringify(url)})`, { weight }));
  entry.done = Promise.all(faces.map((face) => face.load())).then(
    (loaded) => {
      for (const face of loaded) fonts.add(face);
      entry.state = "ready";
    },
    () => void (entry.state = "failed"),
  );
  return entry;
}

/**
 * The CSS font family list to draw the effects' type in: DM Mono, and the device's monospace for characters
 * beyond its Latin cut. Throws a RenderError where the worker can't load fonts, when the files can't load (the
 * next call loads them again) and while they are later than `wait` milliseconds.
 */
export async function monoFamily(wait = WAIT_MS): Promise<string> {
  if (!load || load.state === "failed") load = start();
  if (!load) throw new RenderError("This browser can’t load the font this effect sets its type in. Try another effect.");
  if (load.state === "loading") {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([load.done, new Promise<void>((resolve) => (timer = setTimeout(resolve, wait)))]);
    clearTimeout(timer);
  }
  if (load.state === "ready") return `"${FAMILY}", ${BEYOND_LATIN}`;
  throw new RenderError(load.state === "failed" ? "This effect’s font didn’t load. Try again in a moment." : "This effect’s font is still loading. Try again in a moment.");
}

/** A weight's file as bytes, for a file that carries its own type (ASCII's SVG). */
export async function monoBytes(weight: keyof typeof MONO_FILES): Promise<Uint8Array> {
  try {
    const response = await fetch(files[weight]);
    if (!response.ok) throw new Error(String(response.status));
    return new Uint8Array(await response.arrayBuffer());
  } catch {
    throw new RenderError("This effect’s font didn’t download for the vector. Check the connection and try again.");
  }
}
