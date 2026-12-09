// How a clip is encoded: its bitrate for each quality, and the codec strings WebCodecs is asked for. Pure.

/** How good a clip is, against how big its file is. */
export type Quality = "low" | "medium" | "high" | "max";

/**
 * Bitrates at 1080p and 60 fps, in bits a second: Max is 20 Mbit/s. High (the default) leaves enough for the
 * dither that keeps gradients from banding; lower ones make smaller files.
 */
export const BITRATE_1080P60: Record<Quality, number> = { low: 5e6, medium: 9e6, high: 14e6, max: 20e6 };
/** Nothing asks an encoder for more than this. */
export const MAX_BITRATE = 100e6;
/** VP9 holds the same picture in about this share of H.264's bits. */
const VP9_SHARE = 0.7;
/** Grain is new noise every frame: a clip with it gets this many times the bits. */
const GRAIN_SHARE = 1.6;

/**
 * The bitrate for a clip: by pixels against 1080p, and by frame rate less than proportionally (fewer frames each
 * change more), more for grain, less for VP9.
 */
export function videoBitrate(quality: Quality, width: number, height: number, fps: number, options: { vp9?: boolean; grain?: boolean } = {}): number {
  const pixels = (width * height) / (1920 * 1080);
  const rate = BITRATE_1080P60[quality] * pixels * (fps / 60) ** 0.75 * (options.grain ? GRAIN_SHARE : 1) * (options.vp9 ? VP9_SHARE : 1);
  return Math.round(Math.min(MAX_BITRATE, Math.max(250e3, rate)));
}

// H.264 levels: [level_idc, most macroblocks a frame, most macroblocks a second].
const AVC_LEVELS: readonly (readonly [number, number, number])[] = [
  [31, 3600, 108000], [32, 5120, 216000], [40, 8192, 245760], [41, 8192, 245760], [42, 8704, 522240],
  [50, 22080, 589824], [51, 36864, 983040], [52, 36864, 2073600], [60, 139264, 4177920], [61, 139264, 8355840], [62, 139264, 16711680],
];

const hex = (n: number) => n.toString(16).padStart(2, "0").toUpperCase();

/**
 * The H.264 codec strings to ask for, best first: High profile at the lowest level that holds this size and frame
 * rate (and the levels above it), then Main, then Constrained Baseline, for encoders that only have those.
 */
export function avcCodecs(width: number, height: number, fps: number): string[] {
  const frame = Math.ceil(width / 16) * Math.ceil(height / 16);
  // A level also limits each side: at most √(8 × frame size) macroblocks.
  const fitting = AVC_LEVELS.filter(([, fs, mbps]) => frame <= fs && frame * fps <= mbps && Math.max(width, height) / 16 <= Math.sqrt(8 * fs));
  const levels = fitting.length ? fitting.slice(0, 3).map(([level]) => level) : [52];
  const profiles = ["6400", "4D00", "42E0"]; // High, Main, Constrained Baseline
  return profiles.flatMap((profile) => levels.map((level) => `avc1.${profile}${hex(level)}`));
}

// VP9 levels: [level × 10, most luma samples a picture, most luma samples a second].
const VP9_LEVELS: readonly (readonly [number, number, number])[] = [
  [30, 552960, 20736000], [31, 983040, 36864000], [40, 2228224, 83558400], [41, 2228224, 160432128],
  [50, 8912896, 311951360], [51, 8912896, 588251136], [52, 8912896, 1176502272], [60, 35651584, 1176502272], [61, 35651584, 2353004544],
];

/** The VP9 codec strings to ask for (profile 0, 8-bit): the lowest level that holds the clip, then the next ones. */
export function vp9Codecs(width: number, height: number, fps: number): string[] {
  const samples = width * height;
  const fitting = VP9_LEVELS.filter(([, size, rate]) => samples <= size && samples * fps <= rate);
  const levels = fitting.length ? fitting.slice(0, 3).map(([level]) => level) : [61];
  return levels.map((level) => `vp09.00.${level}.08`);
}

/** How often a clip starts a fresh picture (a keyframe), in seconds: seeking and the loop's restart land on one. */
export const KEYFRAME_SECONDS = 2;

/**
 * H.264 quantizers by quality, where the encoder takes one a frame (0 is finest, 51 coarsest). Asked for a bitrate
 * instead, encoders spend far less than asked on a smooth picture and smooth its dither away, so gradients band at
 * any quality; at 10 the dither stays (Chrome's encoders go no finer: below 10 they make the same file).
 */
export const AVC_QUANTIZER: Record<Quality, number> = { low: 30, medium: 22, high: 10, max: 8 };

/**
 * Where H.264's usual rule (about half the bits for every 6 steps) puts the quantizer for a clip that came to `rate`
 * bits a second at `quantizer`, to fit the quality's bitrate, `cap`. Only a first guess: see searchQuantizer.
 */
export function cappedQuantizer(quantizer: number, rate: number, cap: number): number {
  if (!(rate > cap) || !(cap > 0)) return quantizer;
  return Math.min(51, quantizer + Math.ceil(6 * Math.log2(rate / cap)));
}

/** The coarsest quantizer H.264 has. */
const COARSEST = 51;

/**
 * The finest quantizer above `from` at which a clip stays within `cap` bits a second, for a clip that came to `rate`
 * at `from`. `rateAt` measures one. The usual rule's guess is tried first, then the range left is halved down to one
 * step. A grainy design needs the search: its bits don't fall evenly but off a cliff (one came to 200 Mbit/s at 10
 * and 0.4 at 34, its grain gone), so the guess alone lands far too coarse.
 */
export async function searchQuantizer(from: number, rate: number, cap: number, rateAt: (quantizer: number) => Promise<number>): Promise<number> {
  let over = from; // known to pass the cap
  let within = COARSEST; // known to stay within it, or the coarsest there is
  const guess = cappedQuantizer(from, rate, cap);
  if (guess > over && guess < within) {
    if ((await rateAt(guess)) <= cap) within = guess;
    else over = guess;
  }
  while (within - over > 1) {
    const middle = Math.floor((over + within) / 2);
    if ((await rateAt(middle)) <= cap) within = middle;
    else over = middle;
  }
  return within;
}
