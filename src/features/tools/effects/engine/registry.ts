import type { Effect } from "./effect";

// The registry: every built effect's module, each its own download (its own chunk), fetched the first time a layer
// uses it. Worker code only: the page never imports an effect. An effect is built when its table row has no
// `unbuilt` mark; registry.test.ts holds the two lists together, and every other list of built effects (the tests',
// the Safari check's) is read from them. A ticket that builds an effect adds its line under its own category.

const MODULES: Readonly<Record<string, () => Promise<{ default: Effect }>>> = {
  // Print (ticket 07)
  banknote: () => import("../effects/banknote"),
  barrier: () => import("../effects/barrier"),
  comic: () => import("../effects/comic"),
  duotone: () => import("../effects/duotone"),
  gooey: () => import("../effects/gooey"),
  halftone: () => import("../effects/halftone"),
  letterpress: () => import("../effects/letterpress"),
  linocut: () => import("../effects/linocut"),
  mezzotint: () => import("../effects/mezzotint"),
  newsprint: () => import("../effects/newsprint"),
  receipt: () => import("../effects/receipt"),
  riso: () => import("../effects/riso"),
  screenprint: () => import("../effects/screenprint"),
  stamp: () => import("../effects/stamp"),
  typewriter: () => import("../effects/typewriter"),
  // Pixel and Glitch (ticket 08)
  pixel: () => import("../effects/pixel"),
  dither: () => import("../effects/dither"),
  led: () => import("../effects/led"),
  crt: () => import("../effects/crt"),
  jpeg: () => import("../effects/jpeg"),
  vhs: () => import("../effects/vhs"),
  glitch: () => import("../effects/glitch"),
  stretch: () => import("../effects/stretch"),
  photocopy: () => import("../effects/photocopy"),
  dust: () => import("../effects/dust"),
  burn: () => import("../effects/burn"),
  voxel: () => import("../effects/voxel"),
  tracker: () => import("../effects/tracker"),
  flipdot: () => import("../effects/flipdot"),
  rain: () => import("../effects/rain"),
  ascii: () => import("../effects/ascii"),
  // Drawn (ticket 09)
  contour: () => import("../effects/contour"),
  crosshatch: () => import("../effects/crosshatch"),
  filings: () => import("../effects/filings"),
  lineart: () => import("../effects/lineart"),
  lines: () => import("../effects/lines"),
  oneline: () => import("../effects/oneline"),
  paint: () => import("../effects/paint"),
  pointillism: () => import("../effects/pointillism"),
  ridges: () => import("../effects/ridges"),
  sketch: () => import("../effects/sketch"),
  stipple: () => import("../effects/stipple"),
  stringart: () => import("../effects/stringart"),
  // Glass and lens (ticket 10)
  stained: () => import("../effects/stained"),
  reeded: () => import("../effects/glass"),
  focus: () => import("../effects/focus"),
  motion: () => import("../effects/motion"),
  kaleido: () => import("../effects/kaleido"),
  distort: () => import("../effects/distort"),
  water: () => import("../effects/water"),
  dome: () => import("../effects/dome"),
  prism: () => import("../effects/prism"),
  shatter: () => import("../effects/shatter"),
  lens: () => import("../effects/lens"),
  fogpane: () => import("../effects/fogpane"),
  // Light and colour (ticket 11)
  film: () => import("../effects/film"),
  infrared: () => import("../effects/infrared"),
  thermal: () => import("../effects/thermal"),
  veil: () => import("../effects/veil"),
  palette: () => import("../effects/palette"),
  plate: () => import("../effects/plate"),
  wind: () => import("../effects/wind"),
  light: () => import("../effects/light"),
  fog: () => import("../effects/fog"),
  photogram: () => import("../effects/photogram"),
  heatglow: () => import("../effects/heatglow"),
  depthscan: () => import("../effects/depthscan"),
  // Material (ticket 12)
  sequin: () => import("../effects/sequin"),
  flow: () => import("../effects/flow"),
  felt: () => import("../effects/felt"),
  mosaic: () => import("../effects/mosaic"),
  perler: () => import("../effects/perler"),
  cutout: () => import("../effects/cutout"),
  paper: () => import("../effects/paper"),
  holo: () => import("../effects/holo"),
  chrome: () => import("../effects/chrome"),
  knit: () => import("../effects/knit"),
  stitch: () => import("../effects/stitch"),
  bricks: () => import("../effects/bricks"),
  embroidery: () => import("../effects/embroidery"),
};

/** The ids the registry can load, in no particular order. */
export const registeredIds = (): readonly string[] => Object.keys(MODULES);

const loading = new Map<string, Promise<Effect>>();

/** An effect's module, downloaded on first use; null for an id with none (an effect not built yet). */
export function loadEffect(id: string): Promise<Effect> | null {
  const load = Object.hasOwn(MODULES, id) ? MODULES[id] : undefined;
  if (!load) return null;
  let found = loading.get(id);
  if (!found) {
    found = load().then((m) => m.default);
    found.catch(() => loading.delete(id)); // a failed download can be tried again
    loading.set(id, found);
  }
  return found;
}
