import { describe, expect, it } from "vitest";
import { BITRATE_1080P60, avcCodecs, cappedQuantizer, searchQuantizer, videoBitrate, vp9Codecs } from "./video-config";

describe("video settings", () => {
  it("gives Max about 20 Mbit/s at 1080p60, and scales by pixels and frame rate", () => {
    expect(videoBitrate("max", 1920, 1080, 60)).toBe(20e6);
    expect(videoBitrate("high", 1920, 1080, 60)).toBe(BITRATE_1080P60.high);
    expect(videoBitrate("high", 3840, 2160, 60)).toBe(4 * BITRATE_1080P60.high);
    expect(videoBitrate("high", 1920, 1080, 30)).toBeLessThan(BITRATE_1080P60.high);
    expect(videoBitrate("high", 1920, 1080, 30)).toBeGreaterThan(BITRATE_1080P60.high / 2);
    expect(videoBitrate("high", 1920, 1080, 30, { grain: true })).toBeGreaterThan(videoBitrate("high", 1920, 1080, 30));
    expect(videoBitrate("high", 1920, 1080, 30, { vp9: true })).toBeLessThan(videoBitrate("high", 1920, 1080, 30));
    expect(videoBitrate("max", 8000, 8000, 60, { grain: true })).toBe(100e6);
    expect(videoBitrate("low", 1, 1, 24)).toBeGreaterThan(0);
  });

  it("asks for H.264 High at the level the clip needs first", () => {
    expect(avcCodecs(1920, 1080, 30)[0]).toBe("avc1.640028"); // 4.0
    expect(avcCodecs(1920, 1080, 60)[0]).toBe("avc1.64002A"); // 4.2
    expect(avcCodecs(3840, 2160, 30)[0]).toBe("avc1.640033"); // 5.1
    expect(avcCodecs(3840, 2160, 60)[0]).toBe("avc1.640034"); // 5.2
    expect(avcCodecs(1280, 720, 30)).toContain("avc1.4D001F");
    expect(avcCodecs(1280, 720, 30)).toContain("avc1.42E01F");
  });

  it("asks for VP9 at the level the clip needs first", () => {
    expect(vp9Codecs(1920, 1080, 30)[0]).toBe("vp09.00.40.08");
    expect(vp9Codecs(1920, 1080, 60)[0]).toBe("vp09.00.41.08");
    expect(vp9Codecs(3840, 2160, 60)[0]).toBe("vp09.00.51.08");
  });

  it("guesses the quantizer that fits a busy picture into the quality's bitrate by the usual rule", () => {
    expect(cappedQuantizer(10, 5e6, 8e6)).toBe(10);
    expect(cappedQuantizer(10, 16e6, 8e6)).toBe(16); // twice the bits: 6 steps coarser
    expect(cappedQuantizer(10, 20e6, 8e6)).toBe(18);
    expect(cappedQuantizer(40, 1e12, 1e6)).toBe(51);
    expect(cappedQuantizer(10, 0, 8e6)).toBe(10);
  });

  it("searches for the finest quantizer within the bitrate, the guess first", async () => {
    // bits that halve every 6 steps: the guess is right, and nothing finer fits
    const even = (q: number) => 200e6 / 2 ** ((q - 10) / 6);
    const tried: number[] = [];
    const evenly = await searchQuantizer(10, even(10), 13e6, async (q) => (tried.push(q), even(q)));
    expect(evenly).toBe(34);
    expect(even(evenly - 1)).toBeGreaterThan(13e6);
    expect(tried[0]).toBe(34);
    // grain: its bits halve every 3 steps until it's gone (as a grainy design's did in Chrome), so the guess (34)
    // would drop the grain for nothing; 22 keeps it within the cap
    const steep = (q: number) => Math.max(0.4e6, 200e6 / 2 ** ((q - 10) / 3));
    const steps: number[] = [];
    const grainy = await searchQuantizer(10, steep(10), 13e6, async (q) => (steps.push(q), steep(q)));
    expect(grainy).toBe(22);
    expect(steep(grainy)).toBeLessThanOrEqual(13e6);
    expect(steep(grainy - 1)).toBeGreaterThan(13e6);
    expect(steps.length).toBeLessThanOrEqual(7);
    // the guess too fine: the search goes on above it
    const late = (q: number) => (q < 40 ? 50e6 : 1e6);
    expect(await searchQuantizer(10, 20e6, 13e6, async (q) => late(q))).toBe(40);
    // nothing fits: the coarsest there is, never measured
    const never: number[] = [];
    expect(await searchQuantizer(10, 1e9, 1e6, async (q) => (never.push(q), 1e9))).toBe(51);
    expect(never).not.toContain(51);
  });
});
