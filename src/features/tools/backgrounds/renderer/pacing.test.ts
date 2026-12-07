import { describe, expect, it } from "vitest";
import { FramePacer, ResolutionGovernor, backingSize, dprCap } from "./pacing";

/** Feeds `count` refreshes `interval` ms apart; returns how many of them drew. */
function refreshes(pacer: FramePacer, interval: number, count: number, start = 1000) {
  let drawn = 0;
  for (let i = 0; i < count; i++) if (pacer.tick(start + i * interval)) drawn++;
  return drawn;
}

describe("frame pacing", () => {
  it("draws about 60 frames a second, on whole refreshes, whatever the screen's rate", () => {
    const rates: [hz: number, every: number][] = [[60, 1], [90, 1], [120, 2], [144, 2], [240, 4]];
    for (const [hz, every] of rates) {
      const pacer = new FramePacer();
      refreshes(pacer, 1000 / hz, 31);
      expect(pacer.every, `${hz} Hz`).toBe(every);
    }
  });

  it("draws the first frame after a pause at once", () => {
    const pacer = new FramePacer();
    refreshes(pacer, 1000 / 120, 31);
    pacer.reset();
    expect(pacer.tick(5000)).toBe(true);
  });
});

describe("adaptive resolution", () => {
  const frames = (governor: ResolutionGovernor, interval: number, seconds: number, from: number) => {
    let now = from;
    for (; now < from + seconds * 1000; now += interval) governor.update(interval, now);
    return now;
  };

  it("ignores the first second after a start, then drops 15% after half a second of slow frames", () => {
    const governor = new ResolutionGovernor();
    governor.start(0);
    frames(governor, 40, 0.9, 0);
    expect(governor.scale).toBe(1);
    frames(governor, 40, 0.6, 1000);
    expect(governor.scale).toBe(0.85);
  });

  it("goes no lower than half, and climbs back 0.1 after five smooth seconds", () => {
    const governor = new ResolutionGovernor();
    governor.start(0);
    let now = frames(governor, 100, 30, 1000);
    expect(governor.scale).toBe(0.5);
    now = frames(governor, 16.7, 4.5, now);
    expect(governor.scale).toBe(0.5);
    frames(governor, 16.7, 1, now);
    expect(governor.scale).toBe(0.6);
  });

  it("leaves a screen running at 50 to 60 frames a second alone", () => {
    const governor = new ResolutionGovernor();
    governor.start(0);
    let now = frames(governor, 20, 20, 1000);
    expect(governor.scale).toBe(1);
    // on a 60 Hz screen: one frame in five misses its refresh (50 a second)
    for (let i = 0; i < 600; i++) {
      const interval = i % 5 === 4 ? 1000 / 30 : 1000 / 60;
      now += interval;
      governor.update(interval, now);
    }
    expect(governor.scale).toBe(1);
  });

  it("counts a frame that misses one refresh as slow at 120 Hz too, drawing every second one", () => {
    const governor = new ResolutionGovernor();
    governor.start(0);
    frames(governor, 25, 0.6, 1000);
    expect(governor.scale).toBe(0.85);
  });

  it("goes back to the scale that held when a raise fails, and waits twice as long before the next", () => {
    const governor = new ResolutionGovernor();
    governor.start(0);
    let now = frames(governor, 40, 0.6, 1000);
    expect(governor.scale).toBe(0.85);
    now = frames(governor, 16.7, 6.5, now);
    expect(governor.scale).toBe(0.95);
    // too much: it goes back to 0.85, not 15% under 0.95
    now = frames(governor, 40, 1.6, now);
    expect(governor.scale).toBe(0.85);
    now = frames(governor, 16.7, 6.1, now);
    expect(governor.scale, "five smooth seconds are no longer enough").toBe(0.85);
    now = frames(governor, 16.7, 5, now);
    expect(governor.scale).toBe(0.95);
    now = frames(governor, 40, 1.6, now);
    expect(governor.scale).toBe(0.85);
    now = frames(governor, 16.7, 12, now);
    expect(governor.scale, "now it waits 20 s").toBe(0.85);
    // a fresh start tries at the usual pace again
    governor.start(now);
    now = frames(governor, 16.7, 6.5, now);
    expect(governor.scale).toBe(0.95);
  });

  it("drops the usual 15% when frames slow down long after a raise", () => {
    const governor = new ResolutionGovernor();
    governor.start(0);
    let now = frames(governor, 40, 0.6, 1000);
    now = frames(governor, 16.7, 6.5, now);
    now = frames(governor, 16.7, 6.5, now);
    expect(governor.scale).toBe(1);
    now = frames(governor, 16.7, 25, now);
    frames(governor, 40, 1.6, now);
    expect(governor.scale).toBe(0.85);
  });
});

describe("the canvas's drawing size", () => {
  const options = { dpr: 2, cap: 2, scale: 1, maxPixels: 4_200_000 };

  it("caps the pixel ratio at 2, or 1.5 on touch screens", () => {
    expect(dprCap(false)).toBe(2);
    expect(dprCap(true)).toBe(1.5);
    expect(backingSize({ width: 400, height: 300 }, { ...options, dpr: 3, cap: dprCap(true) })).toEqual([600, 450]);
  });

  it("uses the screen's exact pixel box when nothing is scaled", () => {
    expect(backingSize({ width: 400.4, height: 300.2 }, { ...options, devicePixels: { width: 801, height: 600 } })).toEqual([801, 600]);
    expect(backingSize({ width: 400, height: 300 }, { ...options, scale: 0.85, devicePixels: { width: 800, height: 600 } })).toEqual([680, 510]);
  });

  it("stays within the pixel budget, keeping the shape", () => {
    const [width, height] = backingSize({ width: 2560, height: 1440 }, options);
    expect(width * height).toBeLessThanOrEqual(4_200_000);
    expect(width / height).toBeCloseTo(16 / 9, 2);
  });
});
