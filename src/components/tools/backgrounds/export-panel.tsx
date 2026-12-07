"use client";

import { useSyncExternalStore } from "react";
import { Copy, Download, Link2, Share, X } from "lucide-react";
import type { Design } from "@/features/tools/backgrounds/editor-state";
import { type ExportChoice, type ExportKind } from "@/features/tools/backgrounds/export/choice";
import { loopSeconds } from "@/features/tools/backgrounds/export/clip";
import { PLACEMENTS } from "@/features/tools/backgrounds/export/prompt";
import { inAppBrowser, isAppleTouch } from "@/features/tools/backgrounds/export/deliver";
import { frameRatio, isPlacement } from "@/features/tools/backgrounds/frames";
import { durationText, imageSizes, videoResolutions } from "@/features/tools/backgrounds/export/sizes";
import { chooseRadio, OWN_DISABLED_STATE, Group, Switcher } from "../picker";
import styles from "../tools.module.css";
import type { CodeExporter } from "./use-code-export";
import type { Exporter } from "./use-export";

// Export lives in the right sidebar: the rail's last tab shows these choices in the panel, so the picture stays in
// view while you choose, and the main action sits at the panel's foot under a line saying what you'll get.

export { EXPORT_DEFAULT, type ExportChoice, type ExportKind } from "@/features/tools/backgrounds/export/choice";

const KINDS: { value: ExportKind; label: string }[] = [
  { value: "image", label: "Image" },
  { value: "video", label: "Video" },
  { value: "code", label: "Code" },
  { value: "prompt", label: "Prompt" },
];
const FORMAT_NAME: Record<string, string> = { png: "PNG", jpg: "JPG", webp: "WebP", mp4: "MP4", webm: "WebM", gif: "GIF" };
const RESOLUTION_NAME: Record<string, string> = { "720": "720p", "1080": "1080p", "1440": "1440p", "2160": "4K" };
const PAIR_NOTE: Record<ExportChoice["layout"], string | null> = {
  one: null,
  mirror: "Two images for one post on X: the second is the first turned over, so the pair meets in the middle. Attach the left one first.",
  turn: "Two images for one post on X: the second is the first turned half round. Attach the left one first.",
  split: "Two images for one post on X: one wide picture, cut in two. Attach the left one first.",
};
/** A clip's shapes besides the frame's own. */
const CLIP_SHAPES = [["9:16", "Story"], ["4:5", "Post"], ["1:1", "Square"], ["16:9", "Wide"]] as const;
const SHAPE_RATIO: Record<(typeof CLIP_SHAPES)[number][0], number> = { "9:16": 9 / 16, "4:5": 4 / 5, "1:1": 1, "16:9": 16 / 9 };

function Segmented<T extends string>({ label, value, options, onChange, bare }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (value: T) => void; bare?: boolean }) {
  const at = Math.max(0, options.findIndex(([v]) => v === value));
  const buttons = (
    <div className={styles.segmented} role="radiogroup" aria-label={label} data-count={options.length} onKeyDown={chooseRadio}>
      {options.map(([v, text], i) => (
        <button key={v} type="button" role="radio" aria-checked={v === value} tabIndex={i === at ? 0 : -1} onClick={() => onChange(v)}>{text}</button>
      ))}
    </div>
  );
  if (bare) return buttons;
  return (
    <div className={styles.field}>
      <span className={styles.fieldLabel} aria-hidden="true">{label}</span>
      {buttons}
    </div>
  );
}

const CODE_NOTE: Record<ExportChoice["code"], string> = {
  html: "A page of its own, the background behind its content. It runs on its own: the renderer and this design’s shaders are in the file, nothing loads from Inspora.",
  react: "A component that fills the element it’s in. Give that element position: relative and isolation: isolate. The renderer and shaders are in the file.",
  css: "A still of the design in CSS gradients, without its motion or effects: for places that can’t run WebGL, or as a placeholder.",
};

/** Image, Video, Code or Prompt: kept at the top of the panel while the choices under it scroll. */
export function ExportKinds({ value, onChange }: { value: ExportKind; onChange: (kind: ExportKind) => void }) {
  return <Switcher id="export-kind" label="Export as" options={KINDS} value={value} onChange={onChange} />;
}

const unchanging = () => () => {};

/** The choices for the chosen kind of export. */
export function ExportOptions({
  design,
  credits,
  choice,
  onChange,
  exporter,
  code,
  stageRatio,
}: {
  design: Design;
  credits: string;
  choice: ExportChoice;
  onChange: (choice: ExportChoice) => void;
  exporter: Exporter;
  code: CodeExporter;
  stageRatio: number;
}) {
  const set = (patch: Partial<ExportChoice>) => onChange({ ...choice, ...patch });
  const { image, clip, limits } = exporter;
  const gif = choice.video === "gif";
  // a phone or tablet makes the smaller sizes only
  const fewerSizes = limits.touch && image.sizes.length < imageSizes(design.frame, choice.layout, stageRatio).length;
  const resolutions = videoResolutions(limits).map((r) => [String(r) as ExportChoice["resolution"], RESOLUTION_NAME[r]] as const);
  const resolution = resolutions.some(([r]) => r === choice.resolution) ? choice.resolution : resolutions[resolutions.length - 1][0];
  const loop = loopSeconds(design.speed);
  const app = useSyncExternalStore(unchanging, inAppBrowser, () => null);
  // A shape the frame already has is the Frame choice: a 16:9 frame offers no Wide.
  const own = frameRatio(design.frame);
  const shapes = [["frame", "Frame"] as const, ...CLIP_SHAPES.filter(([shape]) => own === null || Math.abs(SHAPE_RATIO[shape] - own) > 0.005)];
  const shape = shapes.some(([v]) => v === choice.shape) ? choice.shape : "frame";
  const sizesAre =
    choice.layout !== "one"
      ? "Each image is 7:8, the shape X shows two side by side in."
      : isPlacement(design.frame)
        ? "The background on its own, without the mockup over it."
        : design.frame === "fill"
          ? "Standard, Large and 4K keep the preview’s shape."
          : null;

  return (
    <>
      {app ? <p className={styles.note}>Saving often does nothing in {app}’s own browser. If no file comes, open this page in {isAppleTouch() ? "Safari" : "Chrome"} from the app’s menu.</p> : null}
      {choice.kind === "image" ? (
        <>
          <Group title="File">
            <Segmented label="Format" value={choice.format} options={[["png", "PNG"], ["jpg", "JPG"], ["webp", "WebP"]]} onChange={(format) => set({ format })} />
            <Segmented label="For X" value={choice.layout} options={[["one", "One"], ["mirror", "Mirror"], ["turn", "Turn"], ["split", "Split"]]} onChange={(layout) => set({ layout, size: 0 })} />
            {PAIR_NOTE[choice.layout] ? <p className={styles.note}>{PAIR_NOTE[choice.layout]}</p> : null}
          </Group>
          <Group title="Size">
            <div className={styles.sizeList} role="radiogroup" aria-label="Size" onKeyDown={chooseRadio}>
              {image.sizes.map((size, i) => (
                <button key={`${size.width}x${size.height}`} type="button" role="radio" aria-checked={i === image.index} tabIndex={i === image.index ? 0 : -1} onClick={() => set({ size: i })}>
                  <span>{size.label}</span>
                  <span>{size.width} × {size.height}{choice.layout !== "one" ? " ×2" : ""}</span>
                </button>
              ))}
            </div>
            {sizesAre || fewerSizes ? <p className={styles.note}>{[sizesAre, fewerSizes ? "Larger sizes are made on a computer." : null].filter(Boolean).join(" ")}</p> : null}
          </Group>
        </>
      ) : null}
      {choice.kind === "video" ? (
        !clip ? (
          <p className={styles.note}>Speed is 0, so there is nothing to record. <button type="button" className={styles.link} onClick={() => set({ kind: "image" })}>Export an image instead</button></p>
        ) : (
          <>
            <Group title="File">
              <Segmented label="Format" value={choice.video} options={[["mp4", "MP4"], ["webm", "WebM"], ["gif", "GIF"]]} onChange={(video) => set({ video })} />
              {gif ? (
                <>
                  <Segmented label="Width" value={choice.gifWidth} options={[["480", "480"], ["640", "640"], ["800", "800"], ["1080", "1080"]]} onChange={(gifWidth) => set({ gifWidth })} />
                  <Segmented label="Frame rate" value={choice.gifFps} options={[["15", "15"], ["20", "20"], ["25", "25"]]} onChange={(gifFps) => set({ gifFps })} />
                  <Segmented label="Colours" value={choice.colours} options={[["64", "64"], ["128", "128"], ["256", "256"]]} onChange={(colours) => set({ colours })} />
                  <p className={styles.note}>
                    A GIF holds 256 colours at most, so gradients are dithered to stay smooth.
                    {exporter.gifTooBig ? " Over 10 MB it's too big for GitHub and heavy for email: a higher Speed (a shorter loop), a smaller width or 15 fps makes it lighter." : " For emails, READMEs and pages where video won't play."}
                  </p>
                </>
              ) : clip.method === "record" ? (
                <p className={styles.note}>
                  This browser can’t encode video frame by frame, so the clip is recorded as it plays: WebM, 30 fps, up to 2560 px wide. Keep this tab open while it records.
                </p>
              ) : (
                <>
                  <Segmented label="Resolution" value={resolution} options={resolutions} onChange={(resolution) => set({ resolution })} />
                  <Segmented label="Frame rate" value={choice.fps} options={[["24", "24"], ["30", "30"], ["60", "60"]]} onChange={(fps) => set({ fps })} />
                  <Segmented label="Quality" value={choice.quality} options={[["low", "Low"], ["medium", "Medium"], ["high", "High"], ["max", "Max"]]} onChange={(quality) => set({ quality })} />
                  <p className={styles.note}>{choice.video === "webm" ? "WebM makes a smaller file for websites; for X, QuickTime or an iPhone’s Photos, pick MP4. " : ""}High keeps gradients free of bands; lower makes a smaller file.</p>
                </>
              )}
            </Group>
            <Group title="Clip">
              <Segmented label="Shape" value={shape} options={shapes} onChange={(shape) => set({ shape })} />
              {clip.counts.length > 1 ? (
                <Segmented
                  label="Length"
                  value={String(clip.loops) as ExportChoice["loops"]}
                  options={clip.counts.map((n) => [String(n) as ExportChoice["loops"], durationText(loop * n)] as const)}
                  onChange={(loops) => set({ loops })}
                />
              ) : null}
              <p className={styles.note}>
                {clip.counts.length > 1
                  ? "Whole loops, so the clip ends where it starts. Speed sets how long a loop takes."
                  : `One loop takes ${durationText(loop)} at this speed, so that's the clip. A higher Speed makes it shorter.`}
              </p>
            </Group>
          </>
        )
      ) : null}
      {choice.kind === "code" ? (
        <>
          <Group title="Format">
            <Segmented bare label="Format" value={choice.code} options={[["html", "HTML"], ["react", "React"], ["css", "CSS"]]} onChange={(code) => set({ code })} />
            <p className={styles.note}>{CODE_NOTE[choice.code]}</p>
          </Group>
          <Group title="Preview">
            <pre className={styles.code} tabIndex={0} aria-label="Code preview"><code>{code.preview}</code></pre>
          </Group>
        </>
      ) : null}
      {choice.kind === "prompt" ? (
        <>
          <Group title="Where it goes">
            <Segmented bare label="Where it goes" value={choice.where} options={PLACEMENTS.map((where) => [where, where] as const)} onChange={(where) => set({ where })} />
          </Group>
          <Group title="Preview">
            <pre className={styles.code} tabIndex={0} aria-label="Prompt preview"><code>{code.preview}</code></pre>
          </Group>
          <p className={styles.note}>For a coding agent: the design in words, with where it goes and that place’s rules. The .md file adds the exact settings, shaders and renderer.</p>
        </>
      ) : null}
      <p className={styles.note}>{credits ? `Credits travel with the file: ${credits}.` : "Made with Inspora Moving Backgrounds."}</p>
    </>
  );
}

/** The chosen export's second action and a link to the design: under the main action, or on phones after the choices. */
export function ExportMore({ choice, exporter, code, onCopyLink, copyingLink = false }: { choice: ExportChoice; exporter: Exporter; code: CodeExporter; onCopyLink: () => void; copyingLink?: boolean }) {
  const busy = exporter.job.state === "working";
  return (
    <div className={styles.footRow}>
      {/* a pair has no single picture to copy; a clip has no second action */}
      {choice.kind === "image" && choice.layout === "one" ? (
        <button
          type="button"
          className={styles.textButton}
          {...OWN_DISABLED_STATE}
          disabled={busy || exporter.blocked !== null}
          aria-disabled={exporter.copying || undefined}
          onClick={exporter.copying ? undefined : exporter.copy}
        >
          {exporter.copying ? "Copying…" : "Copy image"}
        </button>
      ) : choice.kind === "code" || choice.kind === "prompt" ? (
        <button type="button" className={styles.textButton} {...OWN_DISABLED_STATE} disabled={!code.ready || code.blocked !== null} onClick={code.more}>
          {code.second}
        </button>
      ) : (
        <span />
      )}
      {/* a short link takes a moment to make: the button says so meanwhile */}
      <button type="button" className={styles.textButton} aria-disabled={copyingLink || undefined} onClick={copyingLink ? undefined : onCopyLink}>
        <Link2 size={14} aria-hidden="true" />
        {copyingLink ? "Making link…" : "Copy link"}
      </button>
    </div>
  );
}

/**
 * The panel's foot: a line saying what you'll get, the chosen export's main action, then its second one and a link
 * to the design. While an export runs, its progress and Cancel take their place; once saved, "Save again". Phones
 * pass `more={false}` and show the second row after the choices instead, so the short panel keeps room.
 */
export function ExportActions({ choice, exporter, code, onCopyLink, copyingLink = false, more = true }: { choice: ExportChoice; exporter: Exporter; code: CodeExporter; onCopyLink: () => void; copyingLink?: boolean; more?: boolean }) {
  const { job } = exporter;
  const format = choice.kind === "image" ? choice.format : exporter.clipFormat;
  const main = {
    image: { label: `Download ${FORMAT_NAME[format]}`, icon: Download },
    video: { label: `Download ${FORMAT_NAME[format]}`, icon: Download },
    code: { label: "Copy code", icon: Copy },
    prompt: { label: "Copy prompt", icon: Copy },
  }[choice.kind];
  const Icon = main.icon;
  const exportable = choice.kind === "image" || choice.kind === "video";
  const moreRow = more ? <ExportMore choice={choice} exporter={exporter} code={code} onCopyLink={onCopyLink} copyingLink={copyingLink} /> : null;

  if (job.state === "working") {
    const percent = job.progress === null ? null : Math.round(job.progress * 100);
    return (
      <div className={styles.panelFoot}>
        <p className={styles.exportSummary} role="status">{percent === null ? `${job.label}…` : `${job.label} · ${percent}%`}</p>
        {percent !== null ? (
          <div className={styles.exportProgress} role="progressbar" aria-label="Export progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
            <i style={{ width: `${percent}%` }} />
          </div>
        ) : null}
        <button type="button" className={styles.secondary} onClick={exporter.cancel}>
          <X size={15} strokeWidth={1.75} aria-hidden="true" />
          Cancel
        </button>
        {moreRow}
      </div>
    );
  }

  if (job.state === "done" && job.outcome === "needs-tap") {
    return (
      <div className={styles.panelFoot}>
        <p id="export-summary" className={styles.exportSummary}>Ready. Save opens the share sheet, where Save to Photos keeps it.</p>
        <button type="button" className={styles.primary} aria-describedby="export-summary" onClick={exporter.saveAgain}>
          <Share size={15} strokeWidth={1.75} aria-hidden="true" />
          Save {FORMAT_NAME[format]}
        </button>
        {moreRow}
      </div>
    );
  }

  const summary = !exportable
    ? (code.blocked ?? code.summary)
    : exporter.blocked
      ? exporter.blocked
      : job.state === "failed"
        ? job.message
        : exporter.summary;
  const saved = job.state === "done" ? (job.files.length > 1 ? "Saved both images" : job.outcome === "dismissed" ? "Not saved yet" : `Saved ${job.files[0].name}`) : null;
  return (
    <div className={styles.panelFoot}>
      {saved ? (
        <p className={styles.exportSummary} data-saved>
          <span>{saved}</span> · <button type="button" className={styles.link} onClick={exporter.saveAgain}>{job.state === "done" && job.outcome === "dismissed" ? "Save" : "Save again"}</button>
        </p>
      ) : summary ? (
        <p id="export-summary" className={styles.exportSummary} data-problem={(exportable ? exporter.blocked !== null || job.state === "failed" : code.blocked !== null) || undefined}>{summary}</p>
      ) : null}
      <button
        type="button"
        className={styles.primary}
        {...OWN_DISABLED_STATE}
        disabled={(choice.kind === "video" && !exporter.clip) || (exportable ? exporter.blocked !== null : !code.ready || code.blocked !== null)}
        aria-describedby={summary && !saved ? "export-summary" : undefined}
        onClick={() => (exportable ? exporter.run() : code.copy())}
      >
        <Icon size={15} strokeWidth={1.75} aria-hidden="true" />
        {main.label}
      </button>
      {moreRow}
    </div>
  );
}
