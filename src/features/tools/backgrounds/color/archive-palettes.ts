import { chromaOf, hexToOklab } from "./oklab";

/** A palette taken from a work on Inspora: five colours of its poster, darkest first, credited to its post. */
export type ArchivePalette = { post: string; colours: readonly string[] };

/**
 * The 23 palettes from works on Inspora (dd71277: a five-colour k-means of each work's poster). The Colours panel
 * offers them and Remix draws from them; each is credited to its work ("Colours from") while the design's colours
 * are still all its own. A palette shows only while its post is public (the catalog says, on the server). The
 * work's title and creator come from the catalog, never from here.
 */
export const ARCHIVE_PALETTES: readonly ArchivePalette[] = [
  // Shader Credit Card by @raul_dronca
  { post: "7-8", colours: ["#0b252d", "#114441", "#457972", "#bdc3c4", "#fefefe"] },
  // fluid illumination by @sashabirukoff
  { post: "fluid-illumination", colours: ["#293383", "#5657c6", "#8581ec", "#beb1f8", "#f6f5f7"] },
  // Abstract gradient by @its_sslvr
  { post: "2-3", colours: ["#1b1b19", "#73633c", "#f29f8d", "#f1cfc4", "#f3f1f5"] },
  // mesh gradients by @eyexayuh
  { post: "mesh-gradients", colours: ["#0151fe", "#0384f7", "#2ca6dd", "#83afc7", "#e5b6bc"] },
  // Morph. by @acream_1
  { post: "morph-shap", colours: ["#a7b5f7", "#c1c9fa", "#d7dafb", "#eef1fb", "#fefeff"] },
  // Emotion Shader by @raul_dronca
  { post: "1-43", colours: ["#75a7ca", "#a1c1d9", "#bcd4e3", "#e6eaec", "#f5f3f1"] },
  // 3D gradient cards by @basit_designs
  { post: "3d-gradient-cards", colours: ["#391226", "#643fb6", "#6e7f2c", "#d9a14f", "#efeeee"] },
  // soft + fluid systems by @ayushsoni_io
  { post: "soft-fluid-systems", colours: ["#7170ce", "#e17849", "#e1a2ac", "#f3aa6c", "#c4b7e7"] },
  // Eleven v4 by @lorenzodossi
  { post: "eleven-v4", colours: ["#283c26", "#7d5b42", "#b9907b", "#c1cecf", "#fbfafa"] },
  // voice model by @studiobakers
  { post: "voice-model", colours: ["#fab169", "#d2d2cf", "#f9d4ae", "#eceee6", "#fefefd"] },
  // Maple Research cards by @ayushsoni_io
  { post: "maple-research-cards", colours: ["#040408", "#21222a", "#1056f5", "#909ebc", "#e5e5e5"] },
  // Mobile Gradient UI by @basit_designs
  { post: "mobile-gradient", colours: ["#06070f", "#2b3e5e", "#8896cb", "#ecebec", "#fdfdfd"] },
  // UI cards by @basit_designs
  { post: "ui-cards", colours: ["#4a2d31", "#427ac3", "#c4936e", "#baaed4", "#f1f3f4"] },
  // Experimental visual cards by @basit_designs
  { post: "experimental-visual-cards", colours: ["#cc94ee", "#72c4ad", "#c3d6a8", "#e7e7eb", "#f7f8f9"] },
  // AI prompt bar by @socoloffalex
  { post: "ai-prompt-bar", colours: ["#9d877a", "#e88238", "#e8ab90", "#f3ded3", "#fdf7f3"] },
  // New Calendly logo by @mikesmith187
  { post: "1-15", colours: ["#164c80", "#6ea8df", "#f3c474", "#bdc9dd", "#ebddd5"] },
  // composer mockup by @SebCornelius
  { post: "composer-mockup", colours: ["#1f1d1e", "#4a556b", "#9c5a68", "#687386", "#e37f69"] },
  // DayDream Studio by @david_visuals_
  { post: "daydream-studio", colours: ["#037af4", "#27acfa", "#67cafc", "#a5e3fd", "#e6f6fe"] },
  // LookAway iOS by @kushsolitary
  { post: "lookaway-ios", colours: ["#1c1819", "#443138", "#5e62bd", "#a773a5", "#e59f7f"] },
  // Grok Bot can talk now by @bot
  { post: "grok-bot-can-talk-now", colours: ["#0a0a0a", "#9a65ef", "#c198b9", "#dbd5e1", "#f8f7f8"] },
  // data security UI by @thebatukara
  { post: "data-security-ui", colours: ["#131214", "#36373b", "#3d91f5", "#b08d82", "#d7d9d5"] },
  // Look Away preview by @kushsolitary
  { post: "look-away-preview", colours: ["#572f0b", "#8f5a2b", "#d45b25", "#b79a83", "#ef9334"] },
  // elemental cards. by @kaolti
  { post: "elemental-cards", colours: ["#0e0606", "#2e0b09", "#832922", "#c85c54", "#da9286"] },
];

export function archivePalette(post: string | null | undefined): ArchivePalette | undefined {
  return post ? ARCHIVE_PALETTES.find((palette) => palette.post === post) : undefined;
}

/**
 * Remix draws only from palettes with real colour in them (three colours or more past a little chroma): a mostly
 * white interface screenshot makes a muddy background.
 */
export function isRichPalette(colours: readonly string[]): boolean {
  return colours.filter((colour) => chromaOf(hexToOklab(colour)) > 0.05).length >= 3;
}
