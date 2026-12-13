import { turnedSquare, type VectorArt, type VectorPart } from "../../export/svg";
import type { Rgb } from "../colour";
import type { Size } from "../effect";
import type { Ribbon } from "./lines";
import { type ScreenPlan, screenDots } from "./screens";

// The vector effects' marks as the SVG export writes them (export/svg.ts): the same marks their renders draw, in the
// full render's pixels.

/** A drawing of `full`'s size on its paper. */
export const vectorArt = (full: Size, paper: Rgb, parts: readonly VectorPart[]): VectorArt => ({ width: full.width, height: full.height, paper, parts });

/** Ribbons as closed shapes: each one's top edge forward, then its bottom edge back. */
export function ribbonShapes(ribbons: readonly Ribbon[]): number[][] {
  return ribbons.map(([top, bottom]) => {
    const shape: number[] = [];
    for (const [x, y] of top) shape.push(x, y);
    for (let i = bottom.length - 1; i >= 0; i--) shape.push(bottom[i][0], bottom[i][1]);
    return shape;
  });
}

/** A screened print's dots, a part a screen, printed in order: discs, or squares turned with their screen. */
export function screenArt(plan: ScreenPlan, full: Size): VectorArt {
  const blend = plan.blend === "over" ? undefined : plan.blend;
  const parts = plan.screens.map((screen): VectorPart => {
    const dots = screenDots(plan, screen, full), angle = (screen.angle * Math.PI) / 180;
    const colours = plan.colours ? dots.flatMap((d) => d.colour ?? screen.ink) : undefined;
    if (plan.shape === "square") return { kind: "polygons", fill: screen.ink, blend, polygons: dots.map((d) => turnedSquare(d.x, d.y, d.r, angle)), colours };
    return { kind: "circles", fill: screen.ink, blend, circles: dots.flatMap((d) => [d.x, d.y, d.r]), colours };
  });
  return vectorArt(full, plan.paper, parts);
}
