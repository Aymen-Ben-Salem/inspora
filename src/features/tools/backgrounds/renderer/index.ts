// The Moving Backgrounds renderer. Framework-free: it imports only the looks, effects and colour maths beside
// it, so the Code export (ticket 08) can carry the exact code that draws the stage.
export { LOOP_SECONDS, TAU, type BackgroundDesign, type DrawResult, type FrameRequest } from "./design";
export { BackgroundRenderer, supportsWebGL2, type RendererOptions } from "./renderer";
export { BackgroundPlayer, type FollowSettings, type PlayerOptions, type PlayerStats, type PlayerStatus } from "./player";
export { queueStill, type StillView } from "./stills";
export { lookDesign } from "./look-design";
