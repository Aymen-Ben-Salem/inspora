// Each effect's tile shows it on a picture of its own, chosen from the library to suit it (ticket 01, round 1: the
// user asked for a dedicated picture per effect rather than one picture under all of them). Every picture is used
// once. The tile renders the effect at its defaults on that picture; the stage still shows the picture in use.

export const EFFECT_PICTURES: Readonly<Record<string, string>> = {
  // print
  halftone: "moon-close",
  barrier: "mj-ink-butterfly",
  gooey: "black-swan",
  newsprint: "red-dress-dune",
  typewriter: "statue-sky",
  riso: "straw-hat",
  screenprint: "windswept",
  duotone: "surfer",
  comic: "koi",
  receipt: "lemon-blue",
  letterpress: "mj-ink-rose",
  stamp: "red-fox",
  banknote: "profile-light",
  linocut: "stag",
  mezzotint: "pear",

  // pixel
  ascii: "mj-ink-cat",
  pixel: "fx-pixel-island",
  dither: "astronaut-float",
  flipdot: "hare",
  led: "ember-dancer-leap",
  rain: "rim-motion",
  crt: "explorer",
  voxel: "adobe",
  tracker: "umbrella-rain",

  // glitch
  glitch: "rim-cobalt",
  jpeg: "eclipse-dune",
  vhs: "skater-pink",
  stretch: "high-dive",
  photocopy: "mj-ink-hand",
  dust: "dancer",
  burn: "lamp-field",

  // drawn
  lineart: "arabesque",
  filings: "mj-ink-tree",
  stringart: "rim-silver",
  sketch: "owl",
  crosshatch: "plaster-head",
  lines: "horse",
  stipple: "seashell",
  pointillism: "tulip-rows",
  contour: "fx-contour-volcano",
  ridges: "marble-hand",
  oneline: "prism-profile",
  paint: "mj-sunflowers",

  // glass
  stained: "lagoon-flamingo",
  reeded: "blood-orange",
  fogpane: "pavilion",
  lens: "mj-pink-cosmos",
  dome: "galaxy-spiral",
  prism: "pink-arch-sea",
  shatter: "glass-moon",
  water: "swimmer",
  distort: "lavender-rows",
  kaleido: "glass-fern",
  focus: "white-dome",
  motion: "sprinter",

  // light
  depthscan: "stone-head",
  heatglow: "prism-hands",
  film: "glass-house-forest",
  plate: "deer-mist",
  photogram: "dandelion",
  infrared: "mj-oak-in-bloom",
  thermal: "fox-snow",
  light: "crystal-cave",
  wind: "jelly-glow",
  fog: "lighthouse",
  veil: "magnolia",
  palette: "cherries",

  // material
  sequin: "red-chair",
  chrome: "mj-ink-horse",
  perler: "tree-frog",
  holo: "morpho",
  felt: "house-cloud",
  knit: "sill-cat",
  embroidery: "butterfly",
  stitch: "fx-stitch-strawberry",
  bricks: "fx-bricks-duck",
  mosaic: "koi-top",
  cutout: "rice-terraces",
  paper: "saguaro",
  flow: "peony-dark",
};

/** The library picture an effect's tile is drawn on. */
export const effectPicture = (effect: string): string | undefined => EFFECT_PICTURES[effect];
