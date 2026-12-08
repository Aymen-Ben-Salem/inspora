// The library: pictures anyone can put an effect on without bringing their own. The spec keeps 513 images in 9
// series, made for us with Nano Banana Pro or Midjourney; the mockup (ticket 01) carries 20 of them, and ticket 06
// adds the rest to this same list.
//
// Each image is stored on our R2 under tools/effects/library/: <id>.jpg, about 2048 px on its long side, which the
// tool works on, and <id>-t.jpg, a 480 px tile for the picker. Upload with `npm run tools:effects-library`.

export const LIBRARY_SERIES = ["Space", "Surreal", "Landscapes", "Abstract", "People", "Animals", "Flowers", "Objects", "Architecture"] as const;
export type LibrarySeries = (typeof LIBRARY_SERIES)[number];

export type LibraryImage = {
  id: string;
  /** Our own short title, shown under the tile and in the picture's line. */
  title: string;
  series: LibrarySeries;
  /** The working copy's size in pixels. */
  w: number;
  h: number;
  made: "nano-banana" | "midjourney";
};

export const LIBRARY: readonly LibraryImage[] = [
  { id: "eclipse-dune", title: "Eclipse over dunes", series: "Space", w: 2048, h: 1144, made: "nano-banana" },
  { id: "astronaut-float", title: "Spacewalk", series: "Space", w: 2048, h: 1144, made: "nano-banana" },
  { id: "door-sea", title: "Door in the sea", series: "Surreal", w: 2048, h: 1144, made: "nano-banana" },
  { id: "mj-pink-house", title: "Pink hills", series: "Surreal", w: 2048, h: 1146, made: "midjourney" },
  { id: "lavender-rows", title: "Lavender field", series: "Landscapes", w: 2048, h: 1144, made: "nano-banana" },
  { id: "mj-alpine-valley", title: "Mountain valley", series: "Landscapes", w: 2048, h: 1146, made: "midjourney" },
  { id: "chrome-ribbon-gold", title: "Gold ribbon", series: "Abstract", w: 2048, h: 1144, made: "nano-banana" },
  { id: "glass-flow-cobalt", title: "Blue glass", series: "Abstract", w: 2048, h: 1144, made: "nano-banana" },
  { id: "profile-light", title: "Profile in light", series: "People", w: 1650, h: 2048, made: "nano-banana" },
  { id: "sprinter", title: "Runner", series: "People", w: 2048, h: 1144, made: "nano-banana" },
  { id: "plaster-head", title: "Plaster bust", series: "People", w: 1650, h: 2048, made: "nano-banana" },
  { id: "horse", title: "Horse in fog", series: "Animals", w: 2048, h: 1144, made: "nano-banana" },
  { id: "owl", title: "Snowy owl", series: "Animals", w: 1650, h: 2048, made: "nano-banana" },
  { id: "glass-poppy", title: "Glass flower", series: "Flowers", w: 1650, h: 2048, made: "nano-banana" },
  { id: "magnolia", title: "Magnolia branch", series: "Flowers", w: 2048, h: 1144, made: "nano-banana" },
  { id: "cherries", title: "Cherries", series: "Objects", w: 1650, h: 2048, made: "nano-banana" },
  { id: "glass-cube-light", title: "Prism", series: "Objects", w: 2048, h: 1144, made: "nano-banana" },
  { id: "lemon-blue", title: "Lemons", series: "Objects", w: 2048, h: 1144, made: "nano-banana" },
  { id: "spiral-stair", title: "Spiral stair", series: "Architecture", w: 1650, h: 2048, made: "nano-banana" },
  { id: "arches", title: "Arcade", series: "Architecture", w: 2048, h: 1144, made: "nano-banana" },
];

/** The picture a new design opens on. */
export const OPENING_IMAGE = "profile-light";

const BY_ID = new Map(LIBRARY.map((image) => [image.id, image]));
export const libraryImage = (id: string): LibraryImage | undefined => BY_ID.get(id);

/** Where an image is stored: the working copy, or its tile. */
export const libraryKey = (id: string, size: "full" | "tile" = "full") => `tools/effects/library/${id}${size === "tile" ? "-t" : ""}.jpg`;

/** Its public address, from the media base URL the page passes down. */
export const libraryUrl = (base: string, id: string, size: "full" | "tile" = "full") => `${base.replace(/\/+$/, "")}/${libraryKey(id, size)}`;
