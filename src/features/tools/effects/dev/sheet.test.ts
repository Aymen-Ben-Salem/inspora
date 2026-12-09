import { describe, expect, it } from "vitest";
import { dragSetting, layerAt, type Measured, median, resultsText, sizeFor, unseen, verdicts } from "./sheet";

// The effects sheet's arithmetic: sizes, where a drag moves a slider, and the verdicts against the spec's minimums.

const held = (frameGapMs: number, longTaskMs: number | null = 0) => ({ frameGapMs, longTaskMs });
const row = (over: Partial<Measured> = {}): Measured => ({
  effect: "halftone",
  picture: "mj-lighthouse-field",
  draftsPerSecond: 40,
  fullMs: 120,
  held: held(20),
  largest: { size: { width: 8192, height: 4584 }, draftsPerSecond: 6, fullMs: 900, held: held(30) },
  ...over,
});

describe("the effects sheet", () => {
  it("sizes a picture by its long side", () => {
    expect(sizeFor({ w: 2048, h: 1146 }, 1536)).toEqual({ width: 1536, height: 860 });
    expect(sizeFor({ w: 1650, h: 2048 }, 1536)).toEqual({ width: 1238, height: 1536 });
  });

  it("drags an effect's first slider through the middle half of its range, on its steps", () => {
    expect(dragSetting("paint")?.key).toBe("brush");
    expect(layerAt("paint", 0).values.brush).toBe(0.25);
    expect(layerAt("paint", 1).values.brush).toBe(0.75);
    expect(layerAt("reeded", 0.5).values.ribs).toBe(62);
    expect(layerAt("paint").values.brush).toBe(0.5); // its default
  });

  it("never asks for the same design twice, so the layer cache can't answer for an effect", () => {
    const layer = layerAt("paint", 0.5), a = unseen(layer), b = unseen(layer);
    expect(a.tone.light).not.toBe(b.tone.light);
    expect(Math.abs(b.tone.light - layer.tone.light)).toBeLessThan(1e-4); // no change anyone could see
    expect(a.values).toEqual(layer.values);
  });

  it("takes the median", () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNaN();
  });

  it("judges each measurement against the minimums, phones by their own", () => {
    expect(verdicts(row(), false)).toEqual({ drafts: true, full: true, held: true, largest: { drafts: false, full: false, held: true } });
    const slow = row({ draftsPerSecond: 20, fullMs: 320, held: held(10, 60), largest: { size: { width: 1, height: 1 }, draftsPerSecond: 31, fullMs: 1, held: held(80, null) } });
    expect(verdicts(slow, false)).toEqual({ drafts: false, full: false, held: false, largest: { drafts: true, full: true, held: false } });
    expect(verdicts(slow, true).drafts).toBe(true);
    expect(verdicts(row({ largest: null }), false).largest).toBeNull(); // not measured yet
    expect(verdicts(row({ fullMs: Number.NaN }), false).full).toBe(false); // none finished
  });

  it("writes a table for the ticket, marking misses", () => {
    const failedLargest = { size: { width: 8192, height: 4584 }, draftsPerSecond: 0, fullMs: Number.NaN, held: held(0), failed: "Out of memory." };
    const rows = [row(), row({ effect: "paint", fullMs: 400, held: held(12, null) }), row({ effect: "dither", largest: null }), row({ effect: "focus", largest: failedLargest })];
    const text = resultsText(rows, { device: "laptop", gpu: "Intel", phone: false, when: "2026-12-09 15:00" });
    const lines = text.split("\n");
    expect(lines).toContain("| halftone | mj-lighthouse-field | 40.0 | 120 | 20 / 0 | 8192×4584 | 6.0 ✗ | 900 ✗ | 30 / 0 |");
    expect(lines).toContain("| paint | mj-lighthouse-field | 40.0 | 400 ✗ | 12 / n/a | 8192×4584 | 6.0 ✗ | 900 ✗ | 30 / 0 |");
    expect(lines).toContain("| dither | mj-lighthouse-field | 40.0 | 120 | 20 / 0 | – | – | – | – |");
    expect(lines).toContain("|  | failed at 8192×4584: Out of memory. |  |  |  |  |  |  |  |");
    for (const line of lines.filter((l) => l.startsWith("|"))) expect(line.split("|").length, line).toBe(11); // nine columns each
  });
});
