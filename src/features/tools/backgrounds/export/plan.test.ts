import { describe, expect, it, vi } from "vitest";
import type { Credit } from "../credits";
import { PLACEMENTS, RATIO_FRAMES } from "../frames";
import { TAU } from "../renderer/design";
import { clipPlan, frameDuration, framePhase, frameTimestamp, gifDelays, loopCounts, loopSeconds, noiseFrame } from "./clip";
import { exportFileName } from "./names";
import { EXPORT_DEFAULT, clipChoicePlan, imagePlan, summaryLine } from "./choice";
import { ByteSink } from "./sink";
import { DEFAULT_LIMITS, clipRatio, clipSupersample, durationText, fileSizeText, gifSize, imageSizes, renderSize, stillSupersample, videoResolutions, videoSize } from "./sizes";
import { changesEveryFrame } from "../effects";
import { DEFAULT_PRESET, presetDesign } from "../presets";
import { AVC_QUANTIZER, BITRATE_1080P60, avcCodecs, cappedQuantizer, searchQuantizer, videoBitrate, vp9Codecs } from "./video-config";
import { encodesFormat, videoBytes, videoSetup } from "./video";

describe("clips", () => {
  it("offer whole loops, up to four while the clip stays within a minute", () => {
    expect(loopSeconds(1)).toBe(12);
    expect(loopCounts(1)).toEqual([1, 2, 3, 4]);
    expect(loopCounts(0.4)).toEqual([1, 2]); // Folio: 30 s and 60 s
    expect(loopCounts(0.3)).toEqual([1]); // 40 s
    expect(loopCounts(0.1)).toEqual([1]); // 2 min: one loop is the clip
    expect(loopCounts(0)).toEqual([]);
  });

  it("last loops × 12 s ÷ speed to within half a frame, and end where they start", () => {
    for (const speed of [0.07, 0.3, 0.4, 0.7, 1, 1.37, 2]) {
      for (const fps of [15, 20, 24, 25, 30, 60]) {
        for (const loops of loopCounts(speed)) {
          const plan = clipPlan(speed, loops, fps, 1.234);
          expect(Math.abs(plan.seconds - (loops * 12) / speed)).toBeLessThanOrEqual(0.5 / fps + 1e-9);
          expect(plan.frames).toBe(Math.round(plan.seconds * fps));
          // the frame after the last is the first again: no seam, no repeated frame
          const after = framePhase(plan, plan.frames);
          expect(Math.min(Math.abs(after - framePhase(plan, 0)), TAU - Math.abs(after - framePhase(plan, 0)))).toBeLessThan(1e-9);
          expect(framePhase(plan, plan.frames - 1)).not.toBeCloseTo(framePhase(plan, 0), 6);
          // a pre-roll counts back from the end
          expect(framePhase(plan, -1)).toBeCloseTo(framePhase(plan, plan.frames - 1), 9);
        }
      }
    }
  });

  it("time frames in whole microseconds that never drift", () => {
    const plan = clipPlan(0.4, 1, 30);
    expect(frameTimestamp(plan, 0)).toBe(0);
    expect(frameTimestamp(plan, 3)).toBe(100000);
    let total = 0;
    for (let i = 0; i < plan.frames; i++) total += frameDuration(plan, i);
    expect(total).toBe(frameTimestamp(plan, plan.frames));
    expect(Math.abs(total / 1e6 - plan.seconds)).toBeLessThan(1e-6);
  });

  it("give a GIF delays that add up to its length, frame rates that don't divide 100 included", () => {
    for (const fps of [15, 20, 25]) {
      const delays = gifDelays(450, fps);
      expect(delays.reduce((a, b) => a + b, 0)).toBe(Math.round((450 * 100) / fps));
      expect(Math.min(...delays)).toBeGreaterThanOrEqual(4);
    }
    expect(gifDelays(3, 15)).toEqual([7, 6, 7]);
  });

  it("hold grain and the dither for two frames above 30 fps", () => {
    expect([0, 1, 2, 3].map((i) => noiseFrame(60, i))).toEqual([0, 0, 1, 1]);
    expect([0, 1, 2].map((i) => noiseFrame(30, i))).toEqual([0, 1, 2]);
  });
});

describe("image sizes", () => {
  it("follow the frame or placement, the iPhone wallpaper first for Phone", () => {
    for (const frame of [...RATIO_FRAMES.filter((f) => f !== "fill"), ...PLACEMENTS]) expect(imageSizes(frame, "one", 1).length).toBeGreaterThanOrEqual(3);
    expect(imageSizes("phone", "one", 1)[0]).toEqual({ width: 1320, height: 2868, label: "iPhone wallpaper" });
    expect(imageSizes("16:9", "one", 1).at(-1)).toEqual({ width: 3840, height: 2160, label: "4K" });
  });

  it("take the stage's own shape for Fill, then named ones", () => {
    const sizes = imageSizes("fill", "one", 1.5);
    expect(sizes.slice(0, 3)).toEqual([
      { width: 1920, height: 1280, label: "Standard" },
      { width: 2880, height: 1920, label: "Large" },
      { width: 3840, height: 2560, label: "4K" },
    ]);
    expect(sizes.map((s) => s.label)).toEqual(["Standard", "Large", "4K", "Link preview", "Story", "Square"]);
    expect(imageSizes("fill", "one", 0.5)[0]).toEqual({ width: 960, height: 1920, label: "Standard" });
  });

  it("offer a custom frame at its size and twice it", () => {
    expect(imageSizes("1600:900", "one", 1)).toEqual([
      { width: 1600, height: 900, label: "Custom" },
      { width: 3200, height: 1800, label: "2×" },
    ]);
  });

  it("make X pairs from 7:8 images, a split pair from one picture twice as wide", () => {
    for (const layout of ["mirror", "turn", "split"] as const) {
      expect(imageSizes("hero", layout, 1).map((s) => [s.width, s.height])).toEqual([[1050, 1200], [1400, 1600], [2100, 2400]]);
    }
    expect(renderSize("split", { width: 1050, height: 1200 })).toEqual([2100, 1200]);
    expect(renderSize("mirror", { width: 1050, height: 1200 })).toEqual([1050, 1200]);
  });

  it("offer only what the device can make, and something always", () => {
    const touch = { maxSide: 16384, maxPixels: 16.7e6, touch: true };
    expect(imageSizes("desktop", "one", 1, touch).map((s) => s.label)).toEqual(["MacBook", "Retina"]); // 5K is 16.4 MP
    expect(imageSizes("1:1", "one", 1, touch).map((s) => s.label)).toEqual(["Post", "Large"]);
    expect(imageSizes("hero", "split", 1, touch).map((s) => s.label)).toEqual(["Standard", "Large"]); // XL is 4200 × 2400
    const small = { maxSide: 4096, maxPixels: 40e6, touch: false };
    expect(imageSizes("1:1", "one", 1, small).map((s) => s.label)).toEqual(["Post", "Large", "XL"]);
    expect(imageSizes("8192:4096", "one", 1, small)).toEqual([{ width: 4096, height: 2048, label: "Largest here" }]);
  });

  it("supersample stills up to 4.6 MP, never on a touch screen", () => {
    expect(stillSupersample(1920, 1080)).toBe(2);
    expect(stillSupersample(2800, 1600)).toBe(2); // a Large split pair still is
    expect(stillSupersample(4200, 2400)).toBe(1);
    expect(stillSupersample(3840, 2160)).toBe(1);
    expect(stillSupersample(1920, 1080, { ...DEFAULT_LIMITS, touch: true })).toBe(1);
    expect(stillSupersample(3000, 1000, { ...DEFAULT_LIMITS, maxSide: 4096 })).toBe(1);
  });
});

describe("clip sizes", () => {
  it("put the resolution on the shorter side, in even pixels", () => {
    expect(videoSize(16 / 9, 1080)).toEqual([1920, 1080]);
    expect(videoSize(9 / 16, 2160)).toEqual([2160, 3840]);
    expect(videoSize(1.586, 720)).toEqual([1142, 720]);
    expect(videoSize(3, 2160)).toEqual([3840, 1280]); // the long side stays within 4K
    expect(videoSize(16 / 9, 2160, 2560)).toEqual([2560, 1440]); // recorded in real time: at most 2560
  });

  it("take the frame's shape, the stage's for Fill, or the one chosen", () => {
    expect(clipRatio("fill", "frame", 1.25)).toBe(1.25);
    expect(clipRatio("9:16", "frame", 1.25)).toBeCloseTo(9 / 16);
    expect(clipRatio("hero", "1:1", 1.25)).toBe(1);
  });

  it("make a GIF the width chosen, narrower when it would be over 1920 tall", () => {
    expect(gifSize(16 / 9, 480)).toEqual([480, 270]);
    expect(gifSize(9 / 16, 1080)).toEqual([1080, 1920]);
    expect(gifSize(1 / 8, 480)).toEqual([240, 1920]);
  });

  it("say sizes and lengths in words", () => {
    expect(fileSizeText(820_000)).toBe("820 KB");
    expect(fileSizeText(3_300_000)).toBe("3.3 MB");
    expect(fileSizeText(23_400_000)).toBe("23 MB");
    expect(fileSizeText(1_234_000_000)).toBe("1.2 GB");
    expect(durationText(7.5)).toBe("7.5 s");
    expect(durationText(30)).toBe("30 s");
    expect(durationText(120)).toBe("2 min");
  });
});

describe("video encoding", () => {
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

  /**
   * A stand-in WebCodecs encoder: which settings it takes, whether a codec's frames come back out of order, and
   * whether it honours a quantizer (its frames' sizes follow it) or ignores one.
   */
  const fakeEncoder = (supports: (config: VideoEncoderConfig) => boolean, reorders: (codec: string) => boolean, honoursQuantizer = true) =>
    class {
      static isConfigSupported = async (config: VideoEncoderConfig) => ({ supported: supports(config), config });
      state = "unconfigured";
      private codec = "";
      private frames: { timestamp: number; quantizer?: number | null }[] = [];
      constructor(private init: { output: (chunk: { timestamp: number; byteLength: number }) => void }) {}
      configure(config: VideoEncoderConfig) {
        this.codec = config.codec;
        this.state = "configured";
      }
      encode(frame: { timestamp: number }, options?: VideoEncoderEncodeOptions) {
        this.frames.push({ timestamp: frame.timestamp, quantizer: options?.avc?.quantizer });
      }
      async flush() {
        const n = this.frames.length;
        // B-frames: each reference frame comes out ahead of the one before it
        const order = reorders(this.codec) ? this.frames.map((_, i) => (i === 0 ? 0 : i % 2 ? Math.min(i + 1, n - 1) : i - 1)) : this.frames.map((_, i) => i);
        for (const i of order) {
          const { timestamp, quantizer } = this.frames[i];
          this.init.output({ timestamp, byteLength: honoursQuantizer && quantizer ? Math.round(1e6 / quantizer) : 20_000 });
        }
      }
      close() {
        this.state = "closed";
      }
    };
  const frameStub = class {
    timestamp: number;
    constructor(_data: unknown, init: { timestamp: number }) {
      this.timestamp = init.timestamp;
    }
    close() {}
  };
  const design = presetDesign(DEFAULT_PRESET);
  const ask = (format: "mp4" | "webm", width: number, height: number, quality: "high" | "max" = "high") => videoSetup({ design, format, width, height, plan: { fps: 30 }, quality });

  it("tells a size this browser can't encode from a format it can't encode at all", async () => {
    // a browser with H.264 up to 1080p and no VP9 (as Safari may be)
    vi.stubGlobal("VideoFrame", frameStub);
    vi.stubGlobal("VideoEncoder", fakeEncoder((config) => config.codec.startsWith("avc1.") && config.width * config.height <= 1920 * 1080, () => false));
    try {
      expect((await ask("mp4", 1920, 1080))?.config.codec).toBe("avc1.640028");
      expect(await ask("mp4", 3840, 2160)).toBeNull();
      expect(await encodesFormat("mp4", design)).toBe(true); // so: a lower resolution
      expect(await ask("webm", 1280, 720)).toBeNull();
      expect(await encodesFormat("webm", design)).toBe(false); // so: the other format
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("makes H.264 at a quantizer where the encoder honours one, capped at the quality's bitrate", async () => {
    vi.stubGlobal("VideoFrame", frameStub);
    vi.stubGlobal("VideoEncoder", fakeEncoder(() => true, () => false));
    try {
      const high = (await ask("mp4", 1920, 1080))!;
      expect(high.config.bitrateMode).toBe("quantizer");
      expect(high.config.bitrate).toBeUndefined();
      expect(high.quantizer).toBe(AVC_QUANTIZER.high);
      expect(high.cap).toBe(videoBitrate("high", 1920, 1080, 30, { grain: changesEveryFrame(design.effects) }));
      expect((await ask("mp4", 1920, 1080, "max"))!.quantizer).toBe(AVC_QUANTIZER.max);
      // VP9 keeps a bitrate
      const webm = (await ask("webm", 1920, 1080))!;
      expect(webm.config.bitrateMode).toBe("variable");
      expect(webm.quantizer).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("goes to a constant bitrate where the encoder takes a quantizer and ignores it (as Firefox's)", async () => {
    vi.stubGlobal("VideoFrame", frameStub);
    vi.stubGlobal("VideoEncoder", fakeEncoder(() => true, () => false, false));
    try {
      const setup = (await ask("mp4", 1440, 816))!; // a size of its own: each setting's test is kept for the session
      expect(setup.config.bitrateMode).toBe("constant");
      expect(setup.config.bitrate).toBe(setup.cap);
      expect(setup.quantizer).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("passes over H.264 profiles whose frames come back out of order (B-frames, as Firefox's High and Main)", async () => {
    vi.stubGlobal("VideoFrame", frameStub);
    vi.stubGlobal("VideoEncoder", fakeEncoder(() => true, (codec) => !codec.startsWith("avc1.42"), false));
    try {
      // (a size no other test asks for: each setting's test is kept for the session)
      const mp4 = (await ask("mp4", 1600, 900))!;
      expect(mp4.config.codec.startsWith("avc1.42E0")).toBe(true);
      expect(mp4.config.bitrateMode).toBe("constant");
      expect((await ask("webm", 1600, 900))!.config.codec.startsWith("vp09.")).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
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

  it("estimates a clip at a quantizer from its sample, and at a bitrate no higher than the bitrate", () => {
    const plan = clipPlan(2, 1, 30, 0);
    const sample = { perFrame: 50_000 };
    expect(videoBytes(sample, plan, { quantizer: 10, cap: 1e6 })).toBe(50_000 * 180 + 180 * 16 + 2048);
    expect(videoBytes(sample, plan, { quantizer: null, cap: 1e6 })).toBe(Math.round((1e6 * 6 * 1.1) / 8) + 180 * 16 + 2048);
  });
});

describe("file names", () => {
  const raul: Credit = { kind: "After", post: "shader-dial", title: "Shader Dial", creator: { name: "Raul", username: "raul_dronca" }, href: "/posts/shader-dial" };

  it("name the Inspora preset or the shape, the creator credited and the size", () => {
    expect(exportFileName({ design: { look: "folio", origin: { preset: "reading-room", palette: null } }, credits: [], width: 1920, height: 1080, ext: "png" })).toBe("inspora-reading-room-1920x1080.png");
    expect(exportFileName({ design: { look: "silk", origin: { preset: "shader-dial", palette: null } }, credits: [raul], width: 3840, height: 2160, ext: "mp4", fps: 30 })).toBe("inspora-silk-by-raul_dronca-3840x2160-30fps.mp4");
    expect(exportFileName({ design: { look: "aurora", origin: { preset: null, palette: null } }, credits: [], width: 1050, height: 1200, ext: "jpg", side: "left" })).toBe("inspora-aurora-1050x1200-left.jpg");
  });

  it("keep only safe characters from a handle", () => {
    const odd: Credit = { ...raul, creator: { name: "Zoë", username: "Zoë.Studio" } };
    expect(exportFileName({ design: { look: "silk", origin: { preset: null, palette: null } }, credits: [odd], width: 480, height: 270, ext: "gif" })).toBe("inspora-silk-by-zoe-studio-480x270.gif");
  });
});

describe("a muxer's file", () => {
  it("joins pieces written in order, fills a gap, and takes writes back over earlier bytes", () => {
    const sink = new ByteSink();
    sink.write(new Uint8Array([1, 2, 3]), 0);
    sink.write(new Uint8Array([4, 5]), 3);
    sink.write(new Uint8Array([9]), 7); // a gap of two
    expect([...sink.bytes()]).toEqual([1, 2, 3, 4, 5, 0, 0, 9]);
    sink.write(new Uint8Array([7, 7, 7]), 2); // across two pieces
    expect([...sink.bytes()]).toEqual([1, 2, 7, 7, 7, 0, 0, 9]);
    sink.write(new Uint8Array([6, 6, 6]), 7); // back over the end and past it
    expect([...sink.bytes()]).toEqual([1, 2, 7, 7, 7, 0, 0, 6, 6, 6]);
    expect(sink.size).toBe(10);
  });

  it("makes a blob of the whole file", async () => {
    const sink = new ByteSink();
    sink.write(new Uint8Array([0, 0, 0, 0]), 0);
    sink.write(new Uint8Array([5, 6]), 4);
    sink.write(new Uint8Array([1, 2]), 1);
    const blob = sink.blob("video/mp4");
    expect(blob.type).toBe("video/mp4");
    expect([...new Uint8Array(await blob.arrayBuffer())]).toEqual([0, 1, 2, 0, 5, 6]);
  });
});

describe("export choices", () => {
  const design = { frame: "16:9" as const, speed: 0.4 };

  it("supersample small clips on a computer only", () => {
    expect(clipSupersample(1280, 720)).toBe(2);
    expect(clipSupersample(480, 270)).toBe(2);
    expect(clipSupersample(1920, 1080)).toBe(1);
    expect(clipSupersample(1280, 720, { ...DEFAULT_LIMITS, touch: true })).toBe(1);
  });

  it("offer 4K video only on a computer whose GPU draws it", () => {
    expect(videoResolutions()).toEqual([720, 1080, 1440, 2160]);
    expect(videoResolutions({ ...DEFAULT_LIMITS, touch: true })).toEqual([720, 1080, 1440]);
    expect(videoResolutions({ ...DEFAULT_LIMITS, maxSide: 2048 })).toEqual([720, 1080, 1440]);
  });

  it("come to a clip of whole loops at the size, frame rate and length chosen", () => {
    const clip = clipChoicePlan(design, { ...EXPORT_DEFAULT, kind: "video", loops: "2" }, 1)!;
    expect([clip.width, clip.height, clip.fps, clip.loops, clip.plan.frames, clip.plan.seconds]).toEqual([1920, 1080, 30, 2, 1800, 60]);
    expect(clip.counts).toEqual([1, 2]);
    expect(clipChoicePlan(design, { ...EXPORT_DEFAULT, kind: "video", loops: "4" }, 1)!.loops).toBe(2);
    expect(clipChoicePlan({ ...design, speed: 0 }, EXPORT_DEFAULT, 1)).toBeNull();
    const phone = clipChoicePlan(design, { ...EXPORT_DEFAULT, resolution: "2160" }, 1, { ...DEFAULT_LIMITS, touch: true })!;
    expect([phone.width, phone.height]).toEqual([2560, 1440]);
  });

  it("record at 30 fps with the long side at most 2560 where WebCodecs is missing", () => {
    const clip = clipChoicePlan(design, { ...EXPORT_DEFAULT, resolution: "2160", fps: "60" }, 1, DEFAULT_LIMITS, "record")!;
    expect([clip.width, clip.height, clip.fps, clip.method]).toEqual([2560, 1440, 30, "record"]);
    const gif = clipChoicePlan(design, { ...EXPORT_DEFAULT, video: "gif", gifWidth: "640", gifFps: "15" }, 1, DEFAULT_LIMITS, "record")!;
    expect([gif.width, gif.height, gif.fps, gif.method, gif.plan.frames]).toEqual([640, 360, 15, "encode", 450]);
  });

  it("keep the size chosen within the sizes offered", () => {
    expect(imagePlan({ frame: "hero" }, { ...EXPORT_DEFAULT, size: 2 }, 1).size.label).toBe("4K");
    expect(imagePlan({ frame: "hero" }, { ...EXPORT_DEFAULT, size: 2 }, 1, { ...DEFAULT_LIMITS, touch: true }).size.label).toBe("4K"); // 8.3 MP
    expect(imagePlan({ frame: "desktop" }, { ...EXPORT_DEFAULT, size: 2 }, 1, { ...DEFAULT_LIMITS, touch: true }).size.label).toBe("Retina"); // 5K is 16.4 MP
  });

  it("say what the export comes to over the button", () => {
    const image = imagePlan({ frame: "hero" }, EXPORT_DEFAULT, 1);
    expect(summaryLine("image", image, null, "2.1 MB")).toBe("1920×1080 · about 2.1 MB");
    expect(summaryLine("image", image, null)).toBe("1920×1080 · about …");
    expect(summaryLine("image", imagePlan({ frame: "hero" }, { ...EXPORT_DEFAULT, layout: "split" }, 1), null, "900 KB")).toBe("1050×1200 ×2 · about 900 KB each");
    const clip = clipChoicePlan(design, EXPORT_DEFAULT, 1);
    expect(summaryLine("video", image, clip, "23 MB")).toBe("1920×1080 · 30 fps · 30 s · about 23 MB");
    expect(summaryLine("video", image, clip, null)).toBe("1920×1080 · 30 fps · 30 s");
    expect(summaryLine("code", image, clip, "1 KB")).toBeNull();
  });
});
