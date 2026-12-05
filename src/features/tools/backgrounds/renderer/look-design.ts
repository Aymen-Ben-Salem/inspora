import { defaultExtra } from "../looks";
import type { Look } from "../looks/types";
import type { BackgroundDesign } from "./design";

/**
 * A look at its default settings, in its own colours: the framing look tiles use (Size 1, Warp 0.5, the first
 * arrangement, centred), so every look's tile shows it the same way.
 */
export function lookDesign(look: Look, speed = 0.4): BackgroundDesign {
  return {
    look: look.id,
    colours: look.palette,
    size: 1,
    warp: 0.5,
    speed,
    extra: defaultExtra(look),
    seed: 0,
    centre: [0, 0],
  };
}
