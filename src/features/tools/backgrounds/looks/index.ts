import { aurora } from "./aurora";
import { beam } from "./beam";
import { blinds } from "./blinds";
import { bokeh } from "./bokeh";
import { caustics } from "./caustics";
import { chrome } from "./chrome";
import { contours } from "./contours";
import { drift } from "./drift";
import { dune } from "./dune";
import { eclipse } from "./eclipse";
import { edge } from "./edge";
import { flame } from "./flame";
import { folio } from "./folio";
import { frost } from "./frost";
import { halo } from "./halo";
import { haze } from "./haze";
import { horizon } from "./horizon";
import { liquid } from "./liquid";
import { mesh } from "./mesh";
import { orb } from "./orb";
import { rays } from "./rays";
import { ribbons } from "./ribbons";
import { ring } from "./ring";
import { satin } from "./satin";
import { silk } from "./silk";
import { swirl } from "./swirl";
import { wash } from "./wash";
import { LOOK_IDS, type Look, type LookId } from "./types";

export type { Look, LookId, ShapeAfter } from "./types";
export { LOOK_IDS } from "./types";

const BY_ID: Record<LookId, Look> = {
  folio, wash, frost, beam, dune, haze, caustics, blinds,
  mesh, silk, satin, aurora, orb, horizon, chrome, ribbons, halo, ring, swirl, flame,
  contours, liquid, eclipse, rays, drift, edge, bokeh,
};

/**
 * The 27 looks kept from Marko's Backgrounds (dd71277), in the Shape menu's order. The 29 he rebuilt from X posts
 * are not carried over. Links and saved designs store a look by its id, never by its place here.
 */
export const LOOKS: readonly Look[] = LOOK_IDS.map((id) => BY_ID[id]);

/** Folio, the opening look. */
export const DEFAULT_LOOK: Look = folio;

export function isLookId(value: unknown): value is LookId {
  return typeof value === "string" && Object.hasOwn(BY_ID, value);
}

/** The look with this id; an unknown id falls back to Folio. */
export function lookById(id: string): Look {
  return isLookId(id) ? BY_ID[id] : DEFAULT_LOOK;
}

/** The value the shader gets for the look's own setting when the design hasn't set one. */
export function defaultExtra(look: Look): number {
  return look.extra?.value ?? 0.5;
}
