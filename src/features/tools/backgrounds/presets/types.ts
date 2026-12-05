import type { EffectSetting } from "../effects/types";
import type { LookId } from "../looks/types";

/** What a preset sets: a whole design but the frame and the mirror (a preset turns the mirror off). */
export type PresetDesign = {
  look: LookId;
  colours: readonly string[];
  size: number;
  warp: number;
  speed: number;
  extra: number;
  seed: number;
  /** -1..1 across the frame, y downwards (BackgroundDesign's centre). */
  centre: readonly [number, number];
  effects: readonly EffectSetting[];
};

export type HousePresetGroup = "Studio" | "Grain" | "Bold";

/** One of Inspora's own presets. No creator to credit. */
export type HousePreset = {
  kind: "house";
  id: string;
  name: string;
  group: HousePresetGroup;
  /** Shown in the presets sidebar. The others are kept (links and saved designs may name them) but not listed. */
  listed: boolean;
  design: PresetDesign;
};

/**
 * The part of a work's picture its preset was matched to, as shares of the picture's width and height from its
 * top left: x, y, width, height. "View original" zooms the work's clip or picture to it.
 */
export type Crop = readonly [x: number, y: number, width: number, height: number];

/**
 * A preset made after a work on Inspora, matched side by side to it, and credited to it. Only the post's slug,
 * the crop and the settings live here: the title, creator, avatar, clip and poster come from the catalog on the
 * server, and the preset is hidden while its post isn't public.
 */
export type WorkPreset = {
  kind: "work";
  /** The post's slug, which is also the preset's id. */
  id: string;
  post: string;
  crop: Crop;
  design: PresetDesign;
};

export type Preset = HousePreset | WorkPreset;
