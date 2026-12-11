import { describe, expect, it } from "vitest";
import { glyphsOf, rainLight, rainOf } from "./rain";

const SETTINGS = { size: 0.026, density: 0.75, tail: 0.16, depth: 0.7 };

describe("glyphsOf", () => {
  it("draws Code from the kana (each twice and once mirrored) and its type, the others from type alone", () => {
    const code = glyphsOf("matrix");
    expect(code.filter((g) => "kana" in g && g.mirrored)).toHaveLength(44);
    expect(code).toHaveLength(44 * 3 + 21);
    expect(glyphsOf("digits")).toHaveLength(10);
    expect(glyphsOf("latin").every((g) => "char" in g)).toBe(true);
  });
});

describe("rainOf", () => {
  const lit = () => 1, dark = () => 0;

  it("gives a seed the same rain every time, and another seed another", () => {
    const a = rainOf(7, SETTINGS, 153, 800, 500, lit), b = rainOf(7, SETTINGS, 153, 800, 500, lit), c = rainOf(8, SETTINGS, 153, 800, 500, lit);
    expect(b).toEqual(a);
    expect(c.layers[2].glyphs).not.toEqual(a.layers[2].glyphs);
  });

  it("rains where the picture is lit and leaves the dark to the far, dim streaks", () => {
    const bright = rainOf(7, SETTINGS, 153, 800, 500, lit), black = rainOf(7, SETTINGS, 153, 800, 500, dark);
    const count = (r: ReturnType<typeof rainOf>, i: number) => r.layers[i].glyphs.length / 4;
    expect(count(bright, 2)).toBeGreaterThan(100);
    expect(count(black, 2)).toBe(0); // the near glyphs need light
    expect(count(black, 0)).toBeGreaterThan(0); // the far ones keep a sparse streak
    expect(black.dots.length).toBeLessThan(bright.dots.length / 10);
  });

  it("puts every glyph in the frame's reach with an index among the glyphs and an opacity up to 1", () => {
    const r = rainOf(3, SETTINGS, 153, 800, 500, lit), wrong: number[][] = []; // one expect, not one a value: thousands are slow
    for (const layer of r.layers)
      for (let i = 0; i < layer.glyphs.length; i += 4) {
        const [, y, index, alpha] = layer.glyphs.slice(i, i + 4);
        if (y < -layer.gpx * 1.1 || y > 500 + layer.gpx * 1.1 || index < 0 || index >= 153 || alpha > 1) wrong.push([y, index, alpha]);
      }
    expect(r.layers.some((layer) => layer.glyphs.length > 0)).toBe(true);
    expect(wrong).toEqual([]);
  });

  it("drops the far columns at no Depth", () => {
    const flat = rainOf(7, { ...SETTINGS, depth: 0 }, 153, 800, 500, lit);
    expect(flat.layers).toHaveLength(1);
  });
});

describe("rainLight", () => {
  const TONE = { contrast: 1, light: 0, invert: false };
  /** An RGBA grid of greys. */
  const greys = (values: number[]) => Uint8Array.from(values.flatMap((v) => [v, v, v, 255]));

  it("stretches a dull picture so its lights reach 1 and its darks 0", () => {
    // inverted, so the plain-ground lift stays out of it
    const L = rainLight(greys(Array.from({ length: 100 }, (_, i) => 90 + Math.round((i / 99) * 60))), 10, 10, { ...TONE, invert: true });
    expect(Math.max(...L)).toBeCloseTo(1, 1);
    expect(Math.min(...L)).toBeCloseTo(0, 1);
  });

  it("turns a subject on a plain light ground into the light, and the ground dark", () => {
    const cols = 30, rows = 20, values: number[] = [];
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) values.push(Math.hypot(x + 0.5 - 15, y + 0.5 - 10) < 5 ? 30 : 225);
    const L = rainLight(greys(values), cols, rows, TONE);
    expect(L[10 * cols + 15]).toBeGreaterThan(0.6); // the dark subject rains
    expect(L[1 * cols + 1]).toBeLessThan(0.3); // its plain ground goes dark
    const kept = rainLight(greys(values), cols, rows, { ...TONE, invert: true });
    expect(kept[1 * cols + 1]).toBeLessThan(0.3); // inverted, the ground is dark already and nothing is lifted
    expect(kept[10 * cols + 15]).toBeGreaterThan(0.7);
  });
});
