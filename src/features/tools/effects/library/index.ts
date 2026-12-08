// The library: pictures anyone can put an effect on without bringing their own. The spec keeps 513 images in 9
// series, made for us with Nano Banana Pro or Midjourney; the mockup (ticket 01) carries the 121 its effect tiles,
// presets and picker show, and ticket 06 adds the rest to this same list.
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
  { id: "moon-close", title: "Crescent moon", series: "Space", w: 2048, h: 1144, made: "nano-banana" },
  { id: "galaxy-spiral", title: "Spiral galaxy", series: "Space", w: 2048, h: 1144, made: "nano-banana" },
  { id: "glass-moon", title: "Glass moon", series: "Space", w: 2048, h: 1144, made: "nano-banana" },
  { id: "door-sea", title: "Door in the sea", series: "Surreal", w: 2048, h: 1144, made: "nano-banana" },
  { id: "mj-pink-house", title: "Pink hills", series: "Surreal", w: 2048, h: 1146, made: "midjourney" },
  { id: "mj-oak-in-bloom", title: "Oak in blossom", series: "Surreal", w: 2048, h: 1146, made: "midjourney" },
  { id: "koi", title: "Koi in the clouds", series: "Surreal", w: 2048, h: 2048, made: "nano-banana" },
  { id: "mj-lighthouse-field", title: "Lighthouse and poppies", series: "Surreal", w: 2048, h: 1146, made: "midjourney" },
  { id: "coral-planet", title: "Ringed planet", series: "Surreal", w: 2048, h: 1144, made: "nano-banana" },
  { id: "explorer", title: "Astronaut on dunes", series: "Surreal", w: 2048, h: 1144, made: "nano-banana" },
  { id: "lamp-field", title: "Lamp in a field", series: "Surreal", w: 2048, h: 1144, made: "nano-banana" },
  { id: "pink-arch-sea", title: "Pink arch", series: "Surreal", w: 2048, h: 1144, made: "nano-banana" },
  { id: "stone-head", title: "Stone head", series: "Surreal", w: 1650, h: 2048, made: "nano-banana" },
  { id: "red-chair", title: "Red armchair", series: "Surreal", w: 2048, h: 1144, made: "nano-banana" },
  { id: "house-cloud", title: "House on a cloud", series: "Surreal", w: 2048, h: 1144, made: "nano-banana" },
  { id: "lavender-rows", title: "Lavender field", series: "Landscapes", w: 2048, h: 1144, made: "nano-banana" },
  { id: "mj-alpine-valley", title: "Mountain valley", series: "Landscapes", w: 2048, h: 1146, made: "midjourney" },
  { id: "mj-lake-daisies", title: "Lakeside daisies", series: "Landscapes", w: 2048, h: 1146, made: "midjourney" },
  { id: "mj-grass-slope", title: "Grassy slope", series: "Landscapes", w: 2048, h: 1146, made: "midjourney" },
  { id: "mj-green-hills", title: "Green hills", series: "Landscapes", w: 2048, h: 1146, made: "midjourney" },
  { id: "moon-ridge", title: "Moon over the ridge", series: "Landscapes", w: 2048, h: 1144, made: "nano-banana" },
  { id: "terraces", title: "Misty terraces", series: "Landscapes", w: 2048, h: 1144, made: "nano-banana" },
  { id: "lone-tree", title: "Lone tree", series: "Landscapes", w: 2048, h: 1144, made: "nano-banana" },
  { id: "iceberg", title: "Iceberg", series: "Landscapes", w: 2048, h: 1144, made: "nano-banana" },
  { id: "moonrise", title: "Red moonrise", series: "Landscapes", w: 2048, h: 1144, made: "nano-banana" },
  { id: "cloud-tree", title: "Round tree", series: "Landscapes", w: 2048, h: 1144, made: "nano-banana" },
  { id: "pale-dunes", title: "White dunes", series: "Landscapes", w: 2048, h: 1144, made: "nano-banana" },
  { id: "mj-ink-tree", title: "Shadow tree", series: "Landscapes", w: 2048, h: 1146, made: "midjourney" },
  { id: "rice-terraces", title: "Rice terraces", series: "Landscapes", w: 2048, h: 1144, made: "nano-banana" },
  { id: "saguaro", title: "Cactus and moon", series: "Landscapes", w: 1650, h: 2048, made: "nano-banana" },
  { id: "chrome-ribbon-gold", title: "Gold ribbon", series: "Abstract", w: 2048, h: 1144, made: "nano-banana" },
  { id: "glass-flow-cobalt", title: "Blue glass", series: "Abstract", w: 2048, h: 1144, made: "nano-banana" },
  { id: "mj-prism-wave", title: "Light wave", series: "Abstract", w: 2048, h: 1146, made: "midjourney" },
  { id: "mj-prism-flower", title: "Prism bloom", series: "Abstract", w: 2048, h: 1146, made: "midjourney" },
  { id: "mj-prism-peak-2", title: "Light peak", series: "Abstract", w: 2048, h: 1146, made: "midjourney" },
  { id: "glass-rings", title: "Neon rings", series: "Abstract", w: 2048, h: 1144, made: "nano-banana" },
  { id: "profile-light", title: "Profile in light", series: "People", w: 1650, h: 2048, made: "nano-banana" },
  { id: "sprinter", title: "Runner", series: "People", w: 2048, h: 1144, made: "nano-banana" },
  { id: "plaster-head", title: "Plaster bust", series: "People", w: 1650, h: 2048, made: "nano-banana" },
  { id: "swimmer", title: "Swimmer in ripples", series: "People", w: 2048, h: 2048, made: "nano-banana" },
  { id: "mj-ink-hand", title: "Shadow hand", series: "People", w: 2048, h: 1146, made: "midjourney" },
  { id: "statue-sky", title: "Bronze statue", series: "People", w: 1144, h: 2048, made: "nano-banana" },
  { id: "dancer", title: "Ballerina", series: "People", w: 1650, h: 2048, made: "nano-banana" },
  { id: "marble-hand", title: "Stone hand", series: "People", w: 1650, h: 2048, made: "nano-banana" },
  { id: "rim-motion", title: "Neon profiles", series: "People", w: 1650, h: 2048, made: "nano-banana" },
  { id: "surfer", title: "Wave rider", series: "People", w: 2048, h: 1144, made: "nano-banana" },
  { id: "red-dress-dune", title: "Red dress", series: "People", w: 2048, h: 1144, made: "nano-banana" },
  { id: "straw-hat", title: "Straw hat", series: "People", w: 1650, h: 2048, made: "nano-banana" },
  { id: "windswept", title: "Windswept", series: "People", w: 1650, h: 2048, made: "nano-banana" },
  { id: "ember-dancer-leap", title: "Fire dancer", series: "People", w: 2048, h: 1144, made: "nano-banana" },
  { id: "umbrella-rain", title: "Rainy street", series: "People", w: 2048, h: 1144, made: "nano-banana" },
  { id: "rim-cobalt", title: "Cobalt portrait", series: "People", w: 1650, h: 2048, made: "nano-banana" },
  { id: "skater-pink", title: "Skater", series: "People", w: 2048, h: 1144, made: "nano-banana" },
  { id: "high-dive", title: "Leap at sunset", series: "People", w: 1144, h: 2048, made: "nano-banana" },
  { id: "arabesque", title: "Arabesque", series: "People", w: 1650, h: 2048, made: "nano-banana" },
  { id: "rim-silver", title: "Side-lit portrait", series: "People", w: 1650, h: 2048, made: "nano-banana" },
  { id: "prism-profile", title: "Profile behind glass", series: "People", w: 2048, h: 1144, made: "nano-banana" },
  { id: "prism-hands", title: "Hands in the dark", series: "People", w: 2048, h: 1144, made: "nano-banana" },
  { id: "horse", title: "Horse in fog", series: "Animals", w: 2048, h: 1144, made: "nano-banana" },
  { id: "owl", title: "Snowy owl", series: "Animals", w: 1650, h: 2048, made: "nano-banana" },
  { id: "mj-ink-butterfly", title: "Dark butterfly", series: "Animals", w: 2048, h: 1146, made: "midjourney" },
  { id: "mj-ink-butterfly-2", title: "Dark butterfly in flight", series: "Animals", w: 2048, h: 1146, made: "midjourney" },
  { id: "whale", title: "Breaching whale", series: "Animals", w: 2048, h: 1144, made: "nano-banana" },
  { id: "cat", title: "Cat in a sunbeam", series: "Animals", w: 2048, h: 2048, made: "nano-banana" },
  { id: "jellyfish", title: "Jellyfish", series: "Animals", w: 1650, h: 2048, made: "nano-banana" },
  { id: "angelfish", title: "Angelfish", series: "Animals", w: 1650, h: 2048, made: "nano-banana" },
  { id: "horse-mist", title: "Horse at dawn", series: "Animals", w: 2048, h: 1144, made: "nano-banana" },
  { id: "black-swan", title: "Black swan", series: "Animals", w: 1650, h: 2048, made: "nano-banana" },
  { id: "red-fox", title: "Red fox", series: "Animals", w: 2048, h: 1374, made: "nano-banana" },
  { id: "stag", title: "Stag at sunset", series: "Animals", w: 2048, h: 1144, made: "nano-banana" },
  { id: "mj-ink-cat", title: "Shadow cat", series: "Animals", w: 2048, h: 1146, made: "midjourney" },
  { id: "hare", title: "Hare and moon", series: "Animals", w: 2048, h: 1374, made: "nano-banana" },
  { id: "lagoon-flamingo", title: "Flamingo at dusk", series: "Animals", w: 1650, h: 2048, made: "nano-banana" },
  { id: "deer-mist", title: "Deer in the forest", series: "Animals", w: 2048, h: 1144, made: "nano-banana" },
  { id: "fox-snow", title: "Fox asleep in snow", series: "Animals", w: 2048, h: 1144, made: "nano-banana" },
  { id: "jelly-glow", title: "Glowing jellyfish", series: "Animals", w: 2048, h: 1144, made: "nano-banana" },
  { id: "mj-ink-horse", title: "Shadow horse", series: "Animals", w: 2048, h: 1146, made: "midjourney" },
  { id: "tree-frog", title: "Tree frog", series: "Animals", w: 2048, h: 2048, made: "nano-banana" },
  { id: "morpho", title: "Blue morpho", series: "Animals", w: 2048, h: 2048, made: "nano-banana" },
  { id: "sill-cat", title: "Cat at the window", series: "Animals", w: 2048, h: 2048, made: "nano-banana" },
  { id: "butterfly", title: "Butterfly on stone", series: "Animals", w: 2048, h: 2048, made: "nano-banana" },
  { id: "koi-top", title: "Koi pond", series: "Animals", w: 2048, h: 1144, made: "nano-banana" },
  { id: "glass-poppy", title: "Glass flower", series: "Flowers", w: 1650, h: 2048, made: "nano-banana" },
  { id: "magnolia", title: "Magnolia branch", series: "Flowers", w: 2048, h: 1144, made: "nano-banana" },
  { id: "mj-blurred-peach-blooms", title: "Peach blossom blur", series: "Flowers", w: 2048, h: 1146, made: "midjourney" },
  { id: "lotus", title: "Pink lotus", series: "Flowers", w: 2048, h: 1144, made: "nano-banana" },
  { id: "dandelion", title: "Dandelion", series: "Flowers", w: 2048, h: 2048, made: "nano-banana" },
  { id: "tulip", title: "Parrot tulip", series: "Flowers", w: 1650, h: 2048, made: "nano-banana" },
  { id: "fern", title: "Fern curl", series: "Flowers", w: 1650, h: 2048, made: "nano-banana" },
  { id: "lotus-glow", title: "Glowing lotus", series: "Flowers", w: 2048, h: 1144, made: "nano-banana" },
  { id: "mj-ink-rose", title: "Dark rose", series: "Flowers", w: 2048, h: 1146, made: "midjourney" },
  { id: "tulip-rows", title: "Tulip rows", series: "Flowers", w: 2048, h: 1144, made: "nano-banana" },
  { id: "mj-sunflowers", title: "Sunflowers", series: "Flowers", w: 2048, h: 1146, made: "midjourney" },
  { id: "mj-pink-cosmos", title: "Pink cosmos", series: "Flowers", w: 2048, h: 1146, made: "midjourney" },
  { id: "glass-fern", title: "Glass fern", series: "Flowers", w: 1650, h: 2048, made: "nano-banana" },
  { id: "peony-dark", title: "Pink peony", series: "Flowers", w: 2048, h: 1144, made: "nano-banana" },
  { id: "cherries", title: "Cherries", series: "Objects", w: 1650, h: 2048, made: "nano-banana" },
  { id: "glass-cube-light", title: "Prism", series: "Objects", w: 2048, h: 1144, made: "nano-banana" },
  { id: "lemon-blue", title: "Lemons", series: "Objects", w: 2048, h: 1144, made: "nano-banana" },
  { id: "crystal-cluster", title: "Crystal cluster", series: "Objects", w: 2048, h: 2048, made: "nano-banana" },
  { id: "seashell", title: "Nautilus shell", series: "Objects", w: 2048, h: 2048, made: "nano-banana" },
  { id: "pear", title: "Pear", series: "Objects", w: 1650, h: 2048, made: "nano-banana" },
  { id: "soft-spheres", title: "Soft spheres", series: "Objects", w: 2048, h: 2048, made: "nano-banana" },
  { id: "fx-pixel-island", title: "Floating island", series: "Objects", w: 2048, h: 1374, made: "nano-banana" },
  { id: "fx-contour-volcano", title: "Volcano from above", series: "Objects", w: 2048, h: 1374, made: "nano-banana" },
  { id: "blood-orange", title: "Blood orange", series: "Objects", w: 2048, h: 2048, made: "nano-banana" },
  { id: "crystal-cave", title: "Cave of light", series: "Objects", w: 2048, h: 1144, made: "nano-banana" },
  { id: "fx-stitch-strawberry", title: "Strawberry", series: "Objects", w: 2048, h: 1374, made: "nano-banana" },
  { id: "fx-bricks-duck", title: "Rubber duck", series: "Objects", w: 2048, h: 1374, made: "nano-banana" },
  { id: "spiral-stair", title: "Spiral stair", series: "Architecture", w: 1650, h: 2048, made: "nano-banana" },
  { id: "arches", title: "Arcade", series: "Architecture", w: 2048, h: 1144, made: "nano-banana" },
  { id: "greenhouse", title: "Palm house", series: "Architecture", w: 2048, h: 1144, made: "nano-banana" },
  { id: "arcade", title: "Desert aqueduct", series: "Architecture", w: 2048, h: 1144, made: "nano-banana" },
  { id: "white-tower", title: "White tower", series: "Architecture", w: 1650, h: 2048, made: "nano-banana" },
  { id: "adobe", title: "Adobe houses", series: "Architecture", w: 1650, h: 2048, made: "nano-banana" },
  { id: "pavilion", title: "Pavilion at night", series: "Architecture", w: 2048, h: 1144, made: "nano-banana" },
  { id: "white-dome", title: "White village", series: "Architecture", w: 2048, h: 1144, made: "nano-banana" },
  { id: "glass-house-forest", title: "Cabin in the woods", series: "Architecture", w: 2048, h: 1144, made: "nano-banana" },
  { id: "lighthouse", title: "Lighthouse in fog", series: "Architecture", w: 1144, h: 2048, made: "nano-banana" },
];

export { EFFECT_PICTURES, effectPicture } from "./effect-pictures";

/** The picture a new design opens on. */
export const OPENING_IMAGE = "profile-light";

const BY_ID = new Map(LIBRARY.map((image) => [image.id, image]));
export const libraryImage = (id: string): LibraryImage | undefined => BY_ID.get(id);

/** Where an image is stored: the working copy, or its tile. */
export const libraryKey = (id: string, size: "full" | "tile" = "full") => `tools/effects/library/${id}${size === "tile" ? "-t" : ""}.jpg`;

/** Its public address, from the media base URL the page passes down. */
export const libraryUrl = (base: string, id: string, size: "full" | "tile" = "full") => `${base.replace(/\/+$/, "")}/${libraryKey(id, size)}`;
