import { soundAvcC } from "./avc";
import { ExportError, loadPart, yieldToPage } from "./job";
import { ByteSink } from "./sink";
import { AVC_QUANTIZER, KEYFRAME_SECONDS, type Quality, avcCodecs, searchQuantizer, videoBitrate, vp9Codecs } from "./video-config";

// MP4 (H.264) and WebM (VP9) through WebCodecs: every frame is drawn at its exact place in the clip and encoded,
// however long that takes, so the clip is smooth whatever the computer. The muxers load only when a clip is made.
// The tool draws the frames (its FrameSource); the encoding is the same for every tool.
//
// The encoder warms up on two seconds before the clip starts (its output is dropped and the clip opens on a
// keyframe), so the first frames come out like the rest; a loop draws them from its end, so it shows no seam when
// it restarts.

/** When frame `index` starts, in microseconds (WebCodecs' clock): whole microseconds that never drift. */
export const frameTimestamp = (plan: Pick<ClipFrames, "fps">, index: number) => Math.round((index * 1e6) / plan.fps);

/** How long frame `index` lasts, in microseconds: the gap to the next frame's start. */
export const frameDuration = (plan: Pick<ClipFrames, "fps">, index: number) => frameTimestamp(plan, index + 1) - frameTimestamp(plan, index);

/** A clip's frames: how many, at `fps`. */
export type ClipFrames = { fps: number; frames: number };

/**
 * Draws frame `index` of the clip and gives back what it is drawn on. An index below 0 is the encoder's warm-up,
 * counting back from the clip's end.
 */
export type DrawFrame = (index: number, signal?: AbortSignal) => Promise<CanvasImageSource>;

/** A tool's frames: runs `job` with the tool's drawing once its canvas is free, and tidies up after. */
export type FrameSource = <T>(job: (draw: DrawFrame) => Promise<T>) => Promise<T>;

/** A clip to encode: its format, its size and its frames, from the tool's `source`. */
export type VideoClip = {
  format: "mp4" | "webm";
  width: number;
  height: number;
  plan: ClipFrames;
  source: FrameSource;
};

/**
 * What a clip's encoding depends on: `grain` is new noise every frame, which gets more bits. `uneven`: the clip's
 * start doesn't show what the rest costs (a zoom that holds still, then moves through fine marks), so the encoder's
 * own rate control keeps it to the quality's bitrate, where a loop gets a quantizer fitted on its warm-up.
 */
export type VideoSettings = Pick<VideoClip, "format" | "width" | "height"> & { plan: Pick<ClipFrames, "fps">; quality: Quality; grain: boolean; uneven?: boolean };

/** Whether this browser has WebCodecs' video encoder. */
export const hasVideoEncoder = () => typeof VideoEncoder !== "undefined" && typeof VideoFrame !== "undefined";

/**
 * How a clip is encoded. With a `quantizer`, H.264 at that quantizer every frame (constant quality), made coarser
 * after the warm-up if the clip would pass `cap` bits a second (see fitQuantizer); without, at the bitrate in
 * `config`. `cap` is the quality's bitrate either way.
 */
export type VideoSetup = { config: VideoEncoderConfig; quantizer: number | null; cap: number };

/**
 * How this browser encodes the clip, or null where it can't (a codec, a size, a frame rate). H.264 goes at a fixed
 * quantizer where the encoder honours one (Chrome's and Edge's do), so gradients keep their dither (see
 * AVC_QUANTIZER); else at a constant bitrate, which Firefox's encoder spends the most at; VP9 at a variable one (no
 * setting keeps the dither in Chrome's VP9). An H.264 profile whose frames come back out of order (B-frames, as in
 * Firefox's High and Main) gives way to the next: the MP4 muxer takes frames in order only. An `uneven` clip skips the
 * quantizer: one fitted on its still start would let its moving middle run far past the bitrate.
 */
export async function videoSetup(request: VideoSettings): Promise<VideoSetup | null> {
  if (!hasVideoEncoder()) return null;
  const { width, height, format, quality } = request;
  const { fps } = request.plan;
  const vp9 = format === "webm";
  const cap = videoBitrate(quality, width, height, fps, { vp9, grain: request.grain });
  const codecs = vp9 ? vp9Codecs(width, height, fps) : avcCodecs(width, height, fps);
  const modes: VideoEncoderBitrateMode[] = vp9 ? ["variable"] : request.uneven ? ["constant", "variable"] : ["quantizer", "constant", "variable"];
  const reordering = new Set<string>(); // H.264 profiles found to use B-frames
  for (const bitrateMode of modes) {
    for (const codec of codecs) {
      if (reordering.has(avcProfile(codec))) continue;
      const quantizing = bitrateMode === "quantizer";
      const config: VideoEncoderConfig = {
        codec,
        width,
        height,
        framerate: fps,
        bitrateMode,
        latencyMode: "quality",
        ...(quantizing ? {} : { bitrate: cap }),
        ...(vp9 ? {} : { avc: { format: "avc" as const } }),
      };
      try {
        if (!(await VideoEncoder.isConfigSupported(config)).supported) continue;
      } catch {
        continue; // a codec string or setting this browser doesn't know: try the next
      }
      if (!vp9 && (quantizing || !isBaseline(codec))) {
        const test = await encoderTest(config);
        if (quantizing && !test.quantizes) break; // taken, then ignored: on to a bitrate
        if (test.reorders && !isBaseline(codec)) {
          reordering.add(avcProfile(codec));
          continue;
        }
      }
      return { config, quantizer: quantizing ? AVC_QUANTIZER[quality] : null, cap };
    }
  }
  return null;
}

/** H.264 Constrained Baseline, which has no B-frames, so its frames always come out in order. */
const isBaseline = (codec: string) => codec.startsWith("avc1.42");
/** An H.264 codec string's profile and constraints, without the level. */
const avcProfile = (codec: string) => codec.slice(0, 9);

type EncoderTest = { reorders: boolean; quantizes: boolean };

/** Each encoder setting's test, made once a session. */
const encoderTests = new Map<string, Promise<EncoderTest>>();

/**
 * Whether the encoder hands frames back out of order with these settings (as one using B-frames does) and, at a
 * quantizer, whether it honours one (Firefox's takes the setting and ignores it). Eight frames at the clip's size
 * tell: at a quantizer, encoded at 10 and at 40.
 */
function encoderTest(config: VideoEncoderConfig): Promise<EncoderTest> {
  const key = `${config.codec} ${config.width}x${config.height} ${config.framerate} ${config.bitrateMode}`;
  let test = encoderTests.get(key);
  if (!test) {
    test = (async () => {
      const outOfOrder = (stamps: number[]) => stamps.some((t, i) => i > 0 && t < stamps[i - 1]);
      if (config.bitrateMode !== "quantizer") return { reorders: outOfOrder((await testEncode(config, null)).stamps), quantizes: false };
      const fine = await testEncode(config, 10);
      const coarse = await testEncode(config, 40);
      return { reorders: outOfOrder(fine.stamps), quantizes: fine.bytes > coarse.bytes * 1.5 };
    })().catch(() => {
      encoderTests.delete(key); // asked again next time; meanwhile the clip's own encode shows any trouble
      return { reorders: false, quantizes: false };
    });
    encoderTests.set(key, test);
  }
  return test;
}

/** Eight test frames encoded: their timestamps in the order the encoder hands them back, and their bytes. */
async function testEncode(config: VideoEncoderConfig, quantizer: number | null): Promise<{ stamps: number[]; bytes: number }> {
  const { width, height } = config;
  const fps = config.framerate ?? 30;
  // a grey ramp with white bars arriving, from raw pixels: no canvas needed
  const pixels = new Uint8Array(width * height * 4);
  for (let x = 0; x < width; x++) pixels.fill(Math.round((x / width) * 255), x * 4, x * 4 + 4);
  for (let y = 1; y < height; y++) pixels.copyWithin(y * width * 4, 0, width * 4);
  const stamps: number[] = [];
  let bytes = 0;
  let failure: unknown = null;
  const encoder = new VideoEncoder({
    output: (chunk) => {
      stamps.push(chunk.timestamp);
      bytes += chunk.byteLength;
    },
    error: (error) => (failure ??= error),
  });
  try {
    encoder.configure(config);
    const bar = Math.max(1, Math.round(width / 12));
    for (let i = 0; i < 8; i++) {
      const left = Math.round(((i + 1) * width) / 10);
      for (let y = Math.round(height / 3); y < Math.round((2 * height) / 3); y++) pixels.fill(255, (y * width + left) * 4, (y * width + Math.min(width, left + bar)) * 4);
      const frame = new VideoFrame(pixels, { format: "RGBX", codedWidth: width, codedHeight: height, timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
      try {
        encoder.encode(frame, { keyFrame: i === 0, ...(quantizer === null ? {} : { avc: { quantizer } }) });
      } finally {
        frame.close();
      }
    }
    await flushWithin(encoder);
    if (failure) throw failure;
  } finally {
    if (encoder.state !== "closed") encoder.close();
  }
  return { stamps, bytes };
}

/**
 * Whether this browser can make the format at all (720p at 30 fps): where it can't, a smaller size won't help and
 * the other format is the way (Safari may have no VP9 encoder; Firefox on some systems, no H.264 one).
 */
export async function encodesFormat(format: VideoSettings["format"], grain: boolean): Promise<boolean> {
  return (await videoSetup({ format, width: 1280, height: 720, plan: { fps: 30 }, quality: "medium", grain })) !== null;
}

/** The bits a second a run of encoded frames came to. */
const rateOf = (bytes: number, frames: number, fps: number) => (frames ? (bytes * 8 * fps) / frames : 0);

/** The frames each quantizer is tried on: the clip's opening keyframe and the frames after it. */
const FIT_FRAMES = 6;

/**
 * The quantizer that keeps the clip within its quality's bitrate, once the warm-up found the quality's own (`from`)
 * passes it at `rate`. Each quantizer searchQuantizer asks about is tried on the clip's opening frames, with an
 * encoder of its own, and the clip's rate worked out from them: a keyframe every two seconds and the frames between
 * at the tried frames' mean.
 */
async function fitQuantizer(draw: DrawFrame, plan: ClipFrames, setup: VideoSetup, from: number, rate: number, signal?: AbortSignal): Promise<number> {
  const group = Math.max(1, Math.round(plan.fps * KEYFRAME_SECONDS));
  const sizes: number[] = [];
  let failure: unknown = null;
  let tried = 0;
  const encoder = new VideoEncoder({
    output: (chunk) => {
      sizes.push(chunk.byteLength);
    },
    error: (error) => {
      failure ??= error;
    },
  });
  try {
    encoder.configure(setup.config);
    return await searchQuantizer(from, rate, setup.cap, async (quantizer) => {
      sizes.length = 0;
      for (let i = 0; i < FIT_FRAMES; i++) {
        signal?.throwIfAborted();
        const image = await draw(i, signal);
        const at = tried * FIT_FRAMES + i; // the tries follow one another on the encoder's clock
        const frame = new VideoFrame(image, { timestamp: frameTimestamp(plan, at), duration: frameDuration(plan, at) });
        try {
          encoder.encode(frame, { keyFrame: i === 0, avc: { quantizer } });
        } finally {
          frame.close();
        }
        await yieldToPage();
      }
      tried += 1;
      await flushWithin(encoder);
      if (failure) throw failure;
      const [key = 0, ...rest] = sizes;
      const other = rest.length ? rest.reduce((sum, bytes) => sum + bytes, 0) / rest.length : key;
      return ((key + other * (group - 1)) * 8 * plan.fps) / group;
    });
  } finally {
    if (encoder.state !== "closed") encoder.close();
  }
}

/**
 * Frames the encoder warms up on before the clip: one keyframe's group (a loop's last two seconds), so the clip's
 * opening keyframe is made in the state every later one is, and a loop's restart looks like any keyframe inside.
 */
const preRollFrames = (fps: number) => Math.max(6, Math.round(fps * KEYFRAME_SECONDS));
/** The encoder may take this long between frames before it counts as stuck. */
const STALL_MS = 20_000;

type Muxing = { add: (chunk: EncodedVideoChunk, meta?: EncodedVideoChunkMetadata) => void; finish: () => Blob };

/** Starts downloading a clip's muxer before the export needs it, so Download doesn't wait; a failure waits for the export. */
export function warmMuxer(format: "mp4" | "webm") {
  void (format === "mp4" ? import("mp4-muxer") : import("webm-muxer")).catch(() => {});
}

async function muxer(format: "mp4" | "webm", width: number, height: number, fps: number, frames: number): Promise<Muxing> {
  const sink = new ByteSink();
  if (format === "mp4") {
    const { Muxer, StreamTarget } = await loadPart(() => import("mp4-muxer"));
    const mux = new Muxer({
      target: new StreamTarget({ onData: sink.write, chunked: true, chunkSize: 4 * 2 ** 20 }),
      video: { codec: "avc", width, height, frameRate: fps },
      // the index goes at the start, in room kept for it, so the clip plays while it downloads
      fastStart: { expectedVideoChunks: frames },
      firstTimestampBehavior: "offset",
    });
    return {
      add: (chunk, meta) => mux.addVideoChunk(chunk, meta),
      finish: () => {
        mux.finalize();
        return sink.blob("video/mp4");
      },
    };
  }
  const { Muxer, StreamTarget } = await loadPart(() => import("webm-muxer"));
  const mux = new Muxer({
    target: new StreamTarget({ onData: sink.write, chunked: true, chunkSize: 4 * 2 ** 20 }),
    video: { codec: "V_VP9", width, height, frameRate: fps },
    firstTimestampBehavior: "offset",
  });
  return {
    add: (chunk, meta) => mux.addVideoChunk(chunk, meta),
    finish: () => {
      mux.finalize();
      return sink.blob("video/webm");
    },
  };
}

/** Waits while the encoder has more than a couple of frames queued, so memory stays flat; fails if it stops. */
async function keepUp(encoder: VideoEncoder, lastOutput: () => number, signal?: AbortSignal) {
  while (encoder.encodeQueueSize > 2) {
    if (performance.now() - lastOutput() > STALL_MS) throw new ExportError("The video encoder stopped answering. Try again, or choose a lower resolution.");
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        encoder.removeEventListener("dequeue", done);
        resolve();
      };
      const timer = setTimeout(done, 40);
      encoder.addEventListener("dequeue", done);
    });
    signal?.throwIfAborted();
  }
}

/** The encoder's last frames, waited for within the stall time. */
async function flushWithin(encoder: VideoEncoder) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      encoder.flush(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new ExportError("The video encoder stopped answering. Try again, or choose a lower resolution.")), STALL_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Encodes the clip; `onProgress` hears the share done, 0..1. */
export async function encodeVideo(clip: VideoClip, setup: VideoSetup, onProgress: (done: number) => void, signal?: AbortSignal): Promise<Blob> {
  const { plan } = clip;
  const mux = await muxer(clip.format, clip.width, clip.height, plan.fps, plan.frames);
  return clip.source(async (draw) => {
    const preRoll = preRollFrames(plan.fps);
    const total = preRoll + plan.frames;
    const opening = frameTimestamp(plan, preRoll);
    const keyEvery = Math.max(1, Math.round(plan.fps * KEYFRAME_SECONDS));
    let quantizer = setup.quantizer;
    let warmBytes = 0;
    let warmFrames = 0;
    let failure: unknown = null;
    let lastOutput = performance.now();
    let decoderConfig: VideoDecoderConfig | undefined;
    let keeping = false;
    const encoder = new VideoEncoder({
      output: (chunk, meta) => {
        lastOutput = performance.now();
        if (meta?.decoderConfig) decoderConfig = meta.decoderConfig;
        try {
          if (keeping) {
            // later configurations aren't passed on: the muxer would copy one back over the mended record
            mux.add(chunk);
            return;
          }
          if (chunk.timestamp < opening) {
            warmBytes += chunk.byteLength;
            warmFrames += 1;
          }
          if (chunk.type !== "key" || chunk.timestamp < opening) return; // the warm-up's
          keeping = true;
          mux.add(chunk, { ...meta, decoderConfig: decoderConfig && clip.format === "mp4" ? withSoundRecord(decoderConfig, chunk) : decoderConfig });
        } catch (error) {
          failure ??= error;
        }
      },
      error: (error) => {
        failure ??= error;
      },
    });
    try {
      encoder.configure(setup.config);
      for (let i = 0; i < total; i++) {
        signal?.throwIfAborted();
        if (failure) throw failure;
        const index = i - preRoll;
        // the warm-up showed what the quantizer costs here: coarser if the clip would pass the quality's bitrate
        if (index === 0 && quantizer !== null) {
          const rate = rateOf(warmBytes, warmFrames, plan.fps);
          if (rate > setup.cap) {
            quantizer = await fitQuantizer(draw, plan, setup, quantizer, rate, signal);
            lastOutput = performance.now(); // the clip's encoder waited meanwhile
          }
        }
        const frame = new VideoFrame(await draw(index, signal), { timestamp: frameTimestamp(plan, i), duration: frameDuration(plan, i) });
        try {
          encoder.encode(frame, { keyFrame: index < 0 ? i === 0 : index % keyEvery === 0, ...(quantizer === null ? {} : { avc: { quantizer } }) });
        } finally {
          frame.close();
        }
        onProgress((i + 1) / (total + 2));
        await keepUp(encoder, () => lastOutput, signal);
        await yieldToPage();
      }
      await flushWithin(encoder);
      if (failure) throw failure;
      if (!keeping) throw new ExportError("The video encoder gave nothing back. Try again, or choose another format.");
    } catch (error) {
      if (error instanceof ExportError || (error instanceof Error && error.name === "AbortError")) throw error;
      throw new ExportError(`The video couldn’t be encoded here${error instanceof Error && error.message ? ` (${error.message})` : ""}. Try a lower resolution or the other format.`);
    } finally {
      if (encoder.state !== "closed") encoder.close();
    }
    const blob = mux.finish();
    onProgress(1);
    return blob;
  });
}

/** The decoder configuration with a sound H.264 record (Firefox's needs mending: see avc.ts). */
function withSoundRecord(config: VideoDecoderConfig, keyframe: EncodedVideoChunk): VideoDecoderConfig {
  const { description } = config;
  if (!description) return config;
  const record = ArrayBuffer.isView(description) ? new Uint8Array(description.buffer, description.byteOffset, description.byteLength) : new Uint8Array(description);
  const frame = new Uint8Array(keyframe.byteLength);
  keyframe.copyTo(frame);
  const sound = soundAvcC(record, frame);
  return sound === record ? config : { ...config, description: sound };
}

/** What a short sample encode measured: the bytes a frame, over one keyframe's group of frames. */
export type VideoSample = { perFrame: number };

/**
 * Encodes the clip's first two seconds (one keyframe and the frames up to the next, or the whole clip when it's
 * shorter) exactly as the clip will be, after the clip's own warm-up, and measures them. A whole group is measured
 * because encoders spend little on the frames just after a keyframe and more as the group goes on; the full
 * warm-up because some start cautious (Firefox's makes about a third of its settled sizes for its first frames).
 */
export function sampleVideo(clip: VideoClip, setup: VideoSetup, signal?: AbortSignal): Promise<VideoSample> {
  return clip.source(async (draw) => {
    const { plan } = clip;
    const warm = preRollFrames(plan.fps);
    const group = Math.min(plan.frames, Math.max(1, Math.round(plan.fps * KEYFRAME_SECONDS)));
    const opening = frameTimestamp(plan, warm);
    let quantizer = setup.quantizer;
    let warmBytes = 0;
    let warmFrames = 0;
    let bytes = 0;
    let counted = 0;
    let failure: unknown = null;
    let lastOutput = performance.now();
    const encoder = new VideoEncoder({
      output: (chunk) => {
        lastOutput = performance.now();
        if (chunk.timestamp < opening) {
          warmBytes += chunk.byteLength;
          warmFrames += 1;
          return; // the warm-up's
        }
        bytes += chunk.byteLength;
        counted += 1;
      },
      error: (error) => {
        failure ??= error;
      },
    });
    try {
      encoder.configure(setup.config);
      for (let i = 0; i < warm + group; i++) {
        signal?.throwIfAborted();
        if (failure) throw failure;
        const index = i - warm;
        if (index === 0 && quantizer !== null) {
          const rate = rateOf(warmBytes, warmFrames, plan.fps);
          if (rate > setup.cap) {
            quantizer = await fitQuantizer(draw, plan, setup, quantizer, rate, signal);
            lastOutput = performance.now();
          }
        }
        const frame = new VideoFrame(await draw(index, signal), { timestamp: frameTimestamp(plan, i), duration: frameDuration(plan, i) });
        try {
          encoder.encode(frame, { keyFrame: i === 0 || index === 0, ...(quantizer === null ? {} : { avc: { quantizer } }) });
        } finally {
          frame.close();
        }
        await keepUp(encoder, () => lastOutput, signal);
        await yieldToPage();
      }
      await flushWithin(encoder);
      if (failure) throw failure;
    } finally {
      if (encoder.state !== "closed") encoder.close();
    }
    return { perFrame: counted ? bytes / counted : 0 };
  });
}

/**
 * About how big the clip's file is, from a sample: its frames at the bytes a frame measured, and the container's.
 * At a bitrate the encoder holds it over a whole clip, whatever a sample did; at a quantizer the sample is the guide.
 */
export function videoBytes(sample: VideoSample, plan: { frames: number; seconds: number }, setup: Pick<VideoSetup, "quantizer" | "cap">): number {
  const measured = sample.perFrame * plan.frames;
  const ceiling = setup.quantizer === null && setup.cap > 0 ? (setup.cap * plan.seconds * 1.1) / 8 : Infinity;
  return Math.round(Math.min(measured, ceiling) + plan.frames * 16 + 2048);
}
