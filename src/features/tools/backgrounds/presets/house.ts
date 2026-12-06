import type { EffectSetting } from "../effects/types";
import type { HousePreset, HousePresetGroup, PresetDesign } from "./types";

// Inspora's 54 house presets (Marko's dd71277, the settings carried over unchanged; his y-up focus is our y-down
// centre). 43 are listed in the presets sidebar, as in his picker; the other 11 are kept but not listed. Folio,
// the first, opens the tool. Grain, Bold and Studio are the sidebar's groups.
// Eleven of his were tuned by eye against another studio's stills. On 2026-12-06 they got colours of our own, the
// rest of their settings kept; five were renamed to match (Copper, Molten Gold, Sage Glass, Emerald Crescent and
// Teal Void were Violet Chrome, Molten Red, Blue Glass, Blue Crescent and Violet Void).

/** An effect as a preset has it on: its second setting 0.5 and its first modes unless given. */
const fx = (id: string, a: number, b = 0.5, modes: readonly number[] = []): EffectSetting => ({ id, a, b, modes });

const house = (id: string, name: string, group: HousePresetGroup, listed: boolean, design: PresetDesign): HousePreset => ({ kind: "house", id, name, group, listed, design });

export const HOUSE_PRESETS: readonly HousePreset[] = [
  house("folio", "Folio", "Studio", true, { look: "folio", colours: ["#d9d4cb", "#e9e5dd", "#f4f1ea", "#fbfaf6"], size: 1, warp: 0.35, speed: 0.35, extra: 0.3, seed: 0, centre: [0, 0], effects: [fx("grain", 0.18)] }),
  house("reading-room", "Reading Room", "Studio", false, { look: "folio", colours: ["#cfc6b8", "#e2d9ca", "#efe8dc", "#f8f4ec"], size: 1.2, warp: 0.5, speed: 0.3, extra: 0.2, seed: 3, centre: [-0.2, -0.1], effects: [fx("grain", 0.2)] }),
  house("blue-hour-paper", "Blue Hour Paper", "Studio", false, { look: "folio", colours: ["#c9cfd8", "#dde2ea", "#ecf0f5", "#f8fafc"], size: 1, warp: 0.3, speed: 0.35, extra: 0.7, seed: 5, centre: [0, 0], effects: [fx("grain", 0.15)] }),
  house("morning-wash", "Morning Wash", "Studio", false, { look: "wash", colours: ["#f6f3ec", "#e7c9b8", "#c9d6e3", "#e3dcc0"], size: 1, warp: 0.45, speed: 0.3, extra: 0.5, seed: 1, centre: [0, 0], effects: [fx("grain", 0.15)] }),
  house("sea-glass", "Sea Glass", "Studio", false, { look: "wash", colours: ["#f3f6f4", "#bcd8d0", "#9fbfc9", "#e5ede6"], size: 1.1, warp: 0.4, speed: 0.3, extra: 0.4, seed: 4, centre: [0, 0], effects: [fx("grain", 0.15)] }),
  house("window-seat", "Window Seat", "Studio", false, { look: "frost", colours: ["#eef0f3", "#c8d3e6", "#f0d9cf", "#fafafa"], size: 1.2, warp: 0.2, speed: 0.4, extra: 0.6, seed: 2, centre: [0.2, 0], effects: [] }),
  house("cold-room", "Cold Room", "Studio", false, { look: "frost", colours: ["#e8edf0", "#a9bccb", "#d6dfe4", "#f7f9fa"], size: 1, warp: 0.25, speed: 0.4, extra: 0.7, seed: 6, centre: [0, 0], effects: [] }),
  house("studio-light", "Studio Light", "Studio", true, { look: "beam", colours: ["#e6e2dc", "#efebe5", "#f8f6f2", "#fffdf8"], size: 1, warp: 0.15, speed: 0.3, extra: 0.35, seed: 0, centre: [0, 0], effects: [fx("grain", 0.15)] }),
  house("late-gallery", "Late Gallery", "Studio", false, { look: "beam", colours: ["#d8cfc4", "#e7d8c6", "#f3e5d0", "#fbf3e6"], size: 1.2, warp: 0.2, speed: 0.3, extra: 0.6, seed: 2, centre: [0.1, 0], effects: [fx("grain", 0.18)] }),
  house("dune-noon", "Dune Noon", "Studio", true, { look: "dune", colours: ["#d9c7ad", "#e7d8c2", "#f2e8d8", "#fbf6ee"], size: 1, warp: 0.4, speed: 0.25, extra: 0.3, seed: 2, centre: [0, 0], effects: [fx("grain", 0.18)] }),
  house("ash-dune", "Ash Dune", "Studio", false, { look: "dune", colours: ["#b9b6b1", "#d2cfca", "#e6e4e0", "#f6f5f3"], size: 1.1, warp: 0.45, speed: 0.25, extra: 0.2, seed: 7, centre: [0, 0], effects: [fx("grain", 0.2)] }),
  house("paper-halo", "Paper Halo", "Studio", false, { look: "halo", colours: ["#f6f4ef", "#e9e4f2", "#cfc6ea", "#a99fd8"], size: 1.45, warp: 0.5, speed: 0.4, extra: 0.8, seed: 0, centre: [0, 0], effects: [fx("grain", 0.15)] }),
  house("quiet-satin", "Quiet Satin", "Studio", true, { look: "satin", colours: ["#cfcac2", "#e1ddd6", "#efece7", "#faf9f6"], size: 1, warp: 0.2, speed: 0.4, extra: 0.3, seed: 1, centre: [0, 0], effects: [fx("grain", 0.15)] }),
  house("soft-mesh", "Soft Mesh", "Studio", false, { look: "mesh", colours: ["#f5efe6", "#e8d3c8", "#d5dbe8", "#efe6d0"], size: 1, warp: 0.5, speed: 0.35, extra: 0.5, seed: 2, centre: [0, 0], effects: [fx("grain", 0.12)] }),
  house("ink-satin", "Ink Satin", "Studio", false, { look: "satin", colours: ["#121212", "#262626", "#3d3d3d", "#767676", "#d9d9d9"], size: 1, warp: 0.25, speed: 0.45, extra: 0.5, seed: 4, centre: [0, 0], effects: [fx("grain", 0.2)] }),
  house("night-print", "Night Print", "Studio", true, { look: "folio", colours: ["#1a1a1c", "#25252a", "#33333a", "#4a4a52"], size: 1, warp: 0.4, speed: 0.35, extra: 0.25, seed: 2, centre: [0, 0], effects: [fx("grain", 0.2)] }),
  house("copper", "Copper", "Studio", true, { look: "liquid", colours: ["#060302", "#3a1206", "#b04a1c", "#f08a50", "#ffe2c8"], size: 1, warp: 0.5, speed: 0.4, extra: 0.6, seed: 0, centre: [0, 0], effects: [fx("grain", 0.15)] }),
  house("molten-gold", "Molten Gold", "Studio", true, { look: "liquid", colours: ["#070403", "#2e1604", "#8a4a08", "#e09a24", "#fff1c4"], size: 1.1, warp: 0.7, speed: 0.4, extra: 0.75, seed: 3, centre: [0, 0], effects: [fx("grain", 0.15)] }),
  house("night-steel", "Night Steel", "Studio", true, { look: "liquid", colours: ["#030304", "#121317", "#3a3d44", "#a9adb5", "#fff6ec"], size: 0.9, warp: 0.3, speed: 0.35, extra: 0.85, seed: 5, centre: [0, 0], effects: [fx("grain", 0.12)] }),
  house("clear-glass", "Clear Glass", "Studio", true, { look: "liquid", colours: ["#f6f5f2", "#e7e5e0", "#cbc8c1", "#2b2a28"], size: 1, warp: 0.5, speed: 0.35, extra: 0.7, seed: 1, centre: [0, 0], effects: [] }),
  house("sage-glass", "Sage Glass", "Studio", true, { look: "liquid", colours: ["#f2f5f0", "#d8e6d8", "#a3c7ad", "#3f8a63"], size: 1.1, warp: 0.6, speed: 0.35, extra: 0.6, seed: 2, centre: [0, 0], effects: [] }),
  house("eclipse", "Eclipse", "Studio", true, { look: "eclipse", colours: ["#030304", "#141417", "#5f5d62", "#d9d4cc", "#ffffff"], size: 1, warp: 0.4, speed: 0.35, extra: 0.3, seed: 0, centre: [0, 0], effects: [fx("grain", 0.18)] }),
  house("emerald-crescent", "Emerald Crescent", "Studio", true, { look: "eclipse", colours: ["#020605", "#073a2a", "#14a072", "#9dffd6"], size: 1.7, warp: 0.3, speed: 0.3, extra: 0.75, seed: 0, centre: [0, 0.9], effects: [fx("grain", 0.2)] }),
  house("first-light", "First Light", "Studio", true, { look: "eclipse", colours: ["#060308", "#33102e", "#d8506e", "#ff9e7a", "#ffe8cc"], size: 1.9, warp: 0.5, speed: 0.3, extra: 0.6, seed: 0, centre: [-0.3, 1], effects: [fx("grain", 0.2)] }),
  house("paper-eclipse", "Paper Eclipse", "Studio", true, { look: "eclipse", colours: ["#f4f3f0", "#d8dcef", "#9fb0ff", "#ff9a7a"], size: 1.2, warp: 0.4, speed: 0.35, extra: 0.4, seed: 0, centre: [0, 0], effects: [fx("grain", 0.12)] }),
  house("starburst", "Starburst", "Studio", true, { look: "rays", colours: ["#040405", "#18181c", "#5e5e66", "#d6d6dc", "#ffffff"], size: 1, warp: 0.5, speed: 0.35, extra: 0.25, seed: 0, centre: [0, 0], effects: [fx("grain", 0.2)] }),
  house("light-leak", "Light Leak", "Studio", true, { look: "rays", colours: ["#050302", "#3a0d05", "#d2401a", "#ff9a3c", "#fff0d0"], size: 1.6, warp: 0.5, speed: 0.35, extra: 0.1, seed: 2, centre: [0.6, -1], effects: [fx("grain", 0.22)] }),
  house("teal-void", "Teal Void", "Studio", true, { look: "rays", colours: ["#020506", "#06222a", "#0f6f7a", "#7fe0e0"], size: 1.4, warp: 0.9, speed: 0.3, extra: 1, seed: 1, centre: [0, 0], effects: [fx("grain", 0.2)] }),
  house("paper-rays", "Paper Rays", "Studio", true, { look: "rays", colours: ["#f6f4ef", "#e7d9f2", "#c3b2ec", "#8f7ce0"], size: 1.2, warp: 0.5, speed: 0.35, extra: 0.3, seed: 0, centre: [0, -1], effects: [fx("grain", 0.12)] }),
  house("petal-haze", "Petal Haze", "Grain", true, { look: "haze", colours: ["#f4efe9", "#e79cc8", "#a6d86a", "#b9c8ee", "#f3c58e"], size: 1, warp: 0.5, speed: 0.35, extra: 0.55, seed: 7, centre: [0, 0], effects: [fx("grain", 0.7, 0.72)] }),
  house("tea-haze", "Tea Haze", "Grain", true, { look: "haze", colours: ["#e9e4d4", "#2f6b4f", "#c9b98a", "#7f9a6a", "#e6c46a"], size: 1, warp: 0.5, speed: 0.35, extra: 0.5, seed: 11, centre: [0, 0], effects: [fx("grain", 0.7, 0.72)] }),
  house("ember-haze", "Ember Haze", "Grain", true, { look: "haze", colours: ["#dfe3ea", "#f2522e", "#8aa4b8", "#e8b8a8"], size: 1, warp: 0.5, speed: 0.35, extra: 0.8, seed: 21, centre: [0, 0], effects: [fx("grain", 0.7, 0.72)] }),
  house("mist-haze", "Mist Haze", "Grain", true, { look: "haze", colours: ["#eceaf2", "#b9b4e6", "#7d86c8", "#f1e3d8", "#f7c98a"], size: 1, warp: 0.5, speed: 0.35, extra: 0.5, seed: 4, centre: [0, 0], effects: [fx("grain", 0.7, 0.72)] }),
  house("wild-bloom", "Wild Bloom", "Grain", true, { look: "swirl", colours: ["#05060f", "#1c2a8c", "#5b3fd8", "#c06bff", "#ffd6f5"], size: 1, warp: 0.5, speed: 0.3, extra: 0.5, seed: 3, centre: [0, 0], effects: [fx("smear", 0.7, 0.5, [1]), fx("grain", 0.5, 0.7)] }),
  house("paper-storm", "Paper Storm", "Grain", true, { look: "silk", colours: ["#f3efe8", "#9cc3e6", "#f2b3c7", "#f5d98a", "#6f8fd6"], size: 1, warp: 0.8, speed: 0.3, extra: 0.5, seed: 3, centre: [0, 0], effects: [fx("smear", 0.65, 0.6, [1]), fx("grain", 0.6, 0.75)] }),
  house("cherry-soda", "Cherry Soda", "Bold", true, { look: "drift", colours: ["#ffffff", "#ff2a3d", "#ff8ad8", "#a9d6ff"], size: 1, warp: 0.8, speed: 0.35, extra: 0.7, seed: 5, centre: [0, 0], effects: [fx("grain", 0.55, 0.7)] }),
  house("voltage", "Voltage", "Bold", true, { look: "drift", colours: ["#0a0018", "#5b2bff", "#ff2bd6", "#2be8ff"], size: 1, warp: 0.7, speed: 0.35, extra: 0.5, seed: 3, centre: [0, 0], effects: [fx("grain", 0.55, 0.7)] }),
  house("night-drive", "Night Drive", "Bold", true, { look: "drift", colours: ["#ffe14d", "#ff6b1a", "#e0205a", "#3a0a5a", "#07020f"], size: 1, warp: 0.6, speed: 0.35, extra: 0.3, seed: 2, centre: [0, 0], effects: [fx("grain", 0.55, 0.7)] }),
  house("prism-field", "Prism Field", "Bold", true, { look: "drift", colours: ["#ffb03a", "#ffe14d", "#28e07a", "#1a6bff", "#140b33"], size: 1, warp: 0.8, speed: 0.35, extra: 0.8, seed: 9, centre: [0, 0], effects: [fx("grain", 0.55, 0.7)] }),
  house("sour-lime", "Sour Lime", "Bold", true, { look: "drift", colours: ["#021a10", "#0a6a3a", "#2bff7a", "#e6ff3b", "#fbfff0"], size: 1, warp: 0.7, speed: 0.35, extra: 0.5, seed: 11, centre: [0, 0], effects: [fx("grain", 0.55, 0.7)] }),
  house("tangerine", "Tangerine", "Bold", true, { look: "drift", colours: ["#fff2e0", "#ff9a3c", "#ff3c2b", "#7a0a2a", "#1a0208"], size: 1, warp: 0.65, speed: 0.35, extra: 0.4, seed: 14, centre: [0, 0], effects: [fx("grain", 0.55, 0.7)] }),
  house("dusk-veil", "Dusk Veil", "Bold", true, { look: "drift", colours: ["#0d0820", "#4b2fd6", "#b49cff", "#ffe4f2"], size: 1, warp: 0.6, speed: 0.35, extra: 0.5, seed: 7, centre: [0, 0], effects: [fx("grain", 0.55, 0.7)] }),
  house("tide-pool", "Tide Pool", "Bold", true, { look: "drift", colours: ["#effcff", "#3fe0c8", "#0a8a8c", "#05323a"], size: 1, warp: 0.7, speed: 0.35, extra: 0.4, seed: 4, centre: [0, 0], effects: [fx("grain", 0.55, 0.7)] }),
  house("ice-shelf", "Ice Shelf", "Bold", true, { look: "drift", colours: ["#ffffff", "#bfe9ff", "#2bb5ff", "#0a2a5a"], size: 1, warp: 0.5, speed: 0.35, extra: 0.6, seed: 6, centre: [0, 0], effects: [fx("grain", 0.55, 0.7)] }),
  house("late-sun", "Late Sun", "Bold", true, { look: "drift", colours: ["#fff7e6", "#ffcf70", "#d9822b", "#3b1a06"], size: 1, warp: 0.6, speed: 0.35, extra: 0.5, seed: 8, centre: [0, 0], effects: [fx("grain", 0.55, 0.7)] }),
  house("charcoal", "Charcoal", "Bold", true, { look: "drift", colours: ["#f4f4f4", "#9a9a9a", "#2b2b2b", "#060606"], size: 1, warp: 0.6, speed: 0.35, extra: 0.4, seed: 1, centre: [0, 0], effects: [fx("grain", 0.55, 0.7)] }),
  house("pink-pulse", "Pink Pulse", "Bold", true, { look: "halo", colours: ["#fff0f6", "#ff7fb6", "#ff1f6d", "#7a0030"], size: 1.7, warp: 0.2, speed: 0.35, extra: 0.85, seed: 0, centre: [0, 0], effects: [fx("grain", 0.55, 0.7)] }),
  house("furnace", "Furnace", "Bold", true, { look: "halo", colours: ["#ffd84a", "#ff7a1a", "#c71f0f", "#1a0302"], size: 1.6, warp: 0.1, speed: 0.35, extra: 0.9, seed: 2, centre: [0, 0], effects: [fx("grain", 0.55, 0.7)] }),
  house("violet-glow", "Violet Glow", "Bold", true, { look: "halo", colours: ["#0b0a1f", "#2b2fbf", "#7d6bff", "#ffd1f5"], size: 1.4, warp: 0.55, speed: 0.35, extra: 0.8, seed: 5, centre: [0, 0], effects: [fx("grain", 0.55, 0.7)] }),
  house("ultraviolet", "Ultraviolet", "Bold", true, { look: "swirl", colours: ["#06020f", "#3b0fbf", "#9d2bff", "#ff5bd6", "#ffd6f5"], size: 1, warp: 0.5, speed: 0.35, extra: 0.6, seed: 4, centre: [0, 0], effects: [fx("grain", 0.55, 0.7)] }),
  house("agent-glow", "Agent Glow", "Bold", true, { look: "edge", colours: ["#07070c", "#3b2bd9", "#ff5fa2", "#ffb35c", "#7fe3ff"], size: 1, warp: 0.25, speed: 0.35, extra: 0.45, seed: 0, centre: [0, 0], effects: [fx("bloom", 0.35), fx("grain", 0.35, 0.7)] }),
  house("city-lights", "City Lights", "Bold", true, { look: "bokeh", colours: ["#06070d", "#2b1b5e", "#ff7a59", "#ffd36e", "#8fd8ff"], size: 1, warp: 0.5, speed: 0.3, extra: 0.55, seed: 2, centre: [0, 0], effects: [fx("grain", 0.4, 0.7)] }),
  house("pool-light", "Pool Light", "Studio", true, { look: "caustics", colours: ["#0b3a4a", "#13687a", "#47b7bd", "#c9f4ee", "#ffffff"], size: 1, warp: 0.4, speed: 0.3, extra: 0.5, seed: 3, centre: [0, 0], effects: [fx("grain", 0.2)] }),
  house("afternoon", "Afternoon", "Studio", true, { look: "blinds", colours: ["#e9e1d6", "#f1d2b4", "#f8e3c8", "#fff4e4"], size: 1, warp: 0.4, speed: 0.3, extra: 0.45, seed: 1, centre: [0, 0], effects: [fx("grain", 0.22)] }),
];
