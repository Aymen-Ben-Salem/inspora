// The ASCII effect's glyphs. Each set is drawn once per cell size into an atlas, a strip of cells with one glyph
// each, white on black, which the effect reads one texel per pixel: a glyph is exactly as the font drew it at
// that size, so it stays crisp in a 4K export. The ramps are sorted by the ink each glyph really puts down
// (measured at one size, so every size picks the same glyph for the same light), and four line glyphs for edges
// follow them.
//
// The font is Inter, the site's own (SIL Open Font License 1.1), cut to printable ASCII at weight 500 and served
// by the site with its licence beside it. Inter is proportional, so its ink is centred in each cell and the few
// glyphs too wide for the cell (W, M, @) are narrowed to fit. Blocks are drawn as fills and Braille as dots, so
// neither depends on the font.

/** The sets, in the order of the effect's Set mode. */
export const GLYPH_SETS: readonly string[] = [
  " .:-=+*#%@", // Classic
  " .'`^\",:;Il!i~+_-?][}{1)(|tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$", // Dense: Paul Bourke's ramp, re-sorted by ink
  " ░▒▓█", // Blocks: light, medium and dark shade, full block
  " ⠁⠃⠇⡇⣇⣧⣷⣿", // Braille: a dot more each step
  " 01", // Binary (sorted by ink like Classic and Dense: in Inter, 1 puts down less ink than 0)
];

/** After the ramp, the glyphs for edges, by the edge's direction: vertical, falling, horizontal, rising. */
export const EDGE_GLYPHS: readonly string[] = ["|", "\\", "-", "/"];

/** Inter at weight 500, printable ASCII only (5.7 kB), with its licence in OFL.txt beside it. */
export const GLYPH_FONT_URL = "/tools/backgrounds/fonts/inter-ascii-500.woff2";

/** Used while the font is late or if it can't load. */
const FALLBACK_FAMILY = 'ui-monospace, Menlo, Consolas, "Liberation Mono", monospace';
/** How long a draw waits for the font before drawing with the fallback (and again once the font is in). */
const FONT_WAIT_MS = 4000;

/**
 * ASCII's glyph cell for its Size (0..1) in a frame this many pixels tall: a share of the frame's height, so an
 * export has the cells the stage has, but never under 12 pixels, or glyphs stop reading. Glyph-proportioned:
 * 0.6 as wide as tall, the proportion of a typewriter's characters.
 */
export function asciiCell(size: number, frameHeight: number): { width: number; height: number } {
  const height = Math.max(12, Math.floor((0.016 + 0.054 * size) * frameHeight));
  return { width: Math.floor(height * 0.6), height };
}

type FontLoad = { family: string; state: "loading" | "ready" | "failed"; started: number };
const fontLoads = new Map<string, FontLoad>();

function fontSet(): FontFaceSet | null {
  if (typeof document !== "undefined") return document.fonts;
  return (globalThis as { fonts?: FontFaceSet }).fonts ?? null;
}

/**
 * The CSS font family to draw glyphs in. The first ask starts loading the font file at `url`; until it is in,
 * this is null (wait), for a few seconds at most, then the fallback until the font arrives. A font that can't
 * load gives the fallback.
 */
export function glyphFontFamily(url: string, now = performance.now()): string | null {
  let load = fontLoads.get(url);
  if (!load) {
    const entry: FontLoad = { family: `Inspora Glyphs ${fontLoads.size + 1}`, state: "loading", started: now };
    fontLoads.set(url, entry);
    const fonts = fontSet();
    // no file (exported code without one): the system's monospace font at once
    if (!url || typeof FontFace === "undefined" || !fonts) entry.state = "failed";
    else {
      new FontFace(entry.family, `url(${JSON.stringify(url)})`, { weight: "500" }).load().then(
        (face) => {
          fonts.add(face);
          entry.state = "ready";
        },
        () => (entry.state = "failed"),
      );
    }
    load = entry;
  }
  if (load.state === "ready") return `"${load.family}", ${FALLBACK_FAMILY}`;
  if (load.state === "failed" || now - load.started > FONT_WAIT_MS) return FALLBACK_FAMILY;
  return null;
}

/** Braille's eight dots, bit k for dot k + 1, as [column, row]: dots 1-3 and 7 down the left, 4-6 and 8 the right. */
const BRAILLE_DOTS: readonly (readonly [number, number])[] = [[0, 0], [0, 1], [0, 2], [1, 0], [1, 1], [1, 2], [0, 3], [1, 3]];
const BLOCKS = GLYPH_SETS[2];

type Context2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function drawGlyph(g: Context2D, glyph: string, x: number, width: number, height: number, baseline: number) {
  if (glyph === " ") return;
  const shade = BLOCKS.indexOf(glyph);
  if (shade > 0) {
    // a shade fills its whole cell, so rows and columns of blocks meet without gaps
    g.globalAlpha = shade / 4;
    g.fillRect(x, 0, width, height);
    g.globalAlpha = 1;
    return;
  }
  const code = glyph.codePointAt(0) ?? 0;
  if (code >= 0x2800 && code <= 0x28ff) {
    const radius = Math.max(0.8, Math.min(width * 0.16, height * 0.085));
    BRAILLE_DOTS.forEach(([column, row], bit) => {
      if (!((code - 0x2800) & (1 << bit))) return;
      g.beginPath();
      g.arc(x + width * (column ? 0.7 : 0.3), height * (0.2 + 0.2 * row), radius, 0, Math.PI * 2);
      g.fill();
    });
    return;
  }
  // a font glyph: its ink centred in the cell, narrowed when it is wider than the cell allows
  const metrics = g.measureText(glyph);
  const left = metrics.actualBoundingBoxLeft;
  const right = metrics.actualBoundingBoxRight;
  const room = width - Math.max(1, width * 0.08);
  const squeeze = left + right > room ? room / (left + right) : 1;
  const centre = x + width / 2;
  g.save();
  g.beginPath();
  g.rect(x, 0, width, height);
  g.clip();
  if (squeeze === 1) g.fillText(glyph, Math.round(centre - (right - left) / 2), baseline);
  else {
    g.translate(centre, baseline);
    g.scale(squeeze, 1);
    g.fillText(glyph, -(right - left) / 2, 0);
  }
  g.restore();
}

function makeCanvas(width: number, height: number): HTMLCanvasElement | OffscreenCanvas {
  if (typeof document !== "undefined") return Object.assign(document.createElement("canvas"), { width, height });
  return new OffscreenCanvas(width, height);
}

export type GlyphAtlas = {
  canvas: HTMLCanvasElement | OffscreenCanvas;
  /** The atlas's glyphs in order: the ramp, lightest first, then the edge glyphs. */
  glyphs: string[];
  /** Glyphs in the ramp; the edge glyphs follow them. */
  count: number;
  cell: { width: number; height: number };
};

/** Sets the font for glyphs in cells this tall; the baseline that centres capitals and descenders in them. */
function setFont(g: Context2D, height: number, family: string): number {
  g.font = `500 ${Math.max(8, Math.round(height * 0.95))}px ${family}`;
  const top = g.measureText("H").actualBoundingBoxAscent;
  const bottom = Math.max(...[..."gjpqy"].map((glyph) => g.measureText(glyph).actualBoundingBoxDescent));
  return Math.round((height + top - bottom) / 2);
}

/** White glyphs on black, one a cell, from the left. */
function paintRow(g: Context2D, glyphs: string[], cell: { width: number; height: number }, baseline: number) {
  g.fillStyle = "#000";
  g.fillRect(0, 0, glyphs.length * cell.width, cell.height);
  g.fillStyle = "#fff";
  glyphs.forEach((glyph, i) => drawGlyph(g, glyph, i * cell.width, cell.width, cell.height, baseline));
}

/**
 * Classic's, Dense's and Binary's glyphs are sorted by the ink each puts down, measured once at this cell size
 * and used at every size: measured at each size, glyphs with nearly the same ink (+ and =, most of Dense) swapped
 * places between sizes, so an export picked other glyphs than the stage for the same light.
 */
const INK_CELL = { width: 29, height: 48 };
const inkOrders = new Map<string, string[]>();

function inkOrder(set: number, family: string): string[] {
  const ramp = [...GLYPH_SETS[set]];
  if (set === 2 || set === 3) return ramp; // Blocks and Braille are drawn as fills and dots, in order by construction
  const key = `${set} ${family}`;
  const known = inkOrders.get(key);
  if (known) return known;
  const canvas = makeCanvas(ramp.length * INK_CELL.width, INK_CELL.height);
  const g = canvas.getContext("2d", { willReadFrequently: true }) as Context2D | null;
  if (!g) return ramp;
  paintRow(g, ramp, INK_CELL, setFont(g, INK_CELL.height, family));
  const ink = ramp.map((_, i) => {
    const data = g.getImageData(i * INK_CELL.width, 0, INK_CELL.width, INK_CELL.height).data;
    let sum = 0;
    for (let k = 0; k < data.length; k += 4) sum += data[k];
    return sum;
  });
  const order = ramp.map((glyph, i) => ({ glyph, ink: ink[i], i })).sort((p, q) => p.ink - q.ink || p.i - q.i).map(({ glyph }) => glyph);
  inkOrders.set(key, order);
  return order;
}

/** The atlas for one set (the Set mode's option) at one cell size, drawn in `family`. Null without a 2D canvas. */
export function drawGlyphAtlas(set: number, cell: { width: number; height: number }, family: string): GlyphAtlas | null {
  const index = Math.max(0, Math.min(GLYPH_SETS.length - 1, Math.round(set)));
  const ramp = inkOrder(index, family);
  const glyphs = [...ramp, ...EDGE_GLYPHS];
  const canvas = makeCanvas(glyphs.length * cell.width, cell.height);
  const g = canvas.getContext("2d", { willReadFrequently: true }) as Context2D | null;
  if (!g) return null;
  paintRow(g, glyphs, cell, setFont(g, cell.height, family));
  return { canvas, glyphs, count: ramp.length, cell };
}
