/** The 27 looks ("Shapes" in the editor), in the Shape menu's order: light ones first. */
export const LOOK_IDS = [
  "folio", "wash", "frost", "beam", "dune", "haze", "caustics", "blinds",
  "mesh", "silk", "satin", "aurora", "orb", "horizon", "chrome", "ribbons", "halo", "ring", "swirl", "flame",
  "contours", "liquid", "eclipse", "rays", "drift", "edge", "bokeh",
] as const;

export type LookId = (typeof LOOK_IDS)[number];

/** An Inspora work a look's form was built after. Wherever the look is used, the design credits it ("Shape after"). */
export type ShapeAfter = {
  /** The post's slug on Inspora (ticket 05 checks it against the live post). */
  post: string;
  title: string;
  creator: { handle: string; name: string };
};

/**
 * One look: the form and motion of a background. Colours, effects and the frame are the design's.
 * Every look has Size, Warp and Speed; most add one setting of their own.
 */
export type Look = {
  id: LookId;
  name: string;
  /** One line for the Shape menu. */
  about: string;
  /** Its own setting (Sheen, Gloss, Softness…), 0..1, and where it starts. Without one, the shader gets 0.5. */
  extra: { label: string; value: number } | null;
  /** Its own colours (2–6), offered after switching to it ("Flame's own colours · Use"). */
  palette: readonly string[];
  /** For the Prompt export: what the look shows, in plain words, no code. */
  promptWords: string;
  shapeAfter: ShapeAfter | null;
  /**
   * GLSL defining `vec3 scene(vec2 p)`: linear light at p, where y runs -0.5..0.5 up the frame and x is
   * scaled by the aspect. Motion comes only from uPhase (closed paths), so a whole loop ends where it starts.
   */
  glsl: string;
  /**
   * A look that draws a slow field once into a texture before the frame (Contours' terrain). The texture is
   * this many times the frame's height; the look reads it under USE_PRE_PASS and draws it under PRE_PASS.
   * Without float render targets the look runs in one pass instead (slower, same picture).
   */
  prePass?: { height: number };
};
