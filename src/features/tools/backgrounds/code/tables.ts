// The numbers a link gives looks, effects, presets, palettes and frames. A link stores a number, never a place
// in a menu, so these lists only ever grow: never reorder, rename or remove an entry, or old links change
// meaning. Something gone keeps its place here; a link naming it then fails to read (a look or an effect) or
// loses that credit (a preset or a palette). A list longer than its byte allows needs a new link version.

/** Looks, by their code 0, 1, 2… */
export const LOOK_CODES = [
  "folio", "wash", "frost", "beam", "dune", "haze", "caustics", "blinds",
  "mesh", "silk", "satin", "aurora", "orb", "horizon", "chrome", "ribbons", "halo", "ring", "swirl", "flame",
  "contours", "liquid", "eclipse", "rays", "drift", "edge", "bokeh",
] as const;

/** Effects, by their code 0, 1, 2… */
export const EFFECT_CODES = [
  "droste", "smear", "reeds", "ripple", "card", "bloom", "prism", "drops", "motes", "soap", "mercury", "shade",
  "shatter", "halation", "rain", "blocks", "vignette",
  "pixel", "halftone", "dither", "ascii", "engrave", "torch", "isolines", "misprint", "lenticular", "scan", "relief",
  "grain",
] as const;

/** Presets, by their code 1, 2, 3… (0 is no preset): Inspora's 54, then the 34 after works (by post). */
export const PRESET_CODES = [
  "folio", "reading-room", "blue-hour-paper", "morning-wash", "sea-glass", "window-seat", "cold-room", "studio-light",
  "late-gallery", "dune-noon", "ash-dune", "paper-halo", "quiet-satin", "soft-mesh", "ink-satin", "night-print",
  "copper", "molten-gold", "night-steel", "clear-glass", "sage-glass", "eclipse", "emerald-crescent", "first-light",
  "paper-eclipse", "starburst", "light-leak", "teal-void", "paper-rays", "petal-haze", "tea-haze", "ember-haze",
  "mist-haze", "wild-bloom", "paper-storm", "cherry-soda", "voltage", "night-drive", "prism-field", "sour-lime",
  "tangerine", "dusk-veil", "tide-pool", "ice-shelf", "late-sun", "charcoal", "pink-pulse", "furnace", "violet-glow",
  "ultraviolet", "agent-glow", "city-lights", "pool-light", "afternoon",
  "shader-dial", "7-8", "fluid-illumination", "2-3", "morph-shap", "moving-mountains", "eleven-v4", "voice-model",
  "black-hole-mp4", "lookaway-ios", "6-3", "ai-prompt-bar", "3d-gradient-cards", "soft-glass-workspace-picker",
  "dither-cards", "data-security-ui", "1-31", "glass-circle-with-a-gradient", "daydream-studio", "onboarding-flow",
  "1-14", "experimental-visual-cards", "soft-fluid-systems", "blurry-pioneer-interfaces", "grok-bot-can-talk-now",
  "3-6", "travel-app", "1-40", "iquid-metal", "elemental-cards", "look-away-preview", "mobile-gradient",
  "maple-research-cards", "agent-cards",
] as const;

/** Palettes from works (the shared pool), by their post, code 1, 2, 3… (0 is no palette). */
export const PALETTE_CODES = [
  "7-8", "fluid-illumination", "2-3", "mesh-gradients", "morph-shap", "1-43", "3d-gradient-cards", "soft-fluid-systems",
  "eleven-v4", "voice-model", "maple-research-cards", "mobile-gradient", "ui-cards", "experimental-visual-cards",
  "ai-prompt-bar", "1-15", "composer-mockup", "daydream-studio", "lookaway-ios", "grok-bot-can-talk-now",
  "data-security-ui", "look-away-preview", "elemental-cards",
  // the shared pool's palettes after those 23 (more-palettes.ts), in its order
  "footer-section", "fitness-and-healthcare-brand", "minimalist-quantum", "storage-scanne", "day-night-toggle",
  "hero-section1", "heart-rate-tracker", "grassland-special", "shark-on-vacation", "crumpled-piece-of-paper",
  "postage-stamps", "progressive-blur", "holo-3d-card-effect", "liquid-glass", "product-comps", "1-50", "5-2", "1-8",
  "x-post-cards", "run-to-the-hills", "scenic-footer-section", "hero-section", "i-will-survive", "1-40", "4-8", "1-25",
  "1-visualexploration", "wafer-page", "ai-agent-dashboard", "pixel-art-farm", "pigeon-online", "black-hole-mp4",
  "dither-cards", "medicine-to-my-soul", "dither-and-ascii-card", "6-4", "club-playing-cards", "quartr-meta",
  "horse-racing", "chasing", "brand-work", "4-4", "kayaks-on-the-water", "shark-ascii-animation", "moving-mountains",
  "train-animation", "stamp-style-cards", "glyphblue", "discord-and-liveblocks-ui-cards", "github-contribution-graph",
  "ai-visual-platform", "fluid-liquid-card-carousel", "feature-menu", "3-7", "1-14", "1-33", "mega-menu", "7-7",
  "vintage-stamp-collage", "ticket-stub", "1-46", "auracore-landing-page", "1-4", "glass-recorder",
  "portfolio-gameboy", "photo-download-ui-design", "2-8", "4-6", "2-5", "1-18", "3-6", "progress-bar-animation",
  "interactive-footer", "i-want-to-run-again", "onboarding", "onboarding-flow", "1-9", "1-56", "bright-candy-icons",
  "1-22", "7-3", "7-2", "1-49", "2-2",
] as const;

/** Named frames, by their code 0, 1, 2…; a custom size is CUSTOM_FRAME_CODE, its width and height following. */
export const FRAME_CODES = ["fill", "16:9", "4:3", "1:1", "4:5", "9:16", "hero", "card", "phone", "xhead", "signin", "desktop"] as const;

export const CUSTOM_FRAME_CODE = 255;
