import type { Rgb } from "../colour";
import type { Size } from "../effect";

// Pen work for Gpu.marks: lines, polylines and round dots, laid out in the full render's pixels and scaled to the
// size drawn, each mark in its colour at its opacity. A polyline is a stroke a segment, round-capped, so its joins are
// round as a canvas's `lineJoin = "round"`; at full opacity the overlap at a join doesn't show. Contour, Sketch,
// Lines' Angles, String art, Stipple and Pointillism draw through it, and the SVG export can read the same marks.

export class Strokes {
  private data = new Float32Array(9 * 1024);
  private n = 0;
  private readonly kx: number;
  private readonly ky: number;
  private readonly kw: number;

  /** Marks laid out at `full`, to be drawn at `size`. */
  constructor(size: Size, full: Size) {
    this.kx = size.width / full.width;
    this.ky = size.height / full.height;
    this.kw = (this.kx + this.ky) / 2;
  }

  private room() {
    if ((this.n + 1) * 9 <= this.data.length) return;
    const more = new Float32Array(this.data.length * 2);
    more.set(this.data);
    this.data = more;
  }

  /** A straight stroke from (x0, y0) to (x1, y1), `width` across. */
  segment(x0: number, y0: number, x1: number, y1: number, width: number, opacity: number, rgb: Rgb) {
    this.room();
    this.data.set([x0 * this.kx, y0 * this.ky, x1 * this.kx, y1 * this.ky, width * this.kw, opacity, rgb[0], rgb[1], rgb[2]], this.n * 9);
    this.n++;
  }

  /** A polyline through points x, y, x, y… from `from` to `to` (point indices, `to` excluded). */
  line(points: ArrayLike<number>, width: number, opacity: number, rgb: Rgb, from = 0, to = points.length / 2) {
    for (let i = from + 1; i < to; i++) this.segment(points[i * 2 - 2], points[i * 2 - 1], points[i * 2], points[i * 2 + 1], width, opacity, rgb);
  }

  /** A round dot of radius r. */
  dot(x: number, y: number, r: number, opacity: number, rgb: Rgb) {
    this.segment(x, y, x, y, 2 * r, opacity, rgb);
  }

  get count(): number {
    return this.n;
  }

  /** The marks for gpu.marks(target, "strokes", …). */
  get marks(): Float32Array {
    return this.data.subarray(0, this.n * 9);
  }
}
