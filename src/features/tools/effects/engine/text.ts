import type { TextBlock } from "../design";
import { fontById, FONTS } from "../text/fonts";
import { layoutText, type TextLayout } from "../text/layout";
import { hasEffects, rgba } from "../text/look";
import type { Size } from "./effect";
import type { Gpu, Surface } from "./gpu/gpu";
import type { TextBox } from "./protocol";
import { familyOf } from "./text-fonts";

// Text blocks in the engine. WebGL can't set type, so a block is set on a 2D canvas in the worker, the frame's size,
// and handed to the Gpu as a plate; one pass then puts the plates where their placement says:
// - In: over the framed picture, before any layer, so every layer treats the letters as part of the picture;
// - Inside: the layers show only within the letters, the plain picture (with any In text) around them;
// - Over: the letters in their colour on top of everything.
// The layout is the one the stage lays its boxes out with (text/layout.ts), measured here in the block's own font.

/** A 2D canvas's context in the worker. */
type Context = OffscreenCanvasRenderingContext2D;

/** Whether this canvas spaces letters itself (Safari before 18 doesn't: there the type is set unspaced). */
const spaces = (ctx: Context) => "letterSpacing" in ctx;

/** Sets the canvas up for a block at the frame's size, and lays it out. */
function setBlock(ctx: Context, block: TextBlock, frame: Size): TextLayout {
  const font = fontById(block.font) ?? FONTS[0];
  const px = block.size * frame.height;
  ctx.font = `${block.weight} ${px}px ${familyOf(font)}`;
  const spacing = spaces(ctx) ? block.spacing * px : 0;
  if (spaces(ctx)) ctx.letterSpacing = `${spacing}px`;
  // the canvas spaces after the last letter too: that isn't part of the line
  return layoutText(block, { width: frame.width, height: frame.height }, (text) => ctx.measureText(text).width - (text ? spacing : 0));
}

let measurer: Context | null = null;

/** Each block's box as the engine lays it out at this size: its width and height as shares of the frame's. */
export function textBoxes(blocks: readonly TextBlock[], frame: Size): TextBox[] {
  measurer ??= new OffscreenCanvas(1, 1).getContext("2d");
  return blocks.map((block) => {
    const layout = setBlock(measurer!, block, frame);
    return { id: block.id, width: layout.width / frame.width, height: layout.height / frame.height };
  });
}

/** Moves and turns the canvas to the block's box: its centre, turned by its rotation. */
function toBox(ctx: Context, block: TextBlock, frame: Size) {
  ctx.translate(block.x * frame.width, block.y * frame.height);
  ctx.rotate((block.rotate * Math.PI) / 180);
}

/** The block's lines in `fill`, round an outline when it has one; the canvas already set to the block. */
function letters(ctx: Context, block: TextBlock, layout: TextLayout, frame: Size, fill: string, outline: boolean) {
  ctx.save();
  toBox(ctx, block, frame);
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  if (outline && block.outline.on && block.outline.width > 0) {
    // the stroke is centred on the letters' edges, and the fill covers its inner half
    ctx.lineJoin = "round";
    ctx.lineWidth = block.outline.width * layout.fontPx * 2;
    ctx.strokeStyle = block.outline.colour;
    for (const line of layout.lines) if (line.text) ctx.strokeText(line.text, line.x, line.y);
  }
  ctx.fillStyle = fill;
  for (const line of layout.lines) if (line.text) ctx.fillText(line.text, line.x, line.y);
  ctx.restore();
}

/** Each line's background, one shape (so where lines' backgrounds meet they don't darken), round the line's letters. */
function backgrounds(ctx: Context, block: TextBlock, layout: TextLayout) {
  const pad = block.background.padding * layout.fontPx;
  const half = Math.max(layout.linePx, layout.fontPx) / 2;
  ctx.beginPath();
  for (const line of layout.lines) {
    if (!line.text) continue;
    const w = line.width + pad * 2, h = half * 2 + pad * 2;
    const r = Math.min(block.background.radius * layout.fontPx, w / 2, h / 2);
    if (ctx.roundRect) ctx.roundRect(line.x - pad, line.y - half - pad, w, h, r);
    else ctx.rect(line.x - pad, line.y - half - pad, w, h);
  }
  ctx.fill("nonzero");
}

/** Spare canvases the frame's size, for blocks with effects: the letters, and the block before its opacity. */
const spares: (OffscreenCanvas | null)[] = [null, null];
function spare(i: number, frame: Size): Context {
  let canvas = spares[i];
  if (!canvas || canvas.width !== frame.width || canvas.height !== frame.height) spares[i] = canvas = new OffscreenCanvas(frame.width, frame.height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No 2D canvas in this worker to set type on.");
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, frame.width, frame.height);
  return ctx;
}

/**
 * Only the shadow `layer` casts, `dx`, `dy` off and `blur` soft, in `colour`. A canvas casts a shadow only with what
 * it draws, so the layer is drawn far off the canvas and its shadow sent back onto it; a shadow's offset isn't turned
 * with the canvas, so a shadow falls the same way whatever the block's rotation.
 */
function cast(ctx: Context, layer: OffscreenCanvas, dx: number, dy: number, blur: number, colour: string) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const far = layer.width + Math.abs(dx) + blur * 3 + 16;
  ctx.shadowColor = colour;
  ctx.shadowBlur = blur;
  ctx.shadowOffsetX = dx + far;
  ctx.shadowOffsetY = dy;
  ctx.drawImage(layer, -far, 0);
  ctx.restore();
}

/** A block with effects: its background (casting the shadow, if it has one), its letters' shadow, their glow, the letters. */
function drawStyled(ctx: Context, block: TextBlock, layout: TextLayout, frame: Size) {
  const px = layout.fontPx;
  const { shadow, glow, background } = block;
  const lettering = spare(0, frame);
  setBlock(lettering, block, frame);
  letters(lettering, block, layout, frame, block.colour, true);
  const out = block.opacity < 1 ? spare(1, frame) : ctx;
  if (background.on) {
    out.save();
    toBox(out, block, frame);
    if (shadow.on) {
      out.shadowColor = rgba(shadow.colour, shadow.opacity);
      out.shadowBlur = shadow.blur * px;
      out.shadowOffsetX = shadow.x * px;
      out.shadowOffsetY = shadow.y * px;
    }
    out.fillStyle = rgba(background.colour, background.opacity);
    backgrounds(out, block, layout);
    out.restore();
  } else if (shadow.on) {
    cast(out, lettering.canvas, shadow.x * px, shadow.y * px, shadow.blur * px, rgba(shadow.colour, shadow.opacity));
  }
  if (glow.on && glow.strength > 0) {
    // a wide halo and a tight one, as lit type has
    const colour = rgba(glow.colour, glow.strength);
    cast(out, lettering.canvas, 0, 0, glow.size * px, colour);
    cast(out, lettering.canvas, 0, 0, (glow.size * px) / 3, colour);
  }
  out.drawImage(lettering.canvas, 0, 0);
  if (out === ctx) return;
  ctx.save();
  ctx.globalAlpha = block.opacity;
  ctx.drawImage(out.canvas, 0, 0);
  ctx.restore();
}

/**
 * Sets blocks on a canvas the frame's size, each in its colour, with its effects and at its opacity; or all as plain
 * letters in `ink` (the Inside placement's letters, where only their shape counts).
 */
export function drawBlocks(ctx: Context, blocks: readonly TextBlock[], frame: Size, ink?: string) {
  for (const block of blocks) {
    const layout = setBlock(ctx, block, frame);
    if (!ink && hasEffects(block)) {
      drawStyled(ctx, block, layout, frame);
      continue;
    }
    ctx.save();
    ctx.globalAlpha = block.opacity;
    letters(ctx, block, layout, frame, ink ?? block.colour, false);
    ctx.restore();
  }
  // an export's spares are large: let them go
  if (frame.width * frame.height > 4_000_000) spares.fill(null);
}

/** Blocks set on a see-through plate the frame's size, as a surface (rows top first, alpha not premultiplied). */
export function textPlate(gpu: Gpu, blocks: readonly TextBlock[], size: Size, ink?: string): Surface {
  const canvas = new OffscreenCanvas(size.width, size.height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No 2D canvas in this worker to set type on.");
  drawBlocks(ctx, blocks, size, ink);
  return gpu.uploadCanvas(canvas);
}

const TEXT = `
uniform sampler2D u_below;
uniform sampler2D u_ground;
uniform sampler2D u_inside;
uniform sampler2D u_over;
uniform bool u_inner;
uniform bool u_top;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 c = texelFetch(u_below, p, 0).rgb;
  if (u_inner) c = mix(texelFetch(u_ground, p, 0).rgb, c, texelFetch(u_inside, p, 0).a);
  if (u_top) { vec4 t = texelFetch(u_over, p, 0); c = mix(c, t.rgb, t.a); }
  o_col = vec4(c, 1.0);
}`;

/**
 * The text's plates put over `below`, a new surface: the plain `ground` around the Inside plate's letters (the
 * layers within them), then the Over plate on top. Each plate is optional; all are the same size.
 */
export function placeText(gpu: Gpu, below: Surface, plates: { ground?: Surface | null; inside?: Surface | null; over?: Surface | null }): Surface {
  const out = gpu.target(below.width, below.height, "rgba8");
  const inner = Boolean(plates.inside && plates.ground);
  gpu.draw(TEXT, out, {
    u_below: below,
    u_ground: plates.ground ?? below,
    u_inside: plates.inside ?? below,
    u_over: plates.over ?? below,
    u_inner: inner,
    u_top: Boolean(plates.over),
  });
  return out;
}

export const SHADERS = [TEXT];
