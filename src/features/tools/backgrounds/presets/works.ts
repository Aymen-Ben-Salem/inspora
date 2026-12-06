import type { EffectSetting } from "../effects/types";
import type { Crop, PresetDesign, WorkPreset } from "./types";

// The 34 presets made after works on Inspora (Marko's dd71277: each fitted side by side to its work's poster and
// clip, the settings carried over unchanged; his y-up focus is our y-down centre). Each is the post's slug, the
// crop of the work it was matched to, and the settings. Re-matched to the live posts by slug on 2026-12-05: all 34
// are public on Preview and production, with the media they were fitted to (ticket 05). The comment over each
// names the work as it was then; the tool shows the catalog's title and creator. Five that the team found too far
// from their works were fitted again on 2026-12-06, each marked "fitted again".

/** An effect as a preset has it on: its second setting 0.5 and its first modes unless given. */
const fx = (id: string, a: number, b = 0.5, modes: readonly number[] = []): EffectSetting => ({ id, a, b, modes });

const work = (post: string, crop: Crop, design: PresetDesign): WorkPreset => ({ kind: "work", id: post, post, crop, design });

export const WORK_PRESETS: readonly WorkPreset[] = [
  // Shader Dial by @raul_dronca
  work("shader-dial", [0.32, 0.3, 0.3, 0.43], { look: "satin", colours: ["#1c3526", "#3e5a43", "#a3aa8c", "#c3c4a8", "#cac9b0", "#d9d6c0"], size: 1.2, warp: 0.2, speed: 0.6, extra: 0.7, seed: 14, centre: [-0.3, -0.3], effects: [fx("grain", 0.3)] }),
  // Shader Credit Card by @raul_dronca
  work("7-8", [0.29, 0.28, 0.42, 0.46], { look: "satin", colours: ["#0b1a2e", "#0c2c2e", "#10403d", "#155248", "#2a7464", "#4aa08a"], size: 1, warp: 0.2, speed: 0.7, extra: 0.6, seed: 0, centre: [0.3, -0.2], effects: [fx("grain", 0.2)] }),
  // fluid illumination by @sashabirukoff
  work("fluid-illumination", [0, 0, 1, 1], { look: "halo", colours: ["#f7f7f7", "#9a90f0", "#6366da", "#36429e", "#272b74", "#22266a"], size: 1.05, warp: 0.05, speed: 0.6, extra: 0.1, seed: 0, centre: [0, 0], effects: [] }),
  // Abstract gradient by @its_sslvr
  work("2-3", [0.67, 0.17, 0.26, 0.66], { look: "flame", colours: ["#161618", "#3a3420", "#8a742e", "#d49848", "#f8c468", "#fff4d8"], size: 0.75, warp: 0.35, speed: 1, extra: 0.85, seed: 0, centre: [0, 0], effects: [fx("grain", 0.25)] }),
  // Morph. by @acream_1
  work("morph-shap", [0.12, 0.12, 0.76, 0.76], { look: "halo", colours: ["#ffffff", "#a9b8fb", "#bdc6fa", "#c9ccfa", "#d6d6fa", "#e4e3fb"], size: 1.2, warp: 0.35, speed: 0.8, extra: 0.35, seed: 3, centre: [0, 0], effects: [fx("grain", 0.25)] }),
  // Moving mountains by @nicforey
  work("moving-mountains", [0, 0, 1, 1], { look: "contours", colours: ["#0c0a06", "#3b3830", "#8f8a7d", "#d9d4c6", "#e8a93c"], size: 0.85, warp: 0.4, speed: 0.6, extra: 0.5, seed: 0, centre: [0, 0], effects: [] }),
  // Eleven v4 by @lorenzodossi
  work("eleven-v4", [0.15, 0.36, 0.28, 0.36], { look: "orb", colours: ["#fdfdfc", "#f8b8a0", "#ee8060", "#9a5038", "#34402a", "#1c281c"], size: 1.4, warp: 0, speed: 0.7, extra: 0, seed: 18, centre: [0, 0], effects: [] }),
  // voice model by @studiobakers
  work("voice-model", [0.22, 0.3, 0.58, 0.24], { look: "ribbons", colours: ["#fbfaf6", "#f59a3c", "#fbd0a4"], size: 1.3, warp: 0.7, speed: 0.8, extra: 0.5, seed: 0, centre: [0, 0], effects: [] }),
  // black hole.mp4 by @buildwithsid
  work("black-hole-mp4", [0.2, 0.15, 0.6, 0.7], { look: "halo", colours: ["#dcdcda", "#f6f6f4", "#a0a09e", "#5a5a58", "#1a1a1a"], size: 1.4, warp: 0.85, speed: 0.6, extra: 0.5, seed: 0, centre: [0.3, -0.05], effects: [fx("ascii", 0.05, 0.45, [1, 2])] }),
  // LookAway iOS by @kushsolitary
  work("lookaway-ios", [0, 0, 0.095, 1], { look: "horizon", colours: ["#5862c0", "#8a6ebd", "#b17bb7", "#d9819e", "#f29d82", "#f2b878"], size: 1.2, warp: 0.1, speed: 0.6, extra: 0.5, seed: 0, centre: [0, 0], effects: [] }),
  // Shader Mixer by @raul_dronca
  work("6-3", [0.4, 0.365, 0.2, 0.27], { look: "satin", colours: ["#92a9cb", "#9db6d5", "#a5bdda", "#b2c6e1", "#c1d3e6", "#d3e0ed"], size: 1.3, warp: 0.25, speed: 0.5, extra: 0, seed: 26, centre: [0.8, -0.3], effects: [] }),
  // AI prompt bar by @socoloffalex
  work("ai-prompt-bar", [0.14, 0.5, 0.86, 0.42], { look: "horizon", colours: ["#eee7e2", "#ebc7bd", "#e8a38a", "#e67f3b", "#e8901c", "#eeb040"], size: 1.3, warp: 0.6, speed: 0.6, extra: 0.5, seed: 7, centre: [-0.2, -0.45], effects: [] }),
  // 3D gradient cards by @basit_designs
  work("3d-gradient-cards", [0.335, 0.24, 0.33, 0.52], { look: "halo", colours: ["#f29a42", "#f0c04a", "#b8ac40", "#7a922c", "#46681c", "#244512"], size: 1.8, warp: 0.3, speed: 0.6, extra: 0.8, seed: 0, centre: [0, 0.15], effects: [] }),
  // Soft glass workspace picker. by @kylethacker
  work("soft-glass-workspace-picker", [0.905, 0, 0.095, 1], { look: "horizon", colours: ["#fdca97", "#fbc47c", "#c09070", "#4a3c4c", "#2f1e1f", "#2d1917"], size: 1.4, warp: 0.1, speed: 0.4, extra: 0.5, seed: 0, centre: [0, 0], effects: [fx("grain", 0.15)] }),
  // Dither Cards by @praveenisomer
  work("dither-cards", [0, 0.55, 0.2, 0.45], { look: "silk", colours: ["#dadada", "#6a6a6a"], size: 1.2, warp: 0.4, speed: 0.5, extra: 0.5, seed: 2, centre: [0, 0], effects: [fx("dither", 1, 0.65)] }),
  // data security UI by @thebatukara
  work("data-security-ui", [0.375, 0.16, 0.255, 0.68], { look: "horizon", colours: ["#dde1d9", "#fb8458", "#f0e0e0", "#74b4fb", "#3188f7", "#2a80f6"], size: 0.6, warp: 0, speed: 0.4, extra: 0.5, seed: 0, centre: [0, -0.1], effects: [] }),
  // Liquid metal button by @tojawuzik
  work("1-31", [0.25, 0.25, 0.5, 0.5], { look: "ring", colours: ["#1e1d21", "#fff1dc", "#ffffff", "#e2ebff"], size: 1.22, warp: 0.1, speed: 0.8, extra: 1, seed: 5, centre: [0, 0], effects: [] }),
  // glass circle with a gradient by @studiobakers
  work("glass-circle-with-a-gradient", [0.43, 0.229, 0.353, 0.25], { look: "horizon", colours: ["#363c58", "#4a5272", "#a0a8bc", "#c87848", "#0e0c16", "#08070c"], size: 0.75, warp: 0.1, speed: 0.4, extra: 0.5, seed: 0, centre: [0, -0.25], effects: [] }),
  // DayDream Studio by @david_visuals_
  work("daydream-studio", [0, 0, 1, 1], { look: "flame", colours: ["#0168ec", "#0a80f6", "#30a8fa", "#7accfc", "#c4eafd", "#f4fbff"], size: 1.5, warp: 0.9, speed: 0.4, extra: 0.9, seed: 1, centre: [0, -0.3], effects: [] }),
  // onboarding flow by @nickpylll
  work("onboarding-flow", [0.31, 0.42, 0.38, 0.42], { look: "horizon", colours: ["#ffffff", "#c8eefd", "#30cbfd", "#0cc0fc", "#08a8fb", "#0a7ef6"], size: 1.75, warp: 0.25, speed: 0.6, extra: 0.5, seed: 0, centre: [0, 0.25], effects: [] }),
  // Shader Stamps by @raul_dronca
  work("1-14", [0.375, 0.44, 0.095, 0.17], { look: "satin", colours: ["#a45c3a", "#b0714b", "#bb835d", "#c29570", "#c7a580", "#ceb592"], size: 1.5, warp: 0.2, speed: 0.5, extra: 0.1, seed: 14, centre: [0, 0], effects: [fx("grain", 0.35)] }),
  // Experimental visual cards by @basit_designs
  work("experimental-visual-cards", [0.365, 0.33, 0.275, 0.38], { look: "halo", colours: ["#efe0c8", "#d6dab2", "#b0d59e", "#86cca9", "#62c2b2", "#55bec6"], size: 1.7, warp: 0.3, speed: 0.5, extra: 1, seed: 0, centre: [0, 0], effects: [] }),
  // soft + fluid systems by @ayushsoni_io
  work("soft-fluid-systems", [0, 0, 1, 1], { look: "silk", colours: ["#6a6ee0", "#a8b0f0", "#d8b8e8", "#f2b8a0", "#f8a050", "#f08a30"], size: 1.6, warp: 0.3, speed: 0.4, extra: 0.5, seed: 6, centre: [0.5, 0.8], effects: [fx("grain", 0.25)] }),
  // Blurry Pioneer interfaces by @studiobakers
  work("blurry-pioneer-interfaces", [0, 0, 1, 1], { look: "horizon", colours: ["#6c7690", "#857f99", "#b48896", "#6e5463", "#221e24", "#100e0f"], size: 2, warp: 0.3, speed: 0.4, extra: 0.5, seed: 0, centre: [0, 0.3], effects: [fx("grain", 0.35)] }),
  // Grok Bot can talk now by @bot
  // fitted again: the saturated violet with the grainy orchid glow at the poster's right edge (peach in the clip)
  work("grok-bot-can-talk-now", [0.84, 0.05, 0.16, 0.7], { look: "drift", colours: ["#8454ee", "#8a59ee", "#8a59ee", "#a466f0", "#c57be6", "#e9b8c4"], size: 1.2, warp: 0.5, speed: 0.4, extra: 0.4, seed: 17, centre: [0, 0], effects: [fx("grain", 0.45)] }),
  // Liquid glass by @theatashka
  work("3-6", [0.12, 0, 0.88, 0.45], { look: "folio", colours: ["#a31920", "#a81b24", "#b01e28", "#bd232f"], size: 1, warp: 0.15, speed: 0.4, extra: 0.5, seed: 2, centre: [0, 0], effects: [] }),
  // travel app by @FarzadGodarz
  // fitted again: the sky card's cyan fading into the white haze along its bottom
  work("travel-app", [0.2, 0.14, 0.6, 0.32], { look: "horizon", colours: ["#4cc0e6", "#5ec8ea", "#93d7f2", "#c7ebfa", "#e9f8ff"], size: 2, warp: 0.4, speed: 0.4, extra: 0.5, seed: 0, centre: [0, 0.5], effects: [] }),
  // A bento card by @disarto_max
  // fitted again: swaths of square white dots on black, dense in their cores, across the whole work
  work("1-40", [0, 0, 1, 1], { look: "satin", colours: ["#000000", "#000000", "#3a3a3a", "#d0d0d0", "#ffffff"], size: 1.4, warp: 0.7, speed: 0.5, extra: 0.5, seed: 6, centre: [-0.3, 0], effects: [fx("dither", 1, 0.8, [2])] }),
  // liquid metal by @BrettFromDJ
  work("iquid-metal", [0.36, 0.27, 0.29, 0.47], { look: "ring", colours: ["#000000", "#8a8f97", "#ffffff", "#b8bcc4"], size: 1.45, warp: 0, speed: 0.7, extra: 0.2, seed: 0, centre: [0, 0], effects: [] }),
  // elemental cards. by @kaolti
  // fitted again: the Ember card's fire, tall over a hot base in a deep red glow
  work("elemental-cards", [0.39, 0.12, 0.24, 0.22], { look: "flame", colours: ["#2a0908", "#4a0e0b", "#a82812", "#e8582c", "#f8b494", "#ffeadf"], size: 1.3, warp: 0, speed: 1, extra: 1, seed: 7, centre: [0, 0], effects: [fx("bloom", 0.6, 0.55)] }),
  // Look Away preview by @kushsolitary
  // fitted again: the wallpaper's navy corner behind one great curve of orange with a golden rim
  work("look-away-preview", [0, 0, 1, 1], { look: "satin", colours: ["#071b2f", "#f08935", "#f7a43c", "#fcbe43", "#ee8a35", "#d95e26"], size: 1.4, warp: 0.2, speed: 0.4, extra: 0.5, seed: 3, centre: [0.9, 0.9], effects: [] }),
  // Mobile Gradient UI by @basit_designs
  work("mobile-gradient", [0.39, 0.33, 0.23, 0.38], { look: "halo", colours: ["#000000", "#1d1a8a", "#2a4cff", "#35a8e0", "#9fe6d0"], size: 1.6, warp: 1, speed: 0.6, extra: 0.9, seed: 0, centre: [0, -0.1], effects: [fx("bloom", 0.6, 0.7)] }),
  // Maple Research cards by @ayushsoni_io
  work("maple-research-cards", [0.125, 0.37, 0.36, 0.45], { look: "silk", colours: ["#000000", "#000000", "#1a2470", "#3a48c8", "#a8acd0", "#e8e8f0"], size: 0.5, warp: 0.7, speed: 0.5, extra: 0.5, seed: 8, centre: [0, 0], effects: [fx("ascii", 0, 0, [1, 1])] }),
  // Agent cards by @0xSphere
  work("agent-cards", [0.24, 0.665, 0.52, 0.18], { look: "horizon", colours: ["#5b5c98", "#6466b8", "#727bef", "#8ba3fc", "#a9bcfb"], size: 1.8, warp: 0.4, speed: 0.7, extra: 0.5, seed: 0, centre: [0, 0], effects: [] }),
];
