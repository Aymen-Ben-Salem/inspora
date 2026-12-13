import { describe, expect, it } from "vitest";
import { CLIP_FPS, ZOOM_MAX, ZOOM_MIN, aimZoom, clampAim, clipFrameView, defaultAim, detailCentre, zoomAt, zoomView } from "./zoom";

const AIM = clampAim({ x: 0.5, y: 0.1, w: 0.4 }); // 2.5×, towards the top

describe("the zoom clip's camera", () => {
  it("keeps the aim's box within the frame and its zoom between 1.5× and 4×", () => {
    expect(clampAim({ x: 0.9, y: -0.2, w: 0.1 })).toEqual({ x: 0.75, y: 0, w: 1 / ZOOM_MAX });
    expect(clampAim({ x: 0, y: 0, w: 0.9 })).toEqual({ x: 0, y: 0, w: 1 / ZOOM_MIN });
    expect(aimZoom(AIM)).toBeCloseTo(2.5);
  });

  it("goes in, out, or in and back out, holding still at the ends", () => {
    expect(zoomAt("in", 0, 2.5)).toBe(1);
    expect(zoomAt("in", 0.05, 2.5)).toBe(1);
    expect(zoomAt("in", 1, 2.5)).toBeCloseTo(2.5);
    expect(zoomAt("out", 0, 2.5)).toBeCloseTo(2.5);
    expect(zoomAt("out", 1, 2.5)).toBe(1);
    expect(zoomAt("inout", 0, 2.5)).toBe(1);
    expect(zoomAt("inout", 0.5, 2.5)).toBeCloseTo(2.5);
    expect(zoomAt("inout", 1, 2.5)).toBe(1);
    // always moving the same way
    for (let t = 0.01; t <= 1; t += 0.01) expect(zoomAt("in", t, 2.5)).toBeGreaterThanOrEqual(zoomAt("in", t - 0.01, 2.5));
  });

  it("shows the whole frame at 1× and ends on the aim's box", () => {
    expect(zoomView(AIM, 1)).toEqual({ x: 0, y: 0, w: 1, h: 1 });
    const end = zoomView(AIM, aimZoom(AIM));
    expect(end.w).toBeCloseTo(AIM.w);
    expect(end.x).toBeCloseTo(AIM.x);
    expect(end.y).toBeCloseTo(AIM.y);
    // on the way, the view stays inside the frame
    for (const z of [1.2, 1.7, 2.2]) {
      const v = zoomView(AIM, z);
      expect(v.x).toBeGreaterThanOrEqual(0);
      expect(v.y).toBeGreaterThanOrEqual(0);
      expect(v.x + v.w).toBeLessThanOrEqual(1 + 1e-9);
      expect(v.y + v.h).toBeLessThanOrEqual(1 + 1e-9);
    }
  });

  it("frames each of a clip's frames, at 60 a second; In and out's last frame leads back into its first", () => {
    const frames = 5 * CLIP_FPS;
    expect(clipFrameView(AIM, "in", 0, frames)).toEqual({ x: 0, y: 0, w: 1, h: 1 });
    expect(clipFrameView(AIM, "inout", frames, frames)).toEqual(clipFrameView(AIM, "inout", 0, frames));
    // the encoder's warm-up, before the clip: a loop's end, or the clip's first frame held
    expect(clipFrameView(AIM, "inout", -1, frames)).toEqual(clipFrameView(AIM, "inout", frames - 1, frames));
    expect(clipFrameView(AIM, "out", -30, frames)).toEqual(clipFrameView(AIM, "out", 0, frames));
  });

  it("aims at first where the picture has the most detail, away from its edges", () => {
    // a flat grey picture with a busy patch at the bottom right
    const side = 32;
    const grey = new Float32Array(side * side).fill(0.5);
    for (let y = 22; y < 28; y++) for (let x = 20; x < 26; x++) grey[y * side + x] = (x + y) % 2 ? 0 : 1;
    const centre = detailCentre(grey, side, side);
    expect(centre.x).toBeGreaterThan(0.6);
    expect(centre.y).toBeGreaterThan(0.6);
    expect(detailCentre(new Float32Array(side * side).fill(0.5), side, side)).toEqual({ x: 0.5, y: 0.5 });
    const aim = defaultAim(centre);
    expect(aimZoom(aim)).toBeCloseTo(2.5);
    expect(aim.x + aim.w / 2).toBeCloseTo(centre.x, 1);
  });
});
