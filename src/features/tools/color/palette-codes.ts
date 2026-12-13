// The numbers links give the palettes from works in the shared pool (palette-pool.ts), in both tools: each tool's
// code numbers them by their place here (Backgrounds from 1, with 0 for none; Image Effects from 0, behind a flag).
// Backgrounds' 23 palettes come first, as its links have always named them. The list only ever grows: never reorder
// or remove an entry, or old links change meaning; a palette gone from the pool keeps its place, and a link naming it
// loses only that credit. A test checks that every palette in the pool has a place.

/** Palettes from works, by their post. */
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
