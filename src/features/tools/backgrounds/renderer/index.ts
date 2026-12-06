// The Moving Backgrounds renderer. Framework-free: the renderer and the player draw the looks and effects of the
// catalog they're given, so the Code export (ticket 08) carries the exact code that draws the stage with only its
// design's shaders. The editor's renderers all draw from SITE_CATALOG.
export { LOOP_SECONDS, TAU, type BackgroundDesign, type DrawResult, type FrameRequest } from "./design";
export { type Catalog, type EffectProgram, type LookProgram } from "./catalog";
export { SITE_CATALOG } from "./site-catalog";
export { BackgroundRenderer, supportsWebGL2, type RendererOptions } from "./renderer";
export { BackgroundPlayer, type FollowSettings, type PlayerOptions, type PlayerStats, type PlayerStatus } from "./player";
export { queueStill, type StillView } from "./stills";
export { lookDesign } from "./look-design";
