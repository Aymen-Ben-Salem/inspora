"use client";

import { Copy, Download, Link2 } from "lucide-react";
import type { Design } from "@/features/tools/backgrounds/editor-state";
import { effectById } from "@/features/tools/backgrounds/effects";
import { type Frame, frameRatio } from "@/features/tools/backgrounds/frames";
import { lookById } from "@/features/tools/backgrounds/looks";
import { Group, Switcher } from "../picker";
import styles from "../tools.module.css";

// Export lives in the right sidebar: the rail's last tab shows these choices in the panel, so the picture stays in
// view while you choose, and the main action sits at the panel's foot under a line saying what you'll get.

export type ExportKind = "image" | "video" | "code" | "prompt";
type ImageFormat = "png" | "jpg" | "webp";
type VideoFormat = "mp4" | "webm" | "gif";
type Quality = "low" | "medium" | "high" | "max";
export type ExportChoice = {
  kind: ExportKind;
  format: ImageFormat;
  layout: "one" | "mirror" | "turn" | "split";
  size: number;
  video: VideoFormat;
  shape: "frame" | "9:16" | "4:5" | "1:1" | "16:9";
  resolution: "720" | "1080" | "1440" | "2160";
  fps: "24" | "30" | "60";
  quality: Quality;
  gifWidth: "480" | "640" | "800" | "1080";
  gifFps: "15" | "20" | "25";
  colours: "64" | "128" | "256";
  loops: "1" | "2" | "3" | "4";
  code: "html" | "react" | "css" | "embed";
  where: "Section" | "Page" | "Hero" | "Card" | "Sign-in";
};
export const EXPORT_DEFAULT: ExportChoice = {
  kind: "image",
  format: "png",
  layout: "one",
  size: 0,
  video: "mp4",
  shape: "frame",
  resolution: "1080",
  fps: "30",
  quality: "high",
  gifWidth: "480",
  gifFps: "20",
  colours: "256",
  loops: "1",
  code: "html",
  where: "Hero",
};

const KINDS: { value: ExportKind; label: string }[] = [
  { value: "image", label: "Image" },
  { value: "video", label: "Video" },
  { value: "code", label: "Code" },
  { value: "prompt", label: "Prompt" },
];
const FORMAT_NAME: Record<ImageFormat | VideoFormat, string> = { png: "PNG", jpg: "JPG", webp: "WebP", mp4: "MP4", webm: "WebM", gif: "GIF" };

const SIZES: Partial<Record<Frame, [number, number, string][]>> = {
  hero: [[1920, 1080, "Full HD"], [2560, 1440, "QHD"], [3840, 2160, "4K"]],
  card: [[1012, 638, "Card"], [2024, 1276, "2×"], [3036, 1914, "3×"]],
  phone: [[1320, 2868, "iPhone wallpaper"], [1290, 2796, "iPhone Max"], [1080, 2340, "Android"]],
  xhead: [[1500, 500, "X header"], [3000, 1000, "2×"], [4500, 1500, "3×"]],
  signin: [[1440, 900, "Laptop"], [1920, 1200, "Desktop"], [2880, 1800, "2×"]],
  desktop: [[2560, 1600, "MacBook"], [2880, 1800, "Retina"], [5120, 3200, "5K"]],
  "16:9": [[1920, 1080, "Full HD"], [2560, 1440, "QHD"], [3840, 2160, "4K"]],
  "4:3": [[1600, 1200, "Slide"], [2400, 1800, "Large"], [3200, 2400, "XL"]],
  "1:1": [[1080, 1080, "Post"], [2048, 2048, "Large"], [4096, 4096, "XL"]],
  "4:5": [[1080, 1350, "Portrait post"], [1600, 2000, "Large"], [2160, 2700, "XL"]],
  "9:16": [[1080, 1920, "Story, phone"], [1440, 2560, "Large"], [2160, 3840, "4K"]],
};
const FILL_SIZES: [number, number, string][] = [[1920, 1080, "Standard"], [2880, 1620, "Large"], [3840, 2160, "4K"], [1200, 630, "Link preview"], [1080, 1920, "Story"]];
const PAIR_SIZES: [number, number, string][] = [[1050, 1200, "Standard"], [1400, 1600, "Large"], [2100, 2400, "XL"]];

function imageSizes(design: Design, choice: ExportChoice) {
  const sizes = choice.layout !== "one" ? PAIR_SIZES : SIZES[design.frame] ?? FILL_SIZES;
  return { sizes, size: Math.min(choice.size, sizes.length - 1) };
}

// A clip loops without a seam when it holds whole loops of the design: every look repeats after 12 units of its
// clock, which Speed runs (12 s at speed 1; Folio's 0.4 makes a 30-second loop). Clips stay within a minute.
const LOOP_UNITS = 12;
const LONGEST_CLIP = 60;
const loopSeconds = (design: Design) => LOOP_UNITS / design.speed;
/** How many loops a clip can hold: one always, more while the clip stays within a minute. */
function loopCounts(design: Design) {
  const loop = loopSeconds(design);
  return (["1", "2", "3", "4"] as const).filter((n) => n === "1" || Number(n) * loop <= LONGEST_CLIP);
}
const seconds = (s: number) => (s >= 90 ? `${(s / 60).toFixed(1).replace(/\.0$/, "")} min` : s < 10 ? `${s.toFixed(1).replace(/\.0$/, "")} s` : `${Math.round(s)} s`);

/** The clip's pixel size: its shorter side at the resolution (even, for video encoders), or a GIF's width. */
function videoSize(design: Design, choice: ExportChoice): [number, number] {
  const ratio = (choice.shape === "frame" ? frameRatio(design.frame) : frameRatio(choice.shape)) ?? 16 / 9;
  if (choice.video === "gif") {
    const width = Number(choice.gifWidth);
    return [width, Math.round(width / ratio)];
  }
  const short = Number(choice.resolution);
  const even = (n: number) => Math.round(n / 2) * 2;
  return ratio >= 1 ? [even(short * ratio), short] : [short, even(short / ratio)];
}

// Rough file sizes until exports are built (ticket 07 measures a short sample encode instead). Video: bits per pixel
// per frame by quality, WebM a third smaller than MP4; GIF: bytes per pixel per frame by colours.
const BITS_PER_PIXEL: Record<Quality, number> = { low: 0.04, medium: 0.07, high: 0.1, max: 0.15 };
const GIF_BYTES_PER_PIXEL: Record<ExportChoice["colours"], number> = { "64": 0.2, "128": 0.25, "256": 0.3 };
const IMAGE_BYTES_PER_PIXEL: Record<ImageFormat, number> = { png: 1.6, jpg: 0.25, webp: 0.15 };
const fileSize = (bytes: number) => {
  const mb = bytes / 1e6;
  if (mb >= 1000) return `${(mb / 1000).toFixed(1)} GB`;
  if (mb >= 10) return `${Math.round(mb)} MB`;
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
};

/** Everything the chosen video comes to: its size, frame rate, length and about how big the file is. */
function videoPlan(design: Design, choice: ExportChoice) {
  const [width, height] = videoSize(design, choice);
  const counts = loopCounts(design);
  const loops = Math.min(Number(choice.loops), counts.length);
  const length = loopSeconds(design) * loops;
  const gif = choice.video === "gif";
  const fps = Number(gif ? choice.gifFps : choice.fps);
  const frames = width * height * fps * length;
  const bytes = gif ? frames * GIF_BYTES_PER_PIXEL[choice.colours] : (frames * BITS_PER_PIXEL[choice.quality] * (choice.video === "webm" ? 0.67 : 1)) / 8;
  return { width, height, fps, length, bytes, counts, loops };
}

/** One line over the main button saying what you'll get; nothing for code and prompts, or a video at speed 0. */
function exportSummary(design: Design, choice: ExportChoice): string | null {
  if (choice.kind === "image") {
    const { sizes, size } = imageSizes(design, choice);
    const [w, h] = sizes[size];
    const about = fileSize(w * h * IMAGE_BYTES_PER_PIXEL[choice.format]);
    return choice.layout === "one" ? `${w}×${h} · about ${about}` : `${w}×${h} ×2 · about ${about} each`;
  }
  if (choice.kind === "video" && design.speed > 0) {
    const plan = videoPlan(design, choice);
    return `${plan.width}×${plan.height} · ${plan.fps} fps · ${seconds(plan.length)} · about ${fileSize(plan.bytes)}`;
  }
  return null;
}

function Segmented<T extends string>({ label, value, options, onChange, bare }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (value: T) => void; bare?: boolean }) {
  const buttons = (
    <div className={styles.segmented} role="radiogroup" aria-label={label} data-count={options.length}>
      {options.map(([v, text]) => (
        <button key={v} type="button" role="radio" aria-checked={v === value} onClick={() => onChange(v)}>{text}</button>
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

function promptFor(design: Design, where: string, credits: string) {
  const look = lookById(design.look);
  const effects = design.effects.map((e) => effectById(e.id)?.name.toLowerCase()).filter(Boolean).join(", ") || "none";
  return [
    `Add a moving background to the ${where.toLowerCase()} of this project.`,
    `Look: ${look.name} — ${look.about.toLowerCase()}`,
    `Colours, in order: ${design.colours.join(", ")}.`,
    `Size ${design.size.toFixed(2)}, warp ${design.warp.toFixed(2)}, speed ${design.speed.toFixed(2)}${look.extra ? `, ${look.extra.label.toLowerCase()} ${design.extra.toFixed(2)}` : ""}.`,
    `Effects on top, in order: ${effects}.`,
    "Render it in WebGL2 on a full-bleed canvas behind the content; keep text readable over it.",
    "Loop seamlessly; pause when off-screen or the tab is hidden.",
    "Respect prefers-reduced-motion: show a still frame.",
    "Cap device pixel ratio at 2 and fall back to a CSS gradient without WebGL2.",
    "Keep the content's own colours; do not restyle anything else.",
    credits ? `Credit: ${credits}.` : "Made with Inspora Moving Backgrounds.",
  ].join("\n");
}

/** Image, Video, Code or Prompt: kept at the top of the panel while the choices under it scroll. */
export function ExportKinds({ value, onChange }: { value: ExportKind; onChange: (kind: ExportKind) => void }) {
  return <Switcher id="export-kind" label="Export as" options={KINDS} value={value} onChange={onChange} />;
}

/** The choices for the chosen kind of export. */
export function ExportOptions({ design, credits, choice, onChange }: { design: Design; credits: string; choice: ExportChoice; onChange: (choice: ExportChoice) => void }) {
  const set = (patch: Partial<ExportChoice>) => onChange({ ...choice, ...patch });
  const { sizes, size } = imageSizes(design, choice);
  const look = lookById(design.look);
  const codeSample: Record<ExportChoice["code"], string> = {
    html: `<!doctype html>\n<!-- Moving background: ${look.name} -->\n<canvas id="bg"></canvas>\n<script type="module">\n  // the exact renderer and shaders, no Inspora dependency\n</script>`,
    react: `export function MovingBackground() {\n  // the exact renderer and shaders, no Inspora dependency\n  return <canvas aria-hidden="true" />;\n}`,
    css: `.moving-background {\n  background: linear-gradient(160deg, ${design.colours[0]}, ${design.colours.at(-1)});\n}`,
    embed: `<iframe src="https://inspora.design/tools/backgrounds/embed#…" title="Moving background" loading="lazy"></iframe>`,
  };
  const gif = choice.video === "gif";
  const plan = design.speed > 0 ? videoPlan(design, choice) : null;

  return (
    <>
      {choice.kind === "image" ? (
        <>
          <Group title="File">
            <Segmented label="Format" value={choice.format} options={[["png", "PNG"], ["jpg", "JPG"], ["webp", "WebP"]]} onChange={(format) => set({ format })} />
            <Segmented label="For X" value={choice.layout} options={[["one", "One"], ["mirror", "Mirror"], ["turn", "Turn"], ["split", "Split"]]} onChange={(layout) => set({ layout, size: 0 })} />
          </Group>
          <Group title="Size">
            <div className={styles.sizeList} role="radiogroup" aria-label="Size">
              {sizes.map(([w, h, name], i) => (
                <button key={`${w}x${h}`} type="button" role="radio" aria-checked={i === size} onClick={() => set({ size: i })}>
                  <span>{name}</span>
                  <span>{w} × {h}{choice.layout !== "one" ? " ×2" : ""}</span>
                </button>
              ))}
            </div>
          </Group>
        </>
      ) : null}
      {choice.kind === "video" ? (
        !plan ? (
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
                    {plan.bytes > 10e6 ? " Over 10 MB it's too big for GitHub and heavy for email: a higher Speed (a shorter loop), a smaller width or 15 fps makes it lighter." : " For emails, READMEs and pages where video won't play."}
                  </p>
                </>
              ) : (
                <>
                  <Segmented label="Resolution" value={choice.resolution} options={[["720", "720p"], ["1080", "1080p"], ["1440", "1440p"], ["2160", "4K"]]} onChange={(resolution) => set({ resolution })} />
                  <Segmented label="Frame rate" value={choice.fps} options={[["24", "24"], ["30", "30"], ["60", "60"]]} onChange={(fps) => set({ fps })} />
                  <Segmented label="Quality" value={choice.quality} options={[["low", "Low"], ["medium", "Medium"], ["high", "High"], ["max", "Max"]]} onChange={(quality) => set({ quality })} />
                  <p className={styles.note}>{choice.video === "webm" ? "WebM makes a smaller file for websites. " : ""}High keeps gradients free of bands; lower makes a smaller file.</p>
                </>
              )}
            </Group>
            <Group title="Clip">
              <Segmented label="Shape" value={choice.shape} options={[["frame", "Frame"], ["9:16", "Story"], ["4:5", "Post"], ["1:1", "Square"], ["16:9", "Wide"]]} onChange={(shape) => set({ shape })} />
              {plan.counts.length > 1 ? (
                <Segmented label="Length" value={String(plan.loops) as ExportChoice["loops"]} options={plan.counts.map((n) => [n, seconds(loopSeconds(design) * Number(n))] as const)} onChange={(loops) => set({ loops })} />
              ) : null}
              <p className={styles.note}>
                {plan.counts.length > 1
                  ? "Whole loops, so the clip ends where it starts. Speed sets how long a loop takes."
                  : `One loop takes ${seconds(plan.length)} at this speed, so that's the clip. A higher Speed makes it shorter.`}
              </p>
            </Group>
          </>
        )
      ) : null}
      {choice.kind === "code" ? (
        <>
          <Group title="Format">
            <Segmented bare label="Format" value={choice.code} options={[["html", "HTML"], ["react", "React"], ["css", "CSS"], ["embed", "Embed"]]} onChange={(code) => set({ code })} />
          </Group>
          <Group title="Preview">
            <pre className={styles.code} tabIndex={0} aria-label="Code preview"><code>{codeSample[choice.code]}</code></pre>
          </Group>
          <p className={styles.note}>{choice.code === "css" ? "A still fallback for places that can't run WebGL." : choice.code === "embed" ? "One line. Add ?still for a still frame, ?dpr=1 to save battery." : "Runs on its own: the exact renderer and shaders, nothing loaded from Inspora."}</p>
        </>
      ) : null}
      {choice.kind === "prompt" ? (
        <>
          <Group title="Where it goes">
            <Segmented bare label="Where it goes" value={choice.where} options={[["Section", "Section"], ["Page", "Page"], ["Hero", "Hero"], ["Card", "Card"], ["Sign-in", "Sign-in"]]} onChange={(where) => set({ where })} />
          </Group>
          <Group title="Preview">
            <pre className={styles.code} tabIndex={0} aria-label="Prompt preview"><code>{promptFor(design, choice.where, credits)}</code></pre>
          </Group>
          <p className={styles.note}>For a coding agent. The .md file adds the renderer and exact shaders.</p>
        </>
      ) : null}
      <p className={styles.note}>{credits ? `Credits travel with the file: ${credits}.` : "Made with Inspora Moving Backgrounds."}</p>
    </>
  );
}

const SECOND: Record<ExportKind, string | null> = { image: "Copy image", video: null, code: "Download", prompt: "Download .md" };

/** The chosen export's second action and a link to the design: under the main action, or on phones after the choices. */
export function ExportMore({ choice, onInert, onCopyLink }: { choice: ExportChoice; onInert: (what: string) => void; onCopyLink: () => void }) {
  const second = SECOND[choice.kind];
  return (
    <div className={styles.footRow}>
      {second ? <button type="button" className={styles.textButton} onClick={() => onInert(second)}>{second}</button> : <span />}
      <button type="button" className={styles.textButton} onClick={onCopyLink}><Link2 size={14} aria-hidden="true" />Copy link</button>
    </div>
  );
}

/**
 * The panel's foot: a line saying what you'll get, the chosen export's main action, then its second one and a link
 * to the design. Phones pass `more={false}` and show those after the choices instead, so the short panel keeps room.
 */
export function ExportActions({ design, choice, onInert, onCopyLink, more = true }: { design: Design; choice: ExportChoice; onInert: (what: string) => void; onCopyLink: () => void; more?: boolean }) {
  const main = {
    image: { label: `Download ${FORMAT_NAME[choice.format]}`, icon: Download },
    video: { label: `Download ${FORMAT_NAME[choice.video]}`, icon: Download },
    code: { label: "Copy code", icon: Copy },
    prompt: { label: "Copy prompt", icon: Copy },
  }[choice.kind];
  const Icon = main.icon;
  const summary = exportSummary(design, choice);
  return (
    <div className={styles.panelFoot}>
      {summary ? <p id="export-summary" className={styles.exportSummary}>{summary}</p> : null}
      <button
        type="button"
        className={styles.primary}
        disabled={choice.kind === "video" && design.speed === 0}
        aria-describedby={summary ? "export-summary" : undefined}
        onClick={() => onInert(main.label)}
      >
        <Icon size={15} strokeWidth={1.75} aria-hidden="true" />
        {main.label}
      </button>
      {more ? <ExportMore choice={choice} onInert={onInert} onCopyLink={onCopyLink} /> : null}
    </div>
  );
}
