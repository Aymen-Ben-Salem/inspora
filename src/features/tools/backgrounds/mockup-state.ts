// Editor state for the ticket 01 mockup. A typed reducer with undo/redo: a slider drag previews live
// and lands as one history step when it is committed. Ticket 06 replaces the design shape with the
// real renderer settings; the history mechanics are meant to carry over.
import { EFFECTS, HOUSE_PRESETS, LOOKS, REMIX_PALETTES, WORK_PRESETS, type RemixPalette } from "./mockup-data";

export type Frame = "fill" | "16:9" | "4:3" | "1:1" | "4:5" | "9:16" | "hero" | "card" | "phone" | "xhead" | "signin" | "desktop" | `${number}:${number}`;
export type StackedEffect = { id: string; a: number; b: number; modes: number[] };
export type Design = {
  presetSlug: string;
  look: string;
  cols: string[];
  locks: boolean[];
  size: number;
  warp: number;
  speed: number;
  extra: number;
  effects: StackedEffect[];
  mirrorX: boolean;
  mirrorY: boolean;
  centre: [number, number];
  frame: Frame;
  seed: number;
  palette: string | null; // a Remix palette's work slug, credited while its colours stay
};

export type History = { past: Design[]; present: Design; future: Design[]; draftBase: Design | null };

export type Action =
  | { type: "edit"; patch: Partial<Design>; live?: boolean }
  | { type: "commit" }
  | { type: "undo" }
  | { type: "redo" };

const lookById = (id: string) => LOOKS.find((look) => look.id === id) ?? LOOKS[0];
export const effectById = (id: string) => EFFECTS.find((effect) => effect.id === id) ?? EFFECTS[0];

export function stackEffect(id: string, a?: number, b?: number): StackedEffect {
  const effect = effectById(id);
  return { id, a: a ?? effect.a.value, b: b ?? effect.b?.value ?? 0, modes: effect.modes.map(() => 0) };
}

// Effects always apply in the catalogue order (Glass … Screen), whatever order they were added in.
export const sortEffects = (effects: StackedEffect[]) =>
  [...effects].sort((x, y) => EFFECTS.findIndex((e) => e.id === x.id) - EFFECTS.findIndex((e) => e.id === y.id));

export function presetDesign(slug: string, keep?: Pick<Design, "frame" | "mirrorX" | "mirrorY">): Design {
  const house = HOUSE_PRESETS.find((p) => p.slug === slug);
  const work = WORK_PRESETS.find((p) => p.slug === slug);
  const preset = house ?? work ?? HOUSE_PRESETS[0];
  const look = lookById(preset.look);
  return {
    presetSlug: preset.slug,
    look: look.id,
    cols: [...preset.cols],
    locks: preset.cols.map(() => false),
    size: 1,
    warp: 0.4,
    speed: 0.4,
    extra: look.extra?.value ?? 0.5,
    effects: preset.slug === "folio" || house?.group === "Grain" || house?.group === "Bold" ? [stackEffect("grain", 0.2)] : [],
    mirrorX: keep?.mirrorX ?? false,
    mirrorY: keep?.mirrorY ?? false,
    centre: [0, 0],
    frame: keep?.frame ?? "fill",
    seed: 0,
    palette: null,
  };
}

export const initialHistory = (): History => ({ past: [], present: presetDesign("folio"), future: [], draftBase: null });

const LIMIT = 100;

export function historyReducer(state: History, action: Action): History {
  switch (action.type) {
    case "edit": {
      const next = { ...state.present, ...action.patch };
      if (action.live) return { ...state, present: next, draftBase: state.draftBase ?? state.present };
      const base = state.draftBase ?? state.present;
      return { past: [...state.past, base].slice(-LIMIT), present: next, future: [], draftBase: null };
    }
    case "commit":
      if (!state.draftBase) return state;
      return { past: [...state.past, state.draftBase].slice(-LIMIT), present: state.present, future: [], draftBase: null };
    case "undo": {
      const committed = state.draftBase ? historyReducer(state, { type: "commit" }) : state;
      const previous = committed.past.at(-1);
      if (!previous) return committed;
      return { past: committed.past.slice(0, -1), present: previous, future: [committed.present, ...committed.future], draftBase: null };
    }
    case "redo": {
      const [next, ...rest] = state.future;
      if (!next) return state;
      return { past: [...state.past, state.present], present: next, future: rest, draftBase: null };
    }
  }
}

// ---- colour helpers (stand-ins; ticket 05 brings OKLab palettes) ----
export function hexToRgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export const rgbToHex = (r: number, g: number, b: number) =>
  "#" + [r, g, b].map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("");
export function luminance(hex: string) {
  const [r, g, b] = hexToRgb(hex);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}
export const isLightPalette = (cols: string[]) => cols.reduce((sum, c) => sum + luminance(c), 0) / cols.length > 0.62;

export function hsvToHex(h: number, s: number, v: number) {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return rgbToHex(f(5) * 255, f(3) * 255, f(1) * 255);
}
export function hexToHsv(hex: string): [number, number, number] {
  const [r, g, b] = hexToRgb(hex).map((v) => v / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, max ? d / max : 0, max];
}

export function shufflePalette(design: Design, random = Math.random): string[] {
  const light = isLightPalette(design.cols);
  const base = random() * 360;
  const spread = 25 + random() * 70;
  return design.cols.map((col, i) => {
    if (design.locks[i]) return col;
    const hue = (base + (i - design.cols.length / 2) * spread / design.cols.length * 2 + 360) % 360;
    const value = light ? 0.86 + random() * 0.14 : 0.25 + (i / design.cols.length) * 0.7;
    const sat = light ? 0.12 + random() * 0.3 : 0.45 + random() * 0.45;
    return hsvToHex(hue, sat, value);
  });
}

export function remixDesign(design: Design, random = Math.random): Design {
  const palette: RemixPalette = REMIX_PALETTES[Math.floor(random() * REMIX_PALETTES.length)];
  const look = LOOKS[Math.floor(random() * LOOKS.length)];
  const extras = ["grain", "bloom", "vignette", "halation", "reeds"];
  const extra = extras[Math.floor(random() * extras.length)];
  return {
    ...design,
    look: look.id,
    cols: [...palette.cols],
    locks: palette.cols.map(() => false),
    extra: look.extra?.value ?? 0.5,
    warp: Math.round((0.2 + random() * 0.6) * 100) / 100,
    effects: sortEffects(extra === "grain" ? [stackEffect("grain")] : [stackEffect(extra), stackEffect("grain", 0.2)]),
    seed: Math.floor(random() * 32),
    palette: palette.slug,
  };
}
