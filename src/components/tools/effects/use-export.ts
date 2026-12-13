"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Credit } from "@/features/tools/effects/credits";
import { type Design, splitParts } from "@/features/tools/effects/design";
import { type Engine, startEngine } from "@/features/tools/effects/engine";
import { deviceHints } from "@/features/tools/effects/engine/client";
import { deviceClass } from "@/features/tools/effects/engine/limits";
import type { ExportResult, RenderJob } from "@/features/tools/effects/engine/protocol";
import { EFFECTS_URL, effectsFileCredits, effectsFileName, effectsTextFileName, vectorCheck } from "@/features/tools/effects/export/files";
import { type ClipPlan, clipPlan, clipSummary, type ExportChoice, type ImageFileFormat, type ImagePlan, imagePlan, imageSummary } from "@/features/tools/effects/export/plan";
import { clipRenderScale, type ExportLimits, exportLimits } from "@/features/tools/effects/export/sizes";
import { type Aim, aimZoom, clipFrameView } from "@/features/tools/effects/export/zoom";
import { fitFraming } from "@/features/tools/effects/stage";
import { creditLine } from "@/features/tools/credits/credit";
import { type Delivered, deliver } from "@/features/tools/export/deliver";
import { ExportError, isCancel, wait } from "@/features/tools/export/job";
import { recordCanvas, recorderType } from "@/features/tools/export/record";
import { type DrawFrame, type FrameSource, encodeVideo, hasVideoEncoder, videoSetup, warmMuxer } from "@/features/tools/export/video";
import { videoBitrate } from "@/features/tools/export/video-config";
import type { FileFormat } from "@/features/tools/export/kinds";
import { formatName } from "../export-frame";
import type { EnginePicture } from "./pictures";

// The Export tab's engine room for Image Effects (ticket 15): an engine of its own, in its own worker, started while
// Export shows, so the stage's renders never drop an export and the page's thread never draws or encodes one. While
// the choices rest, the image is made in the background, so the foot says how big it really is and Download hands it
// over at once. The zoom clip draws the design once, larger, then asks the worker for each frame and encodes it
// with WebCodecs (or records it in real time where the browser can't encode). Files go to the share sheet on an
// iPhone (Save to Photos), and download elsewhere.

const TYPE: Record<ImageFileFormat, string> = { png: "image/png", jpg: "image/jpeg", webp: "image/webp", svg: "image/svg+xml", txt: "text/plain" };
/** How long the choices rest before the image is made ahead: a run of clicks makes one. */
const AHEAD_AFTER_MS = 350;
/** Cancel takes Download's place at once, so the second click of a double-click on Download would land on it. */
const CANCEL_AFTER_MS = 600;
/** How long Copy image waits for the clipboard before saying so. */
const COPY_TIMEOUT_MS = 8000;
/** The share of a clip's progress its design's render takes; its frames take the rest. */
const RENDER_SHARE = 0.1;
/** The zoom clip's bitrate: the most, as a camera moving through fine marks changes every pixel every frame. */
const CLIP_QUALITY = "max";

export type ExportJob =
  | { state: "idle" }
  | { state: "working"; label: string; progress: number | null; clip: boolean }
  | { state: "done"; key: string; files: File[]; outcome: Delivered; how: "save" | "share" }
  | { state: "failed"; key: string; message: string };

/** What an image export made, kept for the choices it was made with. */
type Made = { key: string; files: File[]; bytes: number; lines?: number };

export type EffectsExporter = {
  limits: ExportLimits | null;
  image: ImagePlan | null;
  clip: ClipPlan | null;
  summary: string | null;
  /** Why the main action can't run, or null. */
  blocked: string | null;
  /** Why the image made ahead failed: said in the foot, while Download tries again. */
  failure: string | null;
  job: ExportJob;
  copying: boolean;
  run: () => void;
  cancel: () => void;
  saveAgain: () => void;
  copy: () => void;
  /**
   * ⌘C or Ctrl+C: the picture copied as Copy image copies it, Export open or not; closed, it is made at the export's
   * size on an engine started for it alone.
   */
  copyPicture: () => void;
  /** Phones: the files to the share sheet, where X takes them. */
  postToX: () => void;
};

class Superseded extends Error {}

/** An export's result as files' bytes, or why it stopped. */
function outcome(result: ExportResult) {
  if (result.status === "done") return result.made;
  if (result.status === "cancelled") throw new DOMException("Export cancelled.", "AbortError");
  if (result.status === "superseded") throw new Superseded();
  throw new ExportError(result.message);
}

/** About how many bytes a pixel takes in each format: the foot's size where the image isn't made ahead (phones). */
const BYTES_PER_PIXEL: Record<ImageFileFormat, number> = { png: 1.4, jpg: 0.32, webp: 0.22, svg: 0.4, txt: 0.002 };
const guessBytes = (plan: Exclude<ImagePlan, { kind: "blocked" }>) => {
  const each = plan.kind === "raster" ? plan.file : plan.render;
  return each.width * each.height * (plan.kind === "raster" && plan.parts ? plan.parts.lefts.length : 1) * BYTES_PER_PIXEL[plan.format];
};

const safari = () => typeof navigator !== "undefined" && /Safari\//.test(navigator.userAgent) && !/Chrome\/|Chromium\/|Edg\//.test(navigator.userAgent);

type Inputs = {
  design: Design;
  choice: ExportChoice;
  credits: readonly Credit[];
  /** The Export tab shows: the engine runs, and the image is made ahead, only then. */
  open: boolean;
  picture: EnginePicture | null;
  pictureSize: { w: number; h: number };
  stageRatio: number;
  media: string;
  aim: Aim;
  say: (text: string) => void;
};

export function useEffectsExport({ design, choice, credits, open, picture, pictureSize, stageRatio, media, aim, say }: Inputs): EffectsExporter {
  const [job, setJob] = useState<ExportJob>({ state: "idle" });
  const [limits, setLimits] = useState<ExportLimits | null>(null);
  const [unsupported, setUnsupported] = useState<string | null>(null);
  const [made, setMade] = useState<Made | null>(null);
  const [copying, setCopying] = useState(false);
  const [engine, setEngine] = useState<Engine | null>(null);
  const controller = useRef<AbortController | null>(null);
  const startedAt = useRef(0);
  const pictureReady = useRef<Promise<void>>(Promise.resolve());
  const working = job.state === "working";

  // The engine runs while Export shows, and while an export it started is still at work.
  const alive = open || working;
  useEffect(() => {
    if (!alive) return;
    const started = startEngine({ media });
    let live = true;
    started.ready.then(
      (ready) => {
        if (!live) return;
        setLimits(exportLimits({ device: deviceClass(deviceHints()), maxSide: ready.limits.maxSide, safari: safari() }));
        setEngine(started);
      },
      (error: Error) => live && setUnsupported(error.message),
    );
    return () => {
      live = false;
      started.dispose();
      setEngine(null);
      setMade(null);
    };
  }, [alive, media]);

  // The picture, given to the export's engine whenever it changes, and again by an export after it failed to load.
  const pictureKey = picture?.key ?? null;
  const givePicture = useRef<() => Promise<void>>(() => Promise.resolve());
  useEffect(() => {
    if (!engine || !picture) return;
    const give = () => {
      const given = engine.setPicture("url" in picture ? { url: picture.url } : { blob: picture.blob }).then((result) => {
        if (!result.ok) throw new ExportError(result.message);
      });
      pictureReady.current = given;
      given.catch(() => undefined);
      return given;
    };
    givePicture.current = give;
    void give();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the picture by its key: a new object for the same picture changes nothing
  }, [engine, pictureKey]);
  /** Waits for the picture, giving it again if it didn't load. */
  const pictureLoaded = useCallback(() => pictureReady.current.catch(() => givePicture.current()), []);

  // Planned only while the engine runs: with Export closed, an edit plans nothing (the limits stay for the next opening).
  const planning = alive ? limits : null;
  const image = useMemo(() => (planning ? imagePlan(design, choice, pictureSize, stageRatio, planning) : null), [design, choice, pictureSize, stageRatio, planning]);
  const method = typeof window === "undefined" || hasVideoEncoder() ? "encode" : "record";
  const clip = useMemo(() => (planning ? clipPlan(design, choice, pictureSize, stageRatio, planning, method) : null), [design, choice, pictureSize, stageRatio, planning, method]);
  // Video chosen: the muxer downloads now, so Download doesn't wait for it
  const clipping = open && choice.kind === "video" && clip?.method === "encode";
  useEffect(() => {
    if (clipping) warmMuxer("mp4");
  }, [clipping]);

  const line = creditLine(credits);
  /** Everything an image's files depend on. */
  const imageKey = image && image.kind !== "blocked" ? JSON.stringify([image, pictureKey, design.framing, design.layers, design.texts, line]) : null;
  const clipKey = clip ? JSON.stringify([clip, aim, pictureKey, design.framing, design.layers, design.texts, line]) : null;
  const jobKey = choice.kind === "video" ? clipKey : imageKey;

  const latest = useRef({ design, credits, image, clip, aim, limits, pictureSize, say, engine, imageKey, clipKey, picture, choice, stageRatio });
  useLayoutEffect(() => {
    latest.current = { design, credits, image, clip, aim, limits, pictureSize, say, engine, imageKey, clipKey, picture, choice, stageRatio };
  });

  /** A design as the engine draws it at a size: the framing as a frame of that shape shows it. */
  const renderJob = useCallback((width: number, height: number): RenderJob => {
    const { design, pictureSize } = latest.current;
    return { quality: "full", width, height, framing: fitFraming(design.framing, { w: width, h: height }, pictureSize), layers: design.layers, texts: design.texts };
  }, []);

  /** Makes the image's files for the choices as they are now. */
  const makeImage = useCallback(
    async (onProgress?: (value: number) => void): Promise<Made> => {
      const { design, credits, image, engine, imageKey } = latest.current;
      if (!engine || !image || image.kind === "blocked" || !imageKey) throw new ExportError("The export isn’t ready yet. Try again in a moment.");
      await pictureLoaded();
      if (image.kind === "vector") {
        const check = vectorCheck(design);
        if (!check.ok) throw new ExportError(check.reason);
        const { width, height } = image.render;
        const made = outcome(
          await engine.exportFiles({
            kind: "vector",
            quality: "full",
            width,
            height,
            framing: fitFraming(design.framing, { w: width, h: height }, latest.current.pictureSize),
            layer: check.layer,
            format: image.format,
            about: { title: "Made with Inspora Image Effects", description: [creditLine(credits), EFFECTS_URL].filter(Boolean).join(" · ") },
          }, onProgress),
        );
        if (made.kind !== "vector") throw new ExportError("The export came back empty. Try again.");
        const file = new File([made.text], effectsTextFileName(design, credits, image.format), { type: TYPE[image.format] });
        return { key: imageKey, files: [file], bytes: file.size, lines: image.format === "txt" ? made.text.split("\n").length - 1 : undefined };
      }
      const made = outcome(
        await engine.exportFiles(
          { kind: "image", quality: "full", render: renderJob(image.render.width, image.render.height), image: { format: image.format, compare: image.compare, parts: image.parts, credits: effectsFileCredits(credits) } },
          onProgress,
        ),
      );
      if (made.kind !== "image" || !made.files.length) throw new ExportError("The export came back empty. Try again.");
      const count = made.files.length;
      const files = made.files.map((f, i) => {
        const tag = count > 1 ? `${i + 1} of ${count}` : image.compare ? "before after" : undefined;
        return new File([f.bytes as Uint8Array<ArrayBuffer>], effectsFileName({ design, credits, ext: image.format, width: f.width, height: f.height, tag }), { type: TYPE[image.format] });
      });
      return { key: imageKey, files, bytes: files.reduce((n, f) => n + f.size, 0) };
    },
    [renderJob, pictureLoaded],
  );

  // The image made ahead, a moment after the choices rest: the foot's size is the file's.
  // Not on a phone or tablet: a second full-size picture beside the stage's would take memory it may not have.
  const making = useRef<{ key: string; promise: Promise<Made> } | null>(null);
  const [problem, setProblem] = useState<{ key: string; message: string } | null>(null);
  // a run another export replaced (Copy image's, say) is made again
  const [again, setAgain] = useState(0);
  const ahead = limits !== null && !limits.handheld;
  useEffect(() => {
    if (!open || !ahead || choice.kind !== "image" || !imageKey || !engine || working) return;
    if (made?.key === imageKey || problem?.key === imageKey) return;
    let live = true;
    const timer = setTimeout(() => {
      const promise = makeImage();
      making.current = { key: imageKey, promise };
      promise.then(
        (result) => live && setMade(result),
        (error: unknown) => {
          if (!live || isCancel(error)) return;
          if (error instanceof Superseded) return setAgain((n) => n + 1);
          setProblem({ key: imageKey, message: error instanceof ExportError ? error.message : "This image couldn’t be made here. Try a smaller size, or another format." });
        },
      );
    }, AHEAD_AFTER_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [open, ahead, choice.kind, imageKey, engine, working, made, problem, makeImage, again]);

  /** The image's files for the choices as they are: made ahead, being made, or made now. */
  const imageFiles = useCallback(
    async (onProgress?: (value: number) => void): Promise<Made> => {
      const key = latest.current.imageKey;
      if (made && made.key === key) return made;
      if (making.current?.key === key) {
        try {
          return await making.current.promise;
        } catch {
          // replaced, or failed: made again now, so a passing trouble (the connection) doesn't stick
        }
      }
      return makeImage(onProgress);
    },
    [made, makeImage],
  );

  /** Makes the zoom clip: its design drawn once, larger, then each frame asked for and encoded (or recorded). */
  const makeClip = useCallback(async (plan: ClipPlan, onProgress: (value: number) => void, signal: AbortSignal): Promise<File> => {
    const { engine, aim, limits, design, credits } = latest.current;
    if (!engine || !limits) throw new ExportError("The export isn’t ready yet. Try again in a moment.");
    await pictureLoaded();
    const scale = clipRenderScale(plan, aimZoom(aim), limits);
    const width = Math.round(plan.width * scale), height = Math.round(plan.height * scale);
    outcome(await engine.exportFiles({ kind: "clip", quality: "full", render: renderJob(width, height) }, (p) => onProgress(p * RENDER_SHARE)));
    const view = (index: number) => clipFrameView(aim, plan.move, index, plan.frames);
    const frame = async (index: number) => {
      const f = await engine.clipFrame(view(index), plan.width, plan.height);
      if (!f.bitmap) throw new ExportError(f.message);
      return f.bitmap;
    };
    const progress = (p: number) => onProgress(RENDER_SHARE + (1 - RENDER_SHARE) * p);
    let blob: Blob;
    try {
      if (plan.method === "record") {
        const canvas = document.createElement("canvas");
        canvas.width = plan.width;
        canvas.height = plan.height;
        const g = canvas.getContext("2d");
        if (!g) throw new ExportError("This browser ran out of room for the clip. Choose 1080p.");
        const bitrate = videoBitrate(CLIP_QUALITY, plan.width, plan.height, plan.fps, { vp9: true });
        blob = await recordCanvas(canvas, { fps: plan.fps, frames: plan.frames, bitrate }, async (i) => {
          const bitmap = await frame(i);
          g.drawImage(bitmap, 0, 0);
          bitmap.close();
        }, progress, signal);
      } else {
        const setup = await videoSetup({ format: "mp4", width: plan.width, height: plan.height, plan: { fps: plan.fps }, quality: CLIP_QUALITY, grain: false, uneven: true });
        if (!setup) throw new ExportError(`This browser can’t make MP4 video at ${plan.width} × ${plan.height}.${plan.height > 1080 && plan.width > 1080 ? " Choose 1080p." : ""}`);
        // Each frame is asked for while the one before is encoded, then copied onto one canvas of the page's: a
        // bitmap made in the worker can't become a video frame in Chrome ("Failed to create video frame"), a canvas
        // can. The copy stays on the GPU; the bitmap goes at once.
        const ahead = new Map<number, Promise<ImageBitmap>>();
        const surface = typeof OffscreenCanvas === "function" ? new OffscreenCanvas(plan.width, plan.height) : Object.assign(document.createElement("canvas"), { width: plan.width, height: plan.height });
        const g = surface.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
        if (!g) throw new ExportError("This browser ran out of room for the clip. Choose 1080p.");
        const draw: DrawFrame = async (index) => {
          const asked = ahead.get(index) ?? frame(index);
          ahead.delete(index);
          if (index + 1 < plan.frames && !ahead.has(index + 1)) {
            const next = frame(index + 1);
            next.catch(() => undefined);
            ahead.set(index + 1, next);
          }
          const bitmap = await asked;
          try {
            g.drawImage(bitmap, 0, 0, plan.width, plan.height);
          } finally {
            bitmap.close();
          }
          return surface;
        };
        const source: FrameSource = async (job) => {
          try {
            return await job(draw);
          } finally {
            for (const pending of ahead.values()) void pending.then((b) => b.close(), () => undefined);
            ahead.clear();
            surface.width = surface.height = 1;
          }
        };
        blob = await encodeVideo({ format: "mp4", width: plan.width, height: plan.height, plan: { fps: plan.fps, frames: plan.frames }, source }, setup, progress, signal);
      }
    } finally {
      engine.closeClip();
    }
    const name = effectsFileName({ design, credits, ext: plan.format, width: plan.width, height: plan.height, fps: plan.fps, tag: `zoom ${plan.move === "inout" ? "in out" : plan.move}` });
    return new File([blob], name, { type: blob.type || `video/${plan.format}` });
  }, [renderJob, pictureLoaded]);

  // A finished or failed export belongs to the choices it was made with.
  const shownJob: ExportJob = (job.state === "done" || job.state === "failed") && job.key !== jobKey ? { state: "idle" } : job;

  useEffect(() => () => controller.current?.abort(), []);

  // Leaving the page mid-clip loses it: the browser asks first.
  const clipRunning = job.state === "working" && job.clip;
  useEffect(() => {
    if (!clipRunning) return;
    const stay = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", stay);
    return () => window.removeEventListener("beforeunload", stay);
  }, [clipRunning]);

  const handOver = useCallback(async (files: File[], key: string, format: FileFormat, how: "save" | "share") => {
    const { say } = latest.current;
    const result = await deliver(files, { share: how === "share" });
    setJob({ state: "done", key, files, outcome: result, how });
    if (result === "downloaded") say(files.length > 1 ? `Saved ${files.length} images.` : `Saved ${files[0].name}`);
    else if (result === "needs-tap") say(`The ${formatName(format)} is ready: tap Save to keep it.`);
  }, []);

  const start = useCallback(async (how: "save" | "share") => {
    if (controller.current || !jobKey) return;
    const { image, clip, say } = latest.current;
    const isClip = choice.kind === "video";
    if (isClip ? !clip : !image || image.kind === "blocked") return;
    const running = new AbortController();
    setProblem(null);
    controller.current = running;
    startedAt.current = performance.now();
    const key = jobKey;
    const format = isClip ? clip!.format : image!.format;
    setJob({ state: "working", label: isClip && clip!.method === "record" ? "Recording the WebM" : `Making the ${formatName(format)}`, progress: isClip ? 0 : null, clip: isClip });
    let shown = 0;
    const onProgress = (done: number) => {
      const now = performance.now();
      if (now - shown < 100 && done < 1) return;
      shown = now;
      setJob((current) => (current.state === "working" ? { ...current, progress: done } : current));
    };
    try {
      let files: File[];
      if (isClip) files = [await makeClip(clip!, onProgress, running.signal)];
      else {
        const result = await imageFiles(onProgress);
        // kept, so the background doesn't make them again
        setMade(result);
        files = result.files;
      }
      running.signal.throwIfAborted();
      await handOver(files, key, format, how);
    } catch (error) {
      if (isCancel(error) || running.signal.aborted) {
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
  }, [choice.kind, jobKey, makeClip, imageFiles, handOver]);

  const cancel = useCallback(() => {
    if (performance.now() - startedAt.current < CANCEL_AFTER_MS) return;
    controller.current?.abort();
    latest.current.engine?.cancel();
  }, []);

  const saveAgain = useCallback(async () => {
    if (job.state !== "done") return;
    const result = await deliver(job.files, { share: job.how === "share" });
    setJob({ ...job, outcome: result });
  }, [job]);

  /**
   * The design as a PNG at the export's size, the effect alone, with Export closed: made on an engine started for it
   * and closed after, so a ⌘C keeps nothing running.
   */
  const pngOnce = useCallback(async (): Promise<Blob> => {
    const { design, pictureSize, picture, choice, stageRatio } = latest.current;
    if (!picture) throw new ExportError("The picture isn’t ready yet.");
    const once = startEngine({ media });
    try {
      const ready = await once.ready;
      const limits = exportLimits({ device: deviceClass(deviceHints()), maxSide: ready.limits.maxSide, safari: safari() });
      const plan = imagePlan(design, { ...choice, kind: "image", format: "png", show: "effect" }, pictureSize, stageRatio, limits);
      if (plan.kind !== "raster" || plan.parts) throw new ExportError("This image can’t be copied.");
      const given = await once.setPicture("url" in picture ? { url: picture.url } : { blob: picture.blob });
      if (!given.ok) throw new ExportError(given.message);
      const made = outcome(await once.exportFiles({ kind: "image", quality: "full", render: renderJob(plan.render.width, plan.render.height), image: { format: "png", compare: false, parts: null, credits: null } }));
      if (made.kind !== "image" || !made.files.length) throw new ExportError("The export came back empty.");
      return new Blob([made.files[0].bytes as Uint8Array<ArrayBuffer>], { type: "image/png" });
    } finally {
      once.dispose();
    }
  }, [media, renderJob]);

  const copyRunning = useRef(false);
  /** Copy image: the image as Export's choices make it, or, given `maker`, the PNG it makes. */
  const copy = useCallback(async (maker?: () => Promise<Blob>) => {
    if (copyRunning.current) return;
    const { say, image } = latest.current;
    const raster = image?.kind === "raster" && !image.parts ? image : null;
    if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write || (!maker && !raster)) {
      say("This browser didn’t let the image be copied. Download it instead.");
      return;
    }
    copyRunning.current = true;
    setCopying(true);
    // the clipboard is asked at once, with the picture still to come (Safari allows a copy only straight from the click)
    const png = maker ? maker() : (async () => {
      const image = raster;
      if (!image) throw new ExportError("The export isn’t ready yet.");
      if (image.format === "png") return (await imageFiles()).files[0];
      const { engine } = latest.current;
      if (!engine) throw new ExportError("The export isn’t ready yet.");
      const made = outcome(await engine.exportFiles({ kind: "image", quality: "full", render: renderJob(image.render.width, image.render.height), image: { format: "png", compare: image.compare, parts: null, credits: null } }));
      if (made.kind !== "image") throw new ExportError("The export came back empty.");
      return new Blob([made.files[0].bytes as Uint8Array<ArrayBuffer>], { type: "image/png" });
    })();
    png.catch(() => undefined);
    let said: "copied" | "timeout" | "refused";
    try {
      const written = navigator.clipboard.write([new ClipboardItem({ "image/png": png })]).then(() => "copied" as const);
      said = await Promise.race([written, wait(COPY_TIMEOUT_MS).then(() => "timeout" as const)]);
    } catch {
      said = "refused";
    } finally {
      copyRunning.current = false;
      setCopying(false);
    }
    say(said === "copied" ? "Image copied." : said === "timeout" ? "Copying took too long, so nothing was copied. Download the image instead." : "This browser didn’t let the image be copied. Download it instead.");
  }, [imageFiles, renderJob]);

  const copyPicture = useCallback(() => {
    const { image, design, say } = latest.current;
    // Export open: as its Copy image, with its choices
    if (image?.kind === "raster" && !image.parts) return void copy();
    if (splitParts(design.frame)) return say("A split can’t be copied as one image. Use Export.");
    void copy(pngOnce);
  }, [copy, pngOnce]);

  // The foot's line, and what stops the main action.
  let blocked: string | null = null;
  let failure: string | null = null;
  let summary: string | null = null;
  if (unsupported) blocked = unsupported;
  else if (choice.kind === "image" && image) {
    if (image.kind === "blocked") blocked = image.reason;
    // a picture the background couldn't make: said, and Download tries again
    else if (problem?.key === imageKey) failure = problem.message;
    else summary = imageSummary(image, made?.key === imageKey ? made.bytes : ahead ? undefined : guessBytes(image), made?.key === imageKey ? made.lines : undefined);
  } else if (choice.kind === "video" && clip) {
    if (clip.method === "record" && !recorderType()) blocked = "This browser can’t make videos. Chrome, Edge, Firefox and Safari can.";
    else summary = clipSummary(clip, (videoBitrate(CLIP_QUALITY, clip.width, clip.height, clip.fps, { vp9: clip.method === "record" }) * clip.seconds) / 8);
  } else if (!limits) summary = "Getting ready…";

  return {
    limits,
    image,
    clip,
    summary,
    blocked,
    failure,
    job: shownJob,
    copying,
    run: () => void start("save"),
    cancel,
    saveAgain: () => void saveAgain(),
    copy: () => void copy(),
    copyPicture,
    postToX: () => void start("share"),
  };
}
