// Stand-in data for the ticket 01 mockup: the looks' and effects' names, groups and own colours, read from the
// Backgrounds source at dd71277 (X-derived looks excluded). The presets and archive palettes are the real ones
// (presets/, color/archive-palettes.ts, ticket 05); ticket 06 moves the editor onto the real looks and effects.

export type LookGroup = "Light" | "Glow";
export type EffectGroup = "Glass" | "Light" | "Material" | "Lens" | "Print" | "Screen";
export type Setting = { label: string; value: number };
export type Look = { id: string; name: string; group: LookGroup; about: string; extra: Setting | null; cols: string[] | null; after: string | null };
export type Effect = { id: string; name: string; group: EffectGroup; a: Setting; b: Setting | null; modes: { label: string; options: string[] }[] };

export const LOOKS: Look[] = [
  {"id": "folio", "name": "Folio", "group": "Light", "about": "A sheet of paper in window light.", "extra": {"label": "Light", "value": 0.3}, "cols": ["#d9d4cb", "#e9e5dd", "#f4f1ea", "#fbfaf6"], "after": null},
  {"id": "wash", "name": "Wash", "group": "Light", "about": "Watercolour pooling on cold-press paper.", "extra": {"label": "Wetness", "value": 0.5}, "cols": ["#f6f3ec", "#e7c9b8", "#c9d6e3", "#e3dcc0"], "after": null},
  {"id": "frost", "name": "Frost", "group": "Light", "about": "Colour seen through a frosted pane.", "extra": {"label": "Frost", "value": 0.6}, "cols": ["#eef0f3", "#c8d3e6", "#f0d9cf", "#fafafa"], "after": null},
  {"id": "beam", "name": "Beam", "group": "Light", "about": "One soft shaft of light across a pale wall.", "extra": {"label": "Angle", "value": 0.35}, "cols": ["#e6e2dc", "#efebe5", "#f8f6f2", "#fffdf8"], "after": null},
  {"id": "dune", "name": "Dune", "group": "Light", "about": "Sand ridges in a low sun.", "extra": {"label": "Sun", "value": 0.3}, "cols": ["#d9c7ad", "#e7d8c2", "#f2e8d8", "#fbf6ee"], "after": null},
  {"id": "haze", "name": "Haze", "group": "Light", "about": "Soft colour with one fold of light. Best with heavy grain.", "extra": {"label": "Fold", "value": 0.5}, "cols": ["#f4efe9", "#e79cc8", "#a6d86a", "#b9c8ee", "#f3c58e"], "after": null},
  {"id": "caustics", "name": "Caustics", "group": "Light", "about": "Sunlight through rippling water, on the floor of a pool.", "extra": {"label": "Sharpness", "value": 0.5}, "cols": ["#0b3a4a", "#13687a", "#47b7bd", "#c9f4ee", "#ffffff"], "after": null},
  {"id": "blinds", "name": "Blinds", "group": "Light", "about": "Afternoon sun through a blind on a pale wall.", "extra": {"label": "Slats", "value": 0.5}, "cols": ["#e9e1d6", "#f1d2b4", "#f8e3c8", "#fff4e4"], "after": null},
  {"id": "mesh", "name": "Mesh", "group": "Glow", "about": "Soft colour fields that drift into each other.", "extra": null, "cols": ["#f4eee6", "#e9bfa8", "#aebfe6", "#efdcae", "#cdbfe6"], "after": null},
  {"id": "silk", "name": "Silk", "group": "Glow", "about": "Folds of silk catching a soft light.", "extra": null, "cols": ["#11356f", "#315799", "#597eab", "#a3aad9", "#eda7d6"], "after": null},
  {"id": "satin", "name": "Satin", "group": "Glow", "about": "One broad fold of satin turning in the light.", "extra": {"label": "Sheen", "value": 0.5}, "cols": ["#1c2b20", "#3d5741", "#7f8f72", "#c9c8b0", "#efede3"], "after": null},
  {"id": "aurora", "name": "Aurora", "group": "Glow", "about": "Curtains of light over the first colour.", "extra": null, "cols": ["#05060d", "#16324f", "#2ec4b6", "#cbf3f0"], "after": null},
  {"id": "orb", "name": "Orb", "group": "Glow", "about": "A sphere with weather inside.", "extra": {"label": "Gloss", "value": 0.7}, "cols": ["#0b0b12", "#3a1c71", "#d76d77", "#ffaf7b"], "after": null},
  {"id": "horizon", "name": "Horizon", "group": "Glow", "about": "Light rising from the bottom edge.", "extra": null, "cols": ["#4b4fb0", "#8a5fb0", "#d4729a", "#f0a07c", "#f7c79a"], "after": null},
  {"id": "chrome", "name": "Chrome", "group": "Glow", "about": "Liquid metal reflecting the palette.", "extra": null, "cols": ["#0c0d10", "#2a2f38", "#6b7686", "#c9d2dc", "#ffffff"], "after": null},
  {"id": "ribbons", "name": "Ribbons", "group": "Glow", "about": "A ribbon of satin turning in the light.", "extra": null, "cols": ["#fbfaf6", "#f59a3c", "#fbd0a4"], "after": "voice-model"},
  {"id": "halo", "name": "Halo", "group": "Glow", "about": "A shape of light. Warp turns it from card to circle to ring.", "extra": {"label": "Softness", "value": 0.5}, "cols": ["#f6f5f7", "#c9bff9", "#8b84ee", "#5657c6", "#283080"], "after": null},
  {"id": "ring", "name": "Ring", "group": "Glow", "about": "A ring of light with a prism at its edge.", "extra": {"label": "Fringe", "value": 0.5}, "cols": ["#05040c", "#3b2bd9", "#8a5cff", "#ff6a8a", "#8fd8ff"], "after": null},
  {"id": "swirl", "name": "Swirl", "group": "Glow", "about": "Colour pulled into a slow vortex.", "extra": {"label": "Twist", "value": 0.5}, "cols": ["#05060f", "#1c2a8c", "#5b3fd8", "#c06bff", "#ffd6f5"], "after": null},
  {"id": "flame", "name": "Flame", "group": "Glow", "about": "Soft flames rising from the bottom edge.", "extra": {"label": "Height", "value": 0.5}, "cols": ["#141210", "#2a1008", "#7a2410", "#d0601e", "#e8b040", "#f4e6a0"], "after": null},
  {"id": "contours", "name": "Contours", "group": "Glow", "about": "A terrain drawn as lines, one per height.", "extra": null, "cols": ["#0c0a06", "#3b3830", "#8f8a7d", "#d9d4c6", "#e8a93c"], "after": "moving-mountains"},
  {"id": "liquid", "name": "Liquid", "group": "Glow", "about": "A sheet of liquid metal, or of clear glass on a light colour.", "extra": {"label": "Gloss", "value": 0.6}, "cols": ["#040407", "#141a4a", "#4b3fb8", "#9aa4ff", "#ffe3d6"], "after": null},
  {"id": "eclipse", "name": "Eclipse", "group": "Glow", "about": "Light coming round the edge of a dark disc.", "extra": {"label": "Crescent", "value": 0.45}, "cols": ["#030308", "#1b2a8a", "#6a4cff", "#ff7a59", "#ffd7a8"], "after": null},
  {"id": "rays", "name": "Rays", "group": "Glow", "about": "Shafts of light fanning out from one point.", "extra": {"label": "Core", "value": 0.25}, "cols": ["#04050a", "#0f2a6b", "#2f6bff", "#8fd3ff", "#f2fbff"], "after": null},
  {"id": "drift", "name": "Drift", "group": "Glow", "about": "Bands of strong colour bending into each other.", "extra": {"label": "Stretch", "value": 0.5}, "cols": ["#0b0420", "#5b1bd6", "#ff3d8b", "#ffb03a", "#fff1d6"], "after": null},
  {"id": "edge", "name": "Edge", "group": "Glow", "about": "A rim of light running round a card, like an AI at work.", "extra": {"label": "Width", "value": 0.45}, "cols": ["#07070c", "#3b2bd9", "#ff5fa2", "#ffb35c", "#7fe3ff"], "after": null},
  {"id": "bokeh", "name": "Bokeh", "group": "Glow", "about": "Out-of-focus lights drifting in the dark.", "extra": {"label": "Blur", "value": 0.5}, "cols": ["#06070d", "#2b1b5e", "#ff7a59", "#ffd36e", "#8fd8ff"], "after": null},
];

export const EFFECT_GROUPS: EffectGroup[] = ["Glass", "Light", "Material", "Lens", "Print", "Screen"];

export const EFFECTS: Effect[] = [
  {"id": "reeds", "name": "Reeds", "group": "Glass", "a": {"label": "Width", "value": 0.35}, "b": {"label": "Bend", "value": 0.5}, "modes": [{"label": "Shape", "options": ["Vertical", "Horizontal", "Ring"]}]},
  {"id": "ripple", "name": "Ripple", "group": "Glass", "a": {"label": "Size", "value": 0.5}, "b": {"label": "Depth", "value": 0.5}, "modes": []},
  {"id": "card", "name": "Glass card", "group": "Glass", "a": {"label": "Size", "value": 0.5}, "b": {"label": "Frost", "value": 0.6}, "modes": [{"label": "Shape", "options": ["Card", "Pill", "Circle"]}]},
  {"id": "bloom", "name": "Bloom", "group": "Light", "a": {"label": "Strength", "value": 0.45}, "b": {"label": "Radius", "value": 0.5}, "modes": []},
  {"id": "prism", "name": "Prism", "group": "Lens", "a": {"label": "Amount", "value": 0.4}, "b": null, "modes": []},
  {"id": "vignette", "name": "Vignette", "group": "Lens", "a": {"label": "Amount", "value": 0.5}, "b": null, "modes": []},
  {"id": "pixel", "name": "Pixels", "group": "Screen", "a": {"label": "Size", "value": 0.3}, "b": {"label": "Round", "value": 0}, "modes": []},
  {"id": "halftone", "name": "Halftone", "group": "Print", "a": {"label": "Size", "value": 0.35}, "b": null, "modes": [{"label": "Ink", "options": ["CMYK", "Mono", "Colour"]}]},
  {"id": "dither", "name": "Dither", "group": "Print", "a": {"label": "Size", "value": 0.45}, "b": {"label": "Gap", "value": 0}, "modes": [{"label": "Colours", "options": ["Palette", "Duotone", "1-bit"]}]},
  {"id": "ascii", "name": "ASCII", "group": "Screen", "a": {"label": "Size", "value": 0.4}, "b": {"label": "Edges", "value": 0.5}, "modes": [{"label": "Set", "options": ["Classic", "Dense", "Blocks", "Braille", "Binary"]},{"label": "Ink", "options": ["Colour", "Palette", "Paper"]}]},
  {"id": "grain", "name": "Grain", "group": "Screen", "a": {"label": "Amount", "value": 0.3}, "b": {"label": "Size", "value": 0.5}, "modes": [{"label": "Tint", "options": ["Mono", "Colour"]}]},
  {"id": "smear", "name": "Smear", "group": "Lens", "a": {"label": "Length", "value": 0.45}, "b": {"label": "Angle", "value": 0.5}, "modes": [{"label": "Path", "options": ["Straight", "Flow", "Radial"]}]},
  {"id": "drops", "name": "Drops", "group": "Glass", "a": {"label": "Size", "value": 0.5}, "b": {"label": "Rainbow", "value": 0.5}, "modes": [{"label": "Shape", "options": ["Drops", "Pebble", "Field"]},{"label": "Surface", "options": ["Clear", "Frost"]}]},
  {"id": "motes", "name": "Motes", "group": "Light", "a": {"label": "Size", "value": 0.45}, "b": {"label": "Picture", "value": 0.35}, "modes": [{"label": "Motion", "options": ["Dust", "Embers"]}]},
  {"id": "engrave", "name": "Engrave", "group": "Print", "a": {"label": "Lines", "value": 0.45}, "b": {"label": "Relief", "value": 0.5}, "modes": [{"label": "Field", "options": ["Note", "Waves", "Rings"]},{"label": "Ink", "options": ["Note", "Spot", "Plate"]}]},
  {"id": "torch", "name": "Torch", "group": "Light", "a": {"label": "Size", "value": 0.45}, "b": {"label": "Wander", "value": 0.6}, "modes": [{"label": "Outside", "options": ["Dither", "Dark", "Duotone", "Frost"]},{"label": "Light", "options": ["Round", "Slot"]}]},
  {"id": "droste", "name": "Droste", "group": "Lens", "a": {"label": "Depth", "value": 0.45}, "b": {"label": "Twist", "value": 0}, "modes": [{"label": "Copy", "options": ["Seamless", "Framed"]}]},
  {"id": "soap", "name": "Soap", "group": "Material", "a": {"label": "Scale", "value": 0.45}, "b": {"label": "Strength", "value": 0.5}, "modes": [{"label": "Film", "options": ["Bubble", "Oil", "Pearl"]}]},
  {"id": "mercury", "name": "Mercury", "group": "Material", "a": {"label": "Depth", "value": 0.5}, "b": {"label": "Picture", "value": 0.1}, "modes": [{"label": "Metal", "options": ["Palette", "Silver", "Gold"]}]},
  {"id": "shade", "name": "Shade", "group": "Light", "a": {"label": "Strength", "value": 0.55}, "b": {"label": "Softness", "value": 0.4}, "modes": [{"label": "Light", "options": ["Leaves", "Blinds", "Window"]}]},
  {"id": "shatter", "name": "Shatter", "group": "Glass", "a": {"label": "Cracks", "value": 0.45}, "b": {"label": "Shift", "value": 0.5}, "modes": [{"label": "Break", "options": ["Impact", "Pane"]}]},
  {"id": "halation", "name": "Halation", "group": "Light", "a": {"label": "Strength", "value": 0.5}, "b": {"label": "Projector", "value": 0.4}, "modes": []},
  {"id": "rain", "name": "Rain", "group": "Glass", "a": {"label": "Drops", "value": 0.45}, "b": {"label": "Fog", "value": 0.8}, "modes": [{"label": "Weather", "options": ["Rain", "Drizzle", "Breath"]}]},
  {"id": "blocks", "name": "Blocks", "group": "Glass", "a": {"label": "Size", "value": 0.4}, "b": {"label": "Wave", "value": 0.5}, "modes": [{"label": "Glass", "options": ["Block", "Pebbled"]}]},
  {"id": "isolines", "name": "Isolines", "group": "Print", "a": {"label": "Lines", "value": 0.45}, "b": {"label": "Dim", "value": 0.5}, "modes": [{"label": "Ink", "options": ["Over", "Paper", "Night"]}]},
  {"id": "misprint", "name": "Misprint", "group": "Print", "a": {"label": "Size", "value": 0.35}, "b": {"label": "Misregister", "value": 0.5}, "modes": [{"label": "Inks", "options": ["Fluoro", "Palette", "Mono"]},{"label": "Screen", "options": ["Grain", "Dots"]}]},
  {"id": "lenticular", "name": "Lenticular", "group": "Material", "a": {"label": "Strips", "value": 0.4}, "b": {"label": "Sheen", "value": 0.5}, "modes": [{"label": "Second view", "options": ["Turn", "Mirror", "Negative"]}]},
  {"id": "scan", "name": "Scan", "group": "Screen", "a": {"label": "Points", "value": 0.4}, "b": {"label": "Trail", "value": 0.5}, "modes": [{"label": "Sweep", "options": ["Line", "Radar"]}]},
  {"id": "relief", "name": "Relief", "group": "Material", "a": {"label": "Depth", "value": 0.5}, "b": {"label": "Softness", "value": 0.4}, "modes": [{"label": "Press", "options": ["Blind", "Inked", "Foil"]}]},
];
