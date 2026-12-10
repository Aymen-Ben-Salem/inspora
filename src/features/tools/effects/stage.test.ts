import { describe, expect, it } from "vitest";
import { CENTRED, type Framing, SPLIT_GAP, clampFraming, frameRatio, newLayer, setValue } from "./design";
import { frameRect } from "./engine/framing";
import { WORK_PRESETS } from "./presets";
import { drawnKey, fitFraming, panFraming, renderSize, splitSeams, spotRadius, stillTransform, zoomFraming } from "./stage";

const lighthouse = { w: 2048, h: 1365 };

describe("the frames", () => {
  it("take their shapes: the stage's for Fill, the picture's for Original, parts of 1:2 for Split for X", () => {
    expect(frameRatio("fill", lighthouse)).toBeNull();
    expect(frameRatio("original", lighthouse)).toBeCloseTo(1.5, 2);
    expect(frameRatio("4:5", lighthouse)).toBe(0.8);
    expect(frameRatio("9:16", lighthouse)).toBe(9 / 16);
    expect(frameRatio("x2", lighthouse)).toBeCloseTo((2 + SPLIT_GAP) / 2, 6);
    expect(frameRatio("x4", lighthouse)).toBeCloseTo((4 + 3 * SPLIT_GAP) / 2, 6);
  });

  it("show Split for X's seams where X leaves its gaps, each part the same width", () => {
    for (const parts of [2, 3, 4]) {
      const seams = splitSeams(parts);
      expect(seams).toHaveLength(parts - 1);
      const part = seams[0].left;
      seams.forEach((seam, i) => {
        expect(seam.width).toBeCloseTo(part * SPLIT_GAP, 9);
        expect(seam.left).toBeCloseTo((i + 1) * part + i * seam.width, 9);
      });
      // the last part ends at the frame's edge
      expect(seams.at(-1)!.left + seams.at(-1)!.width + part).toBeCloseTo(1, 9);
    }
  });
});

describe("the framing", () => {
  // a 3:2 picture on a 600 × 400 frame: at zoom 1 it shows 600 × 400 px of it, at zoom 2 it is 1200 px wide on screen
  const picture = { w: 3000, h: 2000 };
  const box = { w: 600, h: 400 };

  it("follows the pointer, as the engine draws the frame", () => {
    // at zoom 1 the whole picture shows, so it can't move
    expect(panFraming(CENTRED, 100, 40, box, picture)).toEqual(CENTRED);
    const zoomed = { x: 0, y: 0, zoom: 2 };
    const moved = panFraming(zoomed, -150, 0, box, picture);
    expect(moved).toEqual({ x: 0.125, y: 0, zoom: 2 });
    // dragged 150 px to the left, the frame shows the part of the picture 150 px to the right
    const before = frameRect(picture, box.w, box.h, zoomed);
    const after = frameRect(picture, box.w, box.h, moved);
    expect((after.x - before.x) * 1200).toBeCloseTo(150, 9);
  });

  it("stays in bounds however far it is dragged", () => {
    const moved = panFraming({ x: 0, y: 0, zoom: 4 }, 1e5, -1e5, box, picture);
    expect(moved).toEqual(fitFraming({ x: -1, y: 1, zoom: 4 }, box, picture));
    expect(moved).toEqual({ x: -0.375, y: 0.375, zoom: 4 });
  });

  it("moves a cropped picture across all of it, even at zoom 1", () => {
    // the 3:2 picture in a square frame shows two thirds of its width: a sixth of it is hidden each side
    const square = { w: 400, h: 400 };
    const near = (actual: Framing, expected: Framing) => {
      expect(actual.zoom).toBe(expected.zoom);
      expect(actual.x).toBeCloseTo(expected.x, 9);
      expect(actual.y).toBeCloseTo(expected.y, 9);
    };
    near(panFraming(CENTRED, -1e4, 0, square, picture), { x: 1 / 6, y: 0, zoom: 1 });
    expect(panFraming(CENTRED, 0, 1e4, square, picture)).toEqual(CENTRED);
    // zoomed in twice, it shows a third of the width and half the height
    near(panFraming({ x: 0, y: 0, zoom: 2 }, 1e4, 1e4, square, picture), { x: -1 / 3, y: -0.25, zoom: 2 });
    // and a tall frame crops the other way
    expect(panFraming(CENTRED, 0, -1e4, { w: 200, h: 400 }, { w: 2000, h: 2000 })).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(panFraming(CENTRED, -1e4, 0, { w: 200, h: 400 }, { w: 2000, h: 2000 })).toEqual({ x: 0.25, y: 0, zoom: 1 });
  });

  it("fits any framing to the frame it is drawn in: the frame never shows past the picture's edge", () => {
    const shapes = [
      [{ w: 600, h: 400 }, { w: 3000, h: 2000 }],
      [{ w: 400, h: 400 }, { w: 3000, h: 2000 }],
      [{ w: 360, h: 640 }, { w: 2048, h: 1365 }],
      [{ w: 1000, h: 470 }, { w: 1200, h: 1800 }],
    ] as const;
    for (const [frame, pic] of shapes) {
      for (const framing of [CENTRED, { x: 0.5, y: -0.5, zoom: 1 }, { x: -0.2, y: 0.4, zoom: 2.5 }, { x: 0.05, y: 0.02, zoom: 9 }]) {
        const fitted = fitFraming(framing, frame, pic);
        const shown = frameRect(pic, frame.w, frame.h, fitted);
        expect(shown.x).toBeGreaterThanOrEqual(-1e-9);
        expect(shown.y).toBeGreaterThanOrEqual(-1e-9);
        expect(shown.x + shown.w).toBeLessThanOrEqual(1 + 1e-9);
        expect(shown.y + shown.h).toBeLessThanOrEqual(1 + 1e-9);
        // a framing already in bounds is left as it is
        expect(fitFraming(fitted, frame, pic)).toEqual(fitted);
      }
    }
    // the design keeps a framing that only another frame's shape allows; the stage fits it where it draws
    expect(clampFraming({ x: 0.3, y: -0.7, zoom: 0.5 })).toEqual({ x: 0.3, y: -0.5, zoom: 1 });
  });

  it("frames the still shown where the engine can't run as the engine frames the picture", () => {
    const square = { w: 400, h: 400 };
    // a sixth of the picture is a quarter of the square frame, where the 3:2 picture shows two thirds of its width
    expect(stillTransform({ x: 1 / 6, y: 0, zoom: 1 }, square, picture)).toMatch(/^scale\(1\) translate\(-25(\.0+\d*)?%, 0%\)$/);
    expect(stillTransform({ x: 0, y: 0.25, zoom: 2 }, box, picture)).toMatch(/^scale\(2\) translate\(0%, -25(\.0+\d*)?%\)$/);
    expect(stillTransform(CENTRED, { w: 0, h: 0 }, picture)).toBe("none");
  });

  it("zooms about the frame's centre, from 1 to 4", () => {
    expect(zoomFraming({ x: 0.1, y: 0, zoom: 2 }, 1.5, box, picture)).toEqual({ x: 0.1, y: 0, zoom: 3 });
    expect(zoomFraming({ x: 0.3, y: 0, zoom: 4 }, 0.1, box, picture).zoom).toBe(1);
    expect(zoomFraming(CENTRED, 10, box, picture).zoom).toBe(4);
    // zooming out pulls the centre back in where it would show past the picture's edge
    expect(zoomFraming({ x: 0.3, y: 0, zoom: 4 }, 0.5, box, picture)).toEqual({ x: 0.25, y: 0, zoom: 2 });
  });
});

describe("the stage's sizes", () => {
  it("draws at the screen's sharpness, up to twice, the long side at most the stage's limit", () => {
    expect(renderSize({ w: 600, h: 400 }, 1, 1536)).toEqual({ width: 600, height: 400 });
    expect(renderSize({ w: 600, h: 400 }, 1.5, 1536)).toEqual({ width: 900, height: 600 });
    expect(renderSize({ w: 600, h: 400 }, 3, 1536)).toEqual({ width: 1200, height: 800 });
    expect(renderSize({ w: 1200, h: 800 }, 2, 1536)).toEqual({ width: 1536, height: 1024 });
    expect(renderSize({ w: 0, h: 0 }, 2, 1536)).toEqual({ width: 1, height: 1 });
  });

  it("rings a spot mask where the engine draws it: its size a share of half the frame's diagonal", () => {
    expect(spotRadius(0.5, { w: 300, h: 400 })).toBe(125);
    expect(spotRadius(1, { w: 600, h: 800 })).toBe(500);
  });
});

describe("what the stage draws", () => {
  it("is the same for layers that differ only in their ids or the preset they came from, and changes with any drawn part", () => {
    const layer = newLayer("halftone", "a");
    const look = drawnKey([layer]);
    expect(drawnKey([{ ...layer, id: "b", preset: WORK_PRESETS[0].post }])).toBe(look);
    for (const changed of [setValue(layer, "detail", 30), { ...layer, opacity: 0.5 }, { ...layer, hidden: true }, { ...layer, blend: "multiply" as const }, { ...layer, mask: { ...layer.mask, kind: "spot" as const } }]) {
      expect(drawnKey([changed])).not.toBe(look);
    }
    expect(drawnKey([layer, newLayer("dither")])).not.toBe(drawnKey([newLayer("dither"), layer]));
  });
});
