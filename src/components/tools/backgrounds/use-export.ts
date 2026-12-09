"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { encodeDesign } from "@/features/tools/backgrounds/code/link";
import type { Credit } from "@/features/tools/backgrounds/credits";
import type { Design } from "@/features/tools/backgrounds/editor-state";
import { changesEveryFrame } from "@/features/tools/backgrounds/effects";
import { type ClipChoicePlan, type ExportChoice, type ImagePlan, clipChoicePlan, imagePlan, summaryLine } from "@/features/tools/backgrounds/export/choice";
import { clipPlan } from "@/features/tools/backgrounds/export/clip";
import { deliver } from "@/features/tools/export/deliver";
import { ExportError, PART_FAILED, isCancel, isTouchDevice } from "@/features/tools/export/job";
import { deviceLimits } from "@/features/tools/backgrounds/export/engine";
import { sampleImage } from "@/features/tools/backgrounds/export/estimate";
import { type GifSample, gifBytes, makeGif, sampleGif } from "@/features/tools/backgrounds/export/gif";
import { IMAGE_EXT, copyImage, makeImages } from "@/features/tools/backgrounds/export/image";
import { fileCredits } from "@/features/tools/backgrounds/export/metadata";
import { creditComment } from "@/features/tools/export/metadata";
import { exportFileName } from "@/features/tools/backgrounds/export/names";
import { recordVideo, recorderType } from "@/features/tools/backgrounds/export/recorder";
import { DEFAULT_LIMITS, type DeviceLimits, type VideoFormat, fileSizeText } from "@/features/tools/backgrounds/export/sizes";
import { type VideoRequest, encodeVideo, encodesFormat, sampleVideo, videoSetup } from "@/features/tools/backgrounds/export/video";
import { type VideoSample, type VideoSetup, hasVideoEncoder, videoBytes, warmMuxer } from "@/features/tools/export/video";
import { videoBitrate } from "@/features/tools/export/video-config";
import { supportsWebGL2 } from "@/features/tools/backgrounds/renderer";

// The export panel's engine room: what this browser can make, the size estimate over the button (measured by a
// short sample, again whenever the choices change), the export itself with its progress and Cancel, and handing the
// files over. The export draws on its own canvas, so the editor stays usable meanwhile; the stage pauses while a
// clip is made, so the two don't share the GPU.

const NAME: Record<string, string> = { png: "PNG", jpg: "JPG", webp: "WebP", mp4: "MP4", webm: "WebM", gif: "GIF" };
/** Over this a GIF is too big for GitHub and heavy for email. */
export const GIF_WARNING_BYTES = 10e6;
/** The largest file this device is asked to hold while it's made. */
const MOST_BYTES = { touch: 250e6, computer: 1e9 };
/** Cancel takes Download's place at once, so the second click of a double-click on Download would land on it. */
const CANCEL_AFTER_MS = 600;

type Probe = { limits: DeviceLimits; webgl: boolean; encoder: boolean; recorder: boolean };

/** What a sample measured for one set of choices. */
type Measured = { bytes: number } | { video: VideoSample; setup: Pick<VideoSetup, "quantizer" | "cap"> } | { gif: GifSample } | { problem: string } | { failed: true };

export type ExportJob =
  | { state: "idle" }
  | { state: "working"; label: string; progress: number | null; clip: boolean }
  | { state: "done"; key: string; files: File[]; outcome: "shared" | "downloaded" | "needs-tap" | "dismissed" }
  | { state: "failed"; key: string; message: string };

export type Exporter = {
  limits: DeviceLimits;
  /** What this browser can make, once checked (the Export tab's first opening). */
  probe: Probe | null;
  image: ImagePlan;
  clip: ClipChoicePlan | null;
  /** The format a clip comes out in: WebM where MP4 can only be recorded. */
  clipFormat: VideoFormat;
  summary: string | null;
  /** Why the main action can't run (no WebGL2, a size this browser can't encode, too big a file), or null. */
  blocked: string | null;
  gifTooBig: boolean;
  job: ExportJob;
  /** A clip is being made: the stage pauses. */
  busy: boolean;
  /** Copy image is at work (it can take a few seconds). */
  copying: boolean;
  run: () => void;
  cancel: () => void;
  saveAgain: () => void;
  copy: () => void;
};

const pictureKey = (d: Design) => JSON.stringify([d.look, d.colours, d.size, d.warp, d.extra, d.seed, d.centre, d.mirror, d.effects]);

export function useExport({
  design,
  choice,
  credits,
  open,
  phase,
  stageRatio,
  say,
}: {
  design: Design;
  choice: ExportChoice;
  credits: readonly Credit[];
  /** The Export tab is showing: estimates run only then. */
  open: boolean;
  /** Where the stage is in the loop: an image shows that moment, and a clip starts there. */
  phase: () => number;
  /** The stage's shape, for Fill. */
  stageRatio: number;
  say: (text: string) => void;
}): Exporter {
  const [probe, setProbe] = useState<Probe | null>(null);
  const [measured, setMeasured] = useState<Record<string, Measured>>({});
  const [job, setJob] = useState<ExportJob>({ state: "idle" });
  const [copying, setCopying] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const startedAt = useRef(0);

  // What this browser can make: checked the first time the Export tab opens (it makes the export's GPU context).
  useEffect(() => {
    if (!open || probe) return;
    let live = true;
    void Promise.resolve().then(() => {
      if (!live) return;
      const webgl = supportsWebGL2();
      setProbe({ limits: webgl ? deviceLimits() : { ...DEFAULT_LIMITS, touch: isTouchDevice() }, webgl, encoder: hasVideoEncoder(), recorder: recorderType() !== null });
    });
    return () => {
      live = false;
    };
  }, [open, probe]);

  const limits = probe?.limits ?? DEFAULT_LIMITS;
  const record = choice.video !== "gif" && probe !== null && !probe.encoder && probe.recorder;
  const image = useMemo(() => imagePlan(design, choice, stageRatio, limits), [design, choice, stageRatio, limits]);
  const clip = useMemo(() => clipChoicePlan(design, choice, stageRatio, limits, record ? "record" : "encode"), [design, choice, stageRatio, limits, record]);
  const clipFormat = clip?.method === "record" ? "webm" : choice.video;
  // Video chosen: the muxer the clip needs downloads now, so Download doesn't wait for it.
  const muxed = open && clip?.method === "encode" && clip.format !== "gif" ? clip.format : null;
  useEffect(() => {
    if (muxed) warmMuxer(muxed);
  }, [muxed]);
  const look = pictureKey(design);
  const grain = changesEveryFrame(design.effects);

  // The estimate's key: everything the file's size depends on (a clip's length aside: its frames are measured).
  const estimateKey = !open || !probe?.webgl
    ? null
    : choice.kind === "image"
      ? JSON.stringify(["image", look, image.format, image.layout, image.size.width, image.size.height])
      : choice.kind === "video" && clip && clip.method === "encode"
        ? JSON.stringify([clip.format, look, design.speed, clip.width, clip.height, clip.fps, clip.quality, clip.colours])
        : null;
  const working = job.state === "working";

  const latest = useRef({ design, choice, credits, image, clip, limits, phase, say });
  useLayoutEffect(() => {
    latest.current = { design, choice, credits, image, clip, limits, phase, say };
  });

  // Measure the size for the choices shown, a moment after they settle; never while an export runs.
  useEffect(() => {
    if (!estimateKey || estimateKey in measured || working) return;
    const sample = new AbortController();
    const key = estimateKey;
    const timer = setTimeout(async () => {
      const { design, choice, image, clip, limits, phase } = latest.current;
      try {
        let result: Measured;
        if (choice.kind === "image") {
          result = { bytes: await sampleImage({ design, phase: phase(), format: image.format, layout: image.layout, size: image.size, limits }, sample.signal) };
        } else if (clip?.format === "gif") {
          result = { gif: await sampleGif({ design, width: clip.width, height: clip.height, plan: clip.plan, colours: clip.colours, limits, comment: "" }, sample.signal) };
        } else if (clip) {
          const request: VideoRequest = { design, format: clip.format, width: clip.width, height: clip.height, plan: clipPlan(design.speed, clip.loops, clip.fps, phase()), quality: clip.quality, limits };
          const setup = await videoSetup(request);
          if (setup) result = { video: await sampleVideo(request, setup, sample.signal), setup: { quantizer: setup.quantizer, cap: setup.cap } };
          else if (!(await encodesFormat(clip.format, design))) result = { problem: `This browser can’t make ${NAME[clip.format]} video. Choose ${clip.format === "mp4" ? "WebM" : "MP4"} or GIF.` };
          else result = { problem: `This browser can’t make ${NAME[clip.format]} video at ${clip.width}×${clip.height}${clip.fps > 30 ? `, ${clip.fps} fps` : ""}. Choose a lower resolution${clip.fps > 30 ? " or frame rate" : ""}.` };
        } else return;
        setMeasured((all) => ({ ...all, [key]: result }));
      } catch (error) {
        if (isCancel(error)) return;
        // A part that didn't download isn't kept as this choice's problem: the export itself tries again.
        setMeasured((all) => ({ ...all, [key]: error instanceof ExportError && error.message !== PART_FAILED ? { problem: error.message } : { failed: true } }));
      }
    }, 350);
    return () => {
      clearTimeout(timer);
      sample.abort();
    };
  }, [estimateKey, measured, working]);

  // About how big the file is: undefined while it's measured, null when it couldn't be.
  const result = estimateKey ? measured[estimateKey] : undefined;
  let bytes: number | null | undefined;
  if (choice.kind === "video" && clip?.method === "record") bytes = (videoBitrate(clip.quality, clip.width, clip.height, clip.fps, { vp9: true, grain }) * clip.plan.seconds) / 8;
  else if (!result) bytes = undefined;
  else if ("bytes" in result) bytes = result.bytes;
  else if ("video" in result) bytes = clip ? videoBytes(result.video, clip.plan, result.setup) : null;
  else if ("gif" in result) bytes = clip ? gifBytes(result.gif, clip.plan.frames) : null;
  else bytes = null;
  const problem = result && "problem" in result ? result.problem : null;

  const most = limits.touch ? MOST_BYTES.touch : MOST_BYTES.computer;
  let blocked: string | null = null;
  if (probe && !probe.webgl) blocked = "This browser can’t draw the backgrounds, so there’s nothing to export here.";
  else if (choice.kind === "video" && clip && clip.format !== "gif" && probe && !probe.encoder && !probe.recorder) blocked = "This browser can’t make videos. A GIF works here.";
  else if (choice.kind === "image" || choice.kind === "video") {
    if (problem) blocked = problem;
    else if (bytes && bytes > most) blocked = `That comes to about ${fileSizeText(bytes)}, more than this ${limits.touch ? "device" : "browser"} can hold while it’s made. Choose fewer loops, a lower resolution or a lower quality.`;
  }
  const summary = blocked && problem ? null : summaryLine(choice.kind, image, clip, bytes === undefined ? undefined : bytes === null ? null : fileSizeText(bytes));

  // A finished or failed export belongs to the choices it was made with.
  const jobKey = JSON.stringify([choice, look, design.frame, stageRatio]);
  const shownJob: ExportJob = (job.state === "done" || job.state === "failed") && job.key !== jobKey ? { state: "idle" } : job;

  useEffect(() => () => controller.current?.abort(), []);

  // Leaving the page mid-clip loses it: the browser asks first.
  const clipping = job.state === "working" && job.clip;
  useEffect(() => {
    if (!clipping) return;
    const stay = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", stay);
    return () => window.removeEventListener("beforeunload", stay);
  }, [clipping]);

  const run = useCallback(async () => {
    if (controller.current) return;
    const { design, choice, credits, image, clip, limits, phase, say } = latest.current;
    if (choice.kind !== "image" && !(choice.kind === "video" && clip)) return;
    const running = new AbortController();
    controller.current = running;
    startedAt.current = performance.now();
    const key = jobKey;
    const file = fileCredits(credits, design, encodeDesign(design));
    const isClip = choice.kind === "video";
    const format = isClip ? (clip!.method === "record" ? "webm" : clip!.format) : image.format;
    const label = !isClip ? `Making the ${NAME[format]}` : clip!.method === "record" ? "Recording the WebM" : `Making the ${NAME[format]}`;
    setJob({ state: "working", label, progress: isClip ? 0 : null, clip: isClip });
    let shown = 0;
    const onProgress = (done: number) => {
      const now = performance.now();
      if (now - shown < 100 && done < 1) return;
      shown = now;
      setJob((current) => (current.state === "working" ? { ...current, progress: done } : current));
    };
    try {
      let files: File[];
      if (!isClip) {
        files = await makeImages(
          { design, phase: phase(), format: image.format, layout: image.layout, size: image.size, limits },
          file,
          (side) => exportFileName({ design, credits, width: image.size.width, height: image.size.height, ext: IMAGE_EXT[image.format], side }),
          running.signal,
        );
      } else {
        const c = clip!;
        const plan = clipPlan(design.speed, c.loops, c.fps, phase());
        let blob: Blob;
        if (c.format === "gif") blob = await makeGif({ design, width: c.width, height: c.height, plan, colours: c.colours, limits, comment: creditComment(file) }, onProgress, running.signal);
        else {
          const request: VideoRequest = { design, format: c.method === "record" ? "webm" : c.format, width: c.width, height: c.height, plan, quality: c.quality, limits };
          if (c.method === "record") blob = await recordVideo(request, onProgress, running.signal);
          else {
            const setup = await videoSetup(request);
            if (!setup) throw new ExportError(`This browser can’t make ${NAME[c.format]} video at this size. Choose a lower resolution.`);
            blob = await encodeVideo(request, setup, onProgress, running.signal);
          }
        }
        const name = exportFileName({ design, credits, width: c.width, height: c.height, ext: format, fps: c.fps });
        files = [new File([blob], name, { type: blob.type })];
      }
      const outcome = await deliver(files);
      setJob({ state: "done", key, files, outcome });
      if (outcome === "downloaded") say(files.length > 1 ? "Saved both images." : `Saved ${files[0].name}`);
      else if (outcome === "needs-tap") say(`The ${NAME[format]} is ready: tap Save to keep it.`);
    } catch (error) {
      if (isCancel(error)) {
        setJob({ state: "idle" });
        say("Export cancelled.");
      } else {
        const message = error instanceof ExportError ? error.message : "The export couldn’t be made here. Try a smaller size, or another format.";
        if (!(error instanceof ExportError)) console.error(error);
        setJob({ state: "failed", key, message });
        say(message);
      }
    } finally {
      controller.current = null;
    }
  }, [jobKey]);

  const cancel = useCallback(() => {
    if (performance.now() - startedAt.current < CANCEL_AFTER_MS) return;
    controller.current?.abort();
  }, []);

  const saveAgain = useCallback(async () => {
    if (job.state !== "done") return;
    const outcome = await deliver(job.files);
    setJob({ ...job, outcome });
  }, [job]);

  const copyRunning = useRef(false);
  const copy = useCallback(async () => {
    if (copyRunning.current) return;
    const { design, image, limits, phase, say } = latest.current;
    copyRunning.current = true;
    setCopying(true);
    const outcome = await copyImage({ design, phase: phase(), format: "png", layout: "one", size: image.size, limits }).finally(() => {
      copyRunning.current = false;
      setCopying(false);
    });
    say(
      outcome === "copied"
        ? "Image copied."
        : outcome === "timeout"
          ? "Copying took too long, so nothing was copied. Download the image instead."
          : "This browser didn’t let the image be copied. Download it instead.",
    );
  }, []);

  return {
    limits,
    probe,
    image,
    clip,
    clipFormat,
    summary,
    blocked,
    gifTooBig: choice.video === "gif" && typeof bytes === "number" && bytes > GIF_WARNING_BYTES,
    job: shownJob,
    busy: clipping,
    copying,
    run: () => void run(),
    cancel,
    saveAgain: () => void saveAgain(),
    copy: () => void copy(),
  };
}
