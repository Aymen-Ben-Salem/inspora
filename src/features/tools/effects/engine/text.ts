import type { TextBlock } from "../design";
import { fontById, FONTS } from "../text/fonts";
import { layoutText, type TextLayout } from "../text/layout";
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

/** Sets blocks on a canvas the frame's size, each in its colour and at its opacity, or all in `ink`. */
export function drawBlocks(ctx: Context, blocks: readonly TextBlock[], frame: Size, ink?: string) {
  for (const block of blocks) {
    const layout = setBlock(ctx, block, frame);
    ctx.save();
    ctx.translate(block.x * frame.width, block.y * frame.height);
    ctx.rotate((block.rotate * Math.PI) / 180);
    ctx.globalAlpha = block.opacity;
    ctx.fillStyle = ink ?? block.colour;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    for (const line of layout.lines) if (line.text) ctx.fillText(line.text, line.x, line.y);
    ctx.restore();
  }
}

/** Blocks set on a see-through plate the frame's size, as a surface (rows top first, alpha not premultiplied). */
export function textPlate(gpu: Gpu, blocks: readonly TextBlock[], size: Size, ink?: string): Surface {
  const canvas = new OffscreenCanvas(size.width, size.height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No 2D canvas in this worker to set type on.");
  drawBlocks(ctx, blocks, size, ink);
  const bitmap = canvas.transferToImageBitmap();
  try {
    return gpu.uploadImage(bitmap);
  } finally {
    bitmap.close();
  }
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
