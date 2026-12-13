// The numbers an Image Effects code gives effects, presets, library pictures, fonts and the fixed choices. A code
// stores a number, never a place in a menu, so these lists only ever grow: never reorder, rename or remove an entry,
// or old links and saved designs change meaning. Something gone keeps its place here: a code naming an effect, a
// picture or a font then fails to read, and one naming a preset or a palette loses only that credit. Palettes from
// works are the shared pool's codes (../../color/palette-codes.ts). A list longer than its field allows needs a new
// code version. Tests check that everything the tool offers has a place.

/** Effects, by their code 0, 1, 2… (the effects table's ids). */
export const EFFECT_CODES = [
  "halftone", "barrier", "gooey", "newsprint", "typewriter", "riso", "screenprint", "duotone", "comic", "receipt",
  "letterpress", "stamp", "banknote", "linocut", "mezzotint", "ascii", "pixel", "dither", "flipdot", "led", "rain",
  "crt", "voxel", "tracker", "glitch", "jpeg", "vhs", "stretch", "photocopy", "dust", "burn", "lineart", "filings",
  "stringart", "sketch", "crosshatch", "lines", "stipple", "pointillism", "contour", "ridges", "oneline", "paint",
  "stained", "reeded", "fogpane", "lens", "dome", "prism", "shatter", "water", "distort", "kaleido", "focus",
  "motion", "depthscan", "heatglow", "film", "plate", "photogram", "infrared", "thermal", "light", "wind", "fog",
  "veil", "palette", "sequin", "chrome", "perler", "holo", "felt", "knit", "embroidery", "stitch", "bricks",
  "mosaic", "cutout", "paper", "flow",
] as const;

/** Presets after works, by their post: a layer's preset code is its place here, from 0 (code/link.ts flags whether one follows). */
export const PRESET_CODES = [
  "footer-section", "fitness-and-healthcare-brand", "minimalist-quantum", "storage-scanne", "day-night-toggle",
  "hero-section1", "heart-rate-tracker", "grassland-special", "shark-on-vacation", "crumpled-piece-of-paper",
  "postage-stamps", "progressive-blur", "holo-3d-card-effect", "liquid-glass", "product-comps", "soft-fluid-systems",
  "1-50", "1-15", "5-2", "1-8", "x-post-cards", "run-to-the-hills", "scenic-footer-section", "hero-section",
  "i-will-survive", "maple-research-cards", "1-40", "4-8", "1-25", "1-visualexploration", "wafer-page",
  "ai-agent-dashboard", "pixel-art-farm", "pigeon-online", "black-hole-mp4", "dither-cards", "medicine-to-my-soul",
  "dither-and-ascii-card", "6-4", "club-playing-cards", "quartr-meta", "horse-racing", "chasing", "brand-work",
  "4-4", "kayaks-on-the-water", "shark-ascii-animation", "moving-mountains", "train-animation", "composer-mockup",
  "stamp-style-cards", "glyphblue", "discord-and-liveblocks-ui-cards", "github-contribution-graph",
  "ai-visual-platform", "fluid-liquid-card-carousel", "2-3", "feature-menu", "3-7", "1-14", "1-33", "mega-menu",
  "7-7", "vintage-stamp-collage", "ticket-stub", "1-46", "auracore-landing-page", "1-4", "glass-recorder",
  "portfolio-gameboy", "photo-download-ui-design", "2-8", "4-6", "2-5",
] as const;

/** Library pictures, by their id, code 0, 1, 2… (a 16-bit number). */
export const LIBRARY_CODES = [
  "eclipse-dune", "astronaut-float", "moon-close", "galaxy-spiral", "glass-moon", "nebula-figure", "earth-limb",
  "mars-dunes", "aurora-lake", "comet-sky", "planet-rise-ice", "black-hole", "nebula-pillars", "orbit-station",
  "desert-planets", "star-trails", "eclipse-sea", "planet-glass-orb", "meteor-meadow", "sun-flare", "moon-pink-sea",
  "saturn-close", "space-window", "nebula-blue", "space-pink-planet", "space-desert-ring", "space-blue-moon",
  "space-orbit-sunrise", "space-nebula-pink", "door-sea", "mj-pink-house", "mj-oak-in-bloom", "koi",
  "mj-lighthouse-field", "coral-planet", "explorer", "lamp-field", "pink-arch-sea", "stone-head", "red-chair",
  "house-cloud", "cloud-stair", "pink-pool", "moon-swing", "whale-sky", "balloon-dunes", "bed-desert", "stairs-sea",
  "piano-snow", "fish-air", "mirror-desert", "pink-tree-sea", "chair-clouds", "door-meadow", "giant-orange",
  "dream-floating-isle", "dream-jelly-sky", "dream-moon-lake", "dream-arch-clouds", "dream-stair-light",
  "mj-pink-windmill", "mj-pink-windmill-2", "mj-pink-house-2", "mj-pink-arch", "mj-pink-tree", "mj-pink-stair",
  "mj-pink-spire", "mj-pink-spire-2", "mj-pink-balloon", "mj-red-sea-boat", "mj-lighthouse-field-2", "mj-snow-cabin",
  "mj-snow-cabin-2", "mj-oak-in-bloom-2", "mj-red-barn", "mj-red-barn-2", "mj-lavender-windmill",
  "mj-lavender-windmill-2", "mj-roadside-station", "mj-meadow-mirror", "mj-carousel-horse", "mj-meadow-bed",
  "mj-meadow-fridge", "mj-meadow-tv", "mj-meadow-tv-2", "mj-meadow-piano", "mj-glass-swirl", "mj-glass-swirl-2",
  "mj-glass-lily", "mj-glass-lily-2", "mj-sky-piano", "mj-glass-house", "mj-glass-stair", "mj-glass-stair-2",
  "mj-glass-stair-3", "mj-pearl-butterfly", "mj-pearl-butterfly-2", "mj-blossom-tree", "mj-pearl-ribbon",
  "mj-crystal-whale", "red-stairs", "sea-door", "moon-gate", "dune-door", "sky-whale", "sky-jelly", "bronze-giant",
  "rain-cloud", "stone-bath", "cloud-bed", "moon-lounge", "cloud-nook", "cloud-phones", "controller", "lounge-chair",
  "rangefinder", "marble-moon", "veil", "pillar-cabin", "lavender-rows", "mj-alpine-valley", "mj-lake-daisies",
  "mj-grass-slope", "mj-green-hills", "moon-ridge", "terraces", "lone-tree", "iceberg", "moonrise", "cloud-tree",
  "pale-dunes", "mj-ink-tree", "rice-terraces", "saguaro", "cliff-sea", "olive-road", "lake-dock", "tuscan-hills",
  "fjord", "salt-pink", "volcano-black", "autumn-forest", "glacier-blue", "beach-dunes", "snow-peaks", "sea-cave",
  "bamboo", "mj-green-hills-2", "mj-green-hills-3", "mj-lavender-field", "mj-lavender-field-2", "mj-cosmos-hill",
  "mj-cosmos-hill-2", "mj-alpine-bloom", "mj-alpine-bloom-2", "mj-alpine-valley-2", "mj-wild-meadow",
  "mj-summer-hills", "mj-summer-hills-2", "mj-flower-valley", "mj-grass-slope-2", "mj-spring-forest",
  "mj-spring-forest-2", "mj-spring-forest-3", "mj-hidden-falls", "mj-lake-daisies-2", "mj-sea-meadow",
  "mj-sea-meadow-2", "mj-open-meadow", "mj-open-meadow-2", "mj-golden-meadow", "mj-golden-meadow-2",
  "mj-lavender-meadow", "mj-lavender-meadow-2", "mj-ink-tree-2", "lavender", "stone-ring", "ice-cave", "ice-arch",
  "basalt", "waterfall", "light-isle", "palm-island", "shore-walk", "ribbon-canyon", "red-arch", "dune-wave",
  "chrome-ribbon-gold", "glass-flow-cobalt", "mj-prism-wave", "mj-prism-flower", "mj-prism-peak-2", "glass-rings",
  "glass-flow-emerald", "glass-flow-lilac", "chrome-ribbon-silver", "glass-flow-amber", "glass-flow-ruby",
  "glass-flow-pearl", "glass-flow-sunset", "liquid-metal-drop", "iridescent-wave", "gradient-orb-blue",
  "gradient-orb-peach", "silk-wave-orange", "smoke-blue", "ink-water", "glass-prism-light", "frosted-blobs",
  "chrome-blob-blue", "aurora-gradient", "soft-gradient-dawn", "soft-gradient-ocean", "soft-gradient-ember",
  "dark-motion-silk", "dark-motion-wave", "mj-teal-glass", "mj-teal-glass-2", "mj-teal-glass-3", "mj-teal-glass-4",
  "mj-teal-glass-5", "mj-teal-glass-6", "mj-teal-glass-7", "mj-teal-glass-8", "mj-teal-glass-9", "mj-teal-glass-10",
  "mj-teal-glass-11", "mj-teal-glass-12", "mj-teal-glass-13", "mj-blue-glass", "mj-blue-glass-2", "mj-blue-glass-3",
  "mj-blue-glass-4", "mj-blue-glass-5", "mj-blue-glass-6", "mj-blue-glass-7", "mj-blue-glass-8", "mj-blue-glass-9",
  "mj-blue-glass-10", "mj-blue-glass-11", "mj-blue-glass-12", "mj-blue-glass-13", "mj-blue-glass-14",
  "mj-blue-glass-15", "mj-blue-glass-16", "mj-blue-glass-17", "mj-blue-glass-18", "mj-blue-glass-19", "mj-ice-glass",
  "mj-ice-glass-2", "mj-ice-glass-3", "mj-ice-glass-4", "mj-ice-glass-5", "mj-ice-glass-6", "mj-ice-glass-7",
  "mj-ice-glass-8", "mj-ice-glass-9", "mj-ice-glass-10", "mj-ice-glass-11", "mj-amber-glass", "mj-amber-glass-2",
  "mj-amber-glass-3", "mj-amber-glass-4", "mj-amber-glass-5", "mj-amber-glass-6", "mj-amber-glass-7",
  "mj-ruby-glass", "mj-ruby-glass-2", "mj-ruby-glass-3", "mj-ruby-glass-4", "mj-ruby-glass-5", "mj-ruby-glass-6",
  "mj-ruby-glass-7", "mj-ruby-glass-8", "mj-ruby-glass-9", "mj-ruby-glass-10", "mj-ruby-glass-11",
  "mj-ruby-glass-12", "mj-rose-glass", "mj-rose-glass-2", "mj-rose-glass-3", "mj-rose-glass-4", "mj-rose-glass-5",
  "mj-rose-glass-6", "mj-violet-glass", "mj-violet-glass-2", "mj-violet-glass-3", "mj-violet-glass-4",
  "mj-violet-glass-5", "mj-green-glass", "mj-green-glass-2", "mj-green-glass-3", "mj-prism-butterfly",
  "mj-prism-butterfly-2", "mj-prism-butterfly-3", "mj-prism-flower-2", "mj-prism-flower-3", "mj-prism-flower-4",
  "mj-prism-jellyfish", "mj-prism-jellyfish-2", "mj-prism-jellyfish-3", "mj-prism-peak", "mj-prism-peak-3",
  "mj-prism-wave-2", "mj-prism-wave-3", "mj-prism-spheres", "mj-prism-spheres-2", "mj-prism-spheres-3",
  "mj-prism-spheres-4", "mj-prism-spheres-5", "mj-prism-spheres-6", "mj-prism-dunes", "mj-prism-dunes-2",
  "mj-prism-dunes-3", "mj-prism-dunes-4", "profile-light", "sprinter", "plaster-head", "swimmer", "mj-ink-hand",
  "statue-sky", "dancer", "marble-hand", "rim-motion", "surfer", "red-dress-dune", "straw-hat", "windswept",
  "ember-dancer-leap", "umbrella-rain", "rim-cobalt", "skater-pink", "high-dive", "arabesque", "rim-silver",
  "prism-profile", "prism-hands", "ember-runner", "prism-swimmer", "silhouette-sun", "diver-blue", "ballet-shadow",
  "swimmer-top", "mj-ember-bust", "mj-ember-bust-2", "mj-ember-hand", "mj-ember-hand-2", "mj-ember-dancer",
  "mj-ember-figure", "mj-ember-figure-2", "mj-ink-hand-2", "rim-rain", "silk-gown", "climber", "spin",
  "ribbon-dance", "horse", "owl", "mj-ink-butterfly", "mj-ink-butterfly-2", "whale", "cat", "jellyfish", "angelfish",
  "horse-mist", "black-swan", "red-fox", "stag", "mj-ink-cat", "hare", "lagoon-flamingo", "deer-mist", "fox-snow",
  "jelly-glow", "mj-ink-horse", "tree-frog", "morpho", "sill-cat", "butterfly", "koi-top", "ember-swan",
  "prism-moth", "ember-horse-run", "prism-bird", "whale-tail", "owl-dark", "butterfly-glass", "flamingo-pink",
  "dark-motion-horse", "mj-ember-horse", "mj-ember-horse-2", "mj-ember-butterfly", "mj-ember-butterfly-2",
  "mj-ink-cat-2", "pale-horse", "flamingo", "glass-poppy", "magnolia", "mj-blurred-peach-blooms", "lotus",
  "dandelion", "tulip", "fern", "lotus-glow", "mj-ink-rose", "tulip-rows", "mj-sunflowers", "mj-pink-cosmos",
  "glass-fern", "peony-dark", "prism-tulip", "poppy-hill", "prism-rose", "prism-daisy", "prism-orchid", "ember-lily",
  "glass-rose", "cosmos-field", "wild-meadow-close", "lotus-pond", "mj-pink-cosmos-2", "mj-pink-cosmos-3",
  "mj-pink-cosmos-4", "mj-sunflowers-2", "mj-sunflowers-3", "mj-ember-rose", "mj-ember-rose-2", "mj-ember-rose-3",
  "mj-ink-rose-2", "mj-blurred-lavender", "mj-blurred-lavender-2", "mj-blurred-blue-blooms",
  "mj-blurred-blue-blooms-2", "mj-blurred-poppies", "mj-blurred-peach-blooms-2", "mj-blurred-daisies",
  "mj-blurred-daisies-2", "mj-blurred-cosmos", "mj-blurred-cosmos-2", "mj-blurred-coral-blooms",
  "mj-blurred-yellow-blooms", "mj-blurred-yellow-blooms-2", "glass-lotus", "glass-tulip", "calla", "glasshouse",
  "white-orchid", "cherries", "glass-cube-light", "lemon-blue", "crystal-cluster", "seashell", "pear",
  "soft-spheres", "fx-pixel-island", "fx-contour-volcano", "blood-orange", "crystal-cave", "fx-stitch-strawberry",
  "fx-bricks-duck", "chrome-tulip", "iridescent-shell", "glass-chair", "chrome-heart", "pearl-spheres",
  "vinyl-light", "camera-old", "glass-bottle-sun", "crystal-cluster-pink", "gold-sphere", "mj-ink-coupe",
  "mj-ink-coupe-2", "cobalt-shard", "crystal-ring", "chrome-drop", "gold-ring", "chrome-flower", "chrome-knot",
  "inflated", "glass-torus", "jelly-cube", "ring-spheres", "nautilus", "sun-sphere", "hourglass", "sneaker",
  "wristwatch", "perfume", "milk-splash", "pomegranate", "feather", "spiral-stair", "arches", "greenhouse", "arcade",
  "white-tower", "adobe", "pavilion", "white-dome", "glass-house-forest", "lighthouse", "curve-wall", "brutal-pink",
  "spiral-ramp", "arch-shadows", "desert-house", "blue-stairs", "pool-villa", "tunnel", "glass-tower", "shell-stair",
  "oculus", "pink-wall",
] as const;

/** Text fonts, by their id, code 0, 1, 2… */
export const FONT_CODES = [
  "archivo", "syne", "unbounded", "anton", "bebas", "oswald", "dela", "climate", "bowlby", "rubikmono", "monoton",
  "bungee", "righteous", "krona", "michroma", "shrikhand", "abril", "bagel", "orbitron", "audiowide", "alfaslab",
  "chakra", "lobster", "grotesk", "inter", "manrope", "dmsans", "jakarta", "outfit", "sora", "geist", "figtree",
  "onest", "bricolage", "instrsans", "hanken", "schibsted", "montserrat", "poppins", "archivov", "familjen",
  "instrument", "playfair", "fraunces", "dmserif", "garamond", "cormorant", "caslon", "youngserif", "bodoni",
  "gloock", "italiana", "newsreader", "baskerville", "crimson", "dmseriftext", "pixel", "press2p", "vt323",
  "pixelify", "jersey", "tiny5", "dotgothic", "workbench", "doto", "sixtyfour", "micro5", "mono", "jetbrains",
  "plexmono", "geistmono", "dmmono", "majormono", "firacode", "martian", "caveat", "marker", "pacifico", "dancing",
  "homemade", "rocksalt", "nothingyou",
] as const;

/** Frames, by their code 0, 1, 2… */
export const FRAME_CODES = ["fill", "original", "1:1", "4:5", "9:16", "16:9", "3:2", "x2", "x3", "x4"] as const;

/** A layer's blend modes, by their code 0, 1, 2… */
export const BLEND_CODES = ["source-over", "multiply", "screen", "overlay", "soft-light", "darken", "lighten", "difference", "color", "luminosity"] as const;

/** A layer's mask kinds, by their code 0, 1, 2… */
export const MASK_CODES = ["none", "fade", "spot", "paint", "tone"] as const;

/** A tone mask's bands, by their code 0, 1, 2. */
export const BAND_CODES = ["shadows", "mids", "highlights"] as const;

/** A text block's alignments and placements, by their code 0, 1, 2. */
export const ALIGN_CODES = ["left", "center", "right"] as const;
export const PLACEMENT_CODES = ["over", "in", "inside"] as const;
