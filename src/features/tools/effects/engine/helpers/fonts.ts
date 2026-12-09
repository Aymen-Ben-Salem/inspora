// The effects' own type: DM Mono (SIL Open Font License 1.1), its Latin cut at weights 400 and 500, the face
// Typewriter types in and Receipt prints in. The site serves the files with their licence beside them
// (public/tools/effects/fonts); the engine's worker loads them the first time an effect asks, under a family
// name of its own, so a copy installed on the computer never stands in for them.

/** The font files, by weight. */
export const MONO_FILES = { 400: "/tools/effects/fonts/dm-mono-400.woff2", 500: "/tools/effects/fonts/dm-mono-500.woff2" } as const;

const FAMILY = "Inspora Effects Mono";
/** Drawn in when the files can't load or are late. */
export const MONO_FALLBACK = 'ui-monospace, Menlo, Consolas, "Liberation Mono", monospace';
/** How long a render waits for the files before it draws with the fallback (later renders get the font once it lands). */
const WAIT_MS = 8000;

type Load = { state: "loading" | "ready" | "failed"; done: Promise<void> };
let load: Load | null = null;

function fontSet(): FontFaceSet | null {
  if (typeof document !== "undefined") return document.fonts;
  return (globalThis as { fonts?: FontFaceSet }).fonts ?? null;
}

function start(): Load {
  const fonts = fontSet();
  if (typeof FontFace === "undefined" || !fonts) return { state: "failed", done: Promise.resolve() };
  const entry: Load = { state: "loading", done: Promise.resolve() };
  const faces = Object.entries(MONO_FILES).map(([weight, url]) => new FontFace(FAMILY, `url(${JSON.stringify(url)})`, { weight }));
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
 * The CSS font family list to draw the effects' type in: DM Mono once both weights are in, the system's
 * monospace if they can't load, or while they are later than `wait` milliseconds. Cache anything drawn with it
 * under this name, so a picture drawn with the fallback is drawn again once the font lands.
 */
export async function monoFamily(wait = WAIT_MS): Promise<string> {
  load ??= start();
  if (load.state === "loading") {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([load.done, new Promise<void>((resolve) => (timer = setTimeout(resolve, wait)))]);
    clearTimeout(timer);
  }
  return load.state === "ready" ? `"${FAMILY}", ${MONO_FALLBACK}` : MONO_FALLBACK;
}
