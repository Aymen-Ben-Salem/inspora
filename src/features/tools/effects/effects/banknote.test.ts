import { describe, expect, it } from "vitest";
import { engravingGrid } from "./banknote";

const size = (width: number, height: number) => ({ width, height });

describe("engravingGrid", () => {
  it("reads the picture at up to 700 rows, its light smoothed by three boxes and its form over 4% of the rows", () => {
    expect(engravingGrid(size(1600, 900), size(1600, 900))).toEqual({ cols: 1244, rows: 700, boxes: 3, formRadius: 28 });
    expect(engravingGrid(size(400, 300), size(400, 300))).toEqual({ cols: 400, rows: 300, boxes: 3, formRadius: 12 });
  });

  it("lays a draft's grid out at the draft's own pixels where those are coarser, its smoothing matched", () => {
    // a box of a cell has a variance of 2/3 of a cell squared: one box at 0.64 of the cells is the full render's three
    expect(engravingGrid(size(1600, 900), size(800, 450))).toEqual({ cols: 800, rows: 450, boxes: 1, formRadius: 18 });
    expect(engravingGrid(size(1600, 900), size(1280, 560))).toEqual({ cols: 996, rows: 560, boxes: 2, formRadius: 22 });
  });

  it("keeps the full render's grid for a draft whose pixels are finer", () => {
    expect(engravingGrid(size(3200, 1800), size(1600, 900))).toEqual({ cols: 1244, rows: 700, boxes: 3, formRadius: 28 });
    expect(engravingGrid(size(1000, 900), size(800, 720))).toEqual({ cols: 778, rows: 700, boxes: 3, formRadius: 28 });
  });
});
