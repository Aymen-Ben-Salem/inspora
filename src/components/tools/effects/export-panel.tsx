"use client";

import { Pause, Play } from "lucide-react";
import type { Design } from "@/features/tools/effects/design";
import { vectorCheck } from "@/features/tools/effects/export/files";
import { EXPORT_DEFAULT, type ExportChoice, type ImageFileFormat, imageFormats, isSplit } from "@/features/tools/effects/export/plan";
import { imageSizes, SIZE_NAME, splitOf } from "@/features/tools/effects/export/sizes";
import { aimZoom, CLIP_SECONDS, type Aim, ZOOM_MOVES } from "@/features/tools/effects/export/zoom";
import { effectById } from "@/features/tools/effects/table";
import { inAppBrowser, isAppleTouch } from "@/features/tools/export/deliver";
import { useBrowserValue } from "../browser-value";
import { ExportFoot, ExportMoreRow, ExportProgressFoot, ExportTapFoot, Segmented, formatName, mainAction } from "../export-frame";
import { chooseRadio, Group, OWN_DISABLED_STATE } from "../picker";
import styles from "../tools.module.css";
import { Slider } from "./controls";
import type { CodeExporter } from "./use-code-export";
import type { EffectsExporter } from "./use-export";

// Export, the rail's last tab: Image, Video, Code or Prompt at the top, the choices under them, and at the panel's
// foot a line saying what you'll get and the main action (rule 3). Image and Video (ticket 15), Code and Prompt
// (ticket 16), and Copy link makes a link (ticket 17).

export { EXPORT_DEFAULT, type ExportChoice };

const CODE_NOTE: Record<ExportChoice["code"], string> = {
  html: "A page with one script that applies this look to any image marked for it. It holds only the effects in use and loads nothing from Inspora.",
  react: "A component that shows your picture with this look, drawn on the device. It holds only the effects in use and loads nothing from Inspora.",
};

type OptionsProps = {
  design: Design;
  picture: { w: number; h: number };
  stageRatio: number;
  choice: ExportChoice;
  onChange: (choice: ExportChoice) => void;
  exporter: EffectsExporter;
  credits: string;
  code: CodeExporter;
  aim: Aim;
  playing: boolean;
  onPlay: () => void;
};

/** The choices for the chosen kind of export. */
export function ExportOptions({ design, picture, stageRatio, choice, onChange, exporter, credits, code, aim, playing, onPlay }: OptionsProps) {
  const set = (patch: Partial<ExportChoice>) => onChange({ ...choice, ...patch });
  const app = useBrowserValue(inAppBrowser, null);
  const formats = imageFormats(design);
  const format: ImageFileFormat = formats.includes(choice.format) ? choice.format : "png";
  const vector = format === "svg" || format === "txt";
  const split = isSplit(design);
  const { limits, image, clip } = exporter;
  const check = vector ? vectorCheck(design) : null;

  return (
    <>
      {app ? <p className={styles.note}>Saving often does nothing in {app}’s own browser. If no file comes, open this page in {isAppleTouch() ? "Safari" : "Chrome"} from the app’s menu.</p> : null}
      {choice.kind === "image" ? (
        <>
          <Group title="File">
            <Segmented label="Format" value={format} options={formats.map((f) => [f, formatName(f)] as const)} onChange={(f) => set({ format: f })} />
            {!vector && !split ? <Segmented label="Show" value={choice.show} options={[["effect", "Effect"], ["compare", "Before and after"]]} onChange={(show) => set({ show })} /> : null}
            {check?.ok ? (
              <p className={styles.note}>
                {format === "svg" ? `${effectById(check.layer.effect)?.name} as shapes: sharp at any size, and it opens in Figma and Illustrator.` : "The ASCII as plain text, one line a row."}
                {check.note ? ` ${check.note}` : ""}
              </p>
            ) : null}
            {!vector && choice.show === "compare" && !split ? <p className={styles.note}>Your picture on the left half, the effect on the right.</p> : null}
            {split && !vector ? <p className={styles.note}>One image for each part, cut so the design runs on across X’s gaps: attach them left to right.</p> : null}
          </Group>
          {format !== "txt" && limits ? (
            <Group title="Size">
              {split && !vector ? (
                <div className={styles.sizeList} role="radiogroup" aria-label="Size" onKeyDown={chooseRadio}>
                  {(["x", "largest"] as const).map((size) => {
                    const strip = splitOf(design.frame, size, limits)!;
                    const checked = size === choice.split;
                    return (
                      <button key={size} type="button" role="radio" aria-checked={checked} tabIndex={checked ? 0 : -1} onClick={() => set({ split: size })}>
                        <span>{size === "x" ? "X’s size" : "Largest"}</span>
                        <span>{strip.part.width} × {strip.part.height} ×{strip.parts}</span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className={styles.sizeList} role="radiogroup" aria-label="Size" onKeyDown={chooseRadio}>
                  {imageSizes(design.frame, picture, stageRatio, limits).map(({ size, width, height, reduced }) => {
                    const checked = size === choice.size;
                    return (
                      <button key={size} type="button" role="radio" aria-checked={checked} tabIndex={checked ? 0 : -1} onClick={() => set({ size })}>
                        <span>{SIZE_NAME[size]}{reduced ? " · the largest here" : ""}</span>
                        <span>{width} × {height}</span>
                      </button>
                    );
                  })}
                </div>
              )}
              <p className={styles.note}>
                {split && !vector
                  ? "X’s size is the sharpest X shows them; Largest keeps more for elsewhere."
                  : `${design.frame === "fill" ? "Fill keeps the preview’s shape. " : ""}The long side is 1080, 2048 or 3840 pixels${image?.kind !== "blocked" && image?.reduced ? ", or the largest this device makes" : ""}.`}
              </p>
            </Group>
          ) : null}
        </>
      ) : null}
      {choice.kind === "video" ? (
        <>
          <Group title="Clip">
            <Segmented label="Move" value={choice.move} options={ZOOM_MOVES} onChange={(move) => set({ move })} />
            <Slider label="Length" value={choice.seconds} min={CLIP_SECONDS.min} max={CLIP_SECONDS.max} step={1} unit=" s" onLive={(seconds) => set({ seconds })} onCommit={() => undefined} />
            <button type="button" className={styles.secondary} aria-pressed={playing} onClick={onPlay}>
              {playing ? <Pause size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}
              {playing ? "Stop" : "Play"}
            </button>
            <p className={styles.note}>
              The box on the stage is where the camera ends: drag it to move it, and its corner to zoom closer or wider ({aimZoom(aim).toFixed(1)}×).
            </p>
          </Group>
          {limits && !limits.handheld ? (
            <Group title="Size">
              <Segmented bare label="Size" value={choice.clip} options={[["1080", "1080p"], ["4k", "4K"]]} onChange={(size) => set({ clip: size })} />
            </Group>
          ) : null}
          {clip?.method === "record" ? (
            <p className={styles.note}>This browser can’t make MP4, so the clip is recorded as WebM while it plays, at 30 frames a second: keep this tab in front until it’s done.</p>
          ) : (
            <p className={styles.note}>MP4 at 60 frames a second{limits?.handheld ? ", at 1080p on a phone or tablet" : ""}.</p>
          )}
        </>
      ) : null}
      {choice.kind === "code" ? (
        <>
          <Group title="Format">
            <Segmented bare label="Format" value={choice.code} options={[["html", "HTML"], ["react", "React"]]} onChange={(c) => set({ code: c })} />
            <p className={styles.note}>{CODE_NOTE[choice.code]}{design.texts.some((t) => t.text.trim()) ? " Your text’s fonts travel inside it, with their licences." : ""}</p>
          </Group>
          <Group title="Preview">
            <pre className={styles.code} tabIndex={0} aria-label="Code preview"><code>{code.preview}</code></pre>
          </Group>
        </>
      ) : null}
      {choice.kind === "prompt" ? (
        <>
          <Group title="Preview">
            <pre className={styles.code} tabIndex={0} aria-label="Prompt preview"><code>{code.preview}</code></pre>
          </Group>
          <p className={styles.note}>For a coding agent: the look in words. The .md file adds every setting and the fonts.</p>
        </>
      ) : null}
      <p className={styles.note}>{credits ? `Credits travel with the file: ${credits}.` : "Made with Inspora Image Effects."}</p>
    </>
  );
}

type MoreProps = { choice: ExportChoice; exporter: EffectsExporter; code: CodeExporter; phone?: boolean; onCopyLink: () => void; copyingLink: boolean };

/** The second action and Copy link: under the main action, or on phones after the choices. */
export function ExportMore({ choice, exporter, code, phone = false, onCopyLink, copyingLink }: MoreProps) {
  const busy = exporter.job.state === "working";
  const raster = exporter.image?.kind === "raster" ? exporter.image : null;
  // Copy image: one raster picture (a Split for X has several)
  const copy = choice.kind === "image" && raster && !raster.parts && (
    <button type="button" className={styles.textButton} {...OWN_DISABLED_STATE} disabled={busy || exporter.blocked !== null} aria-disabled={exporter.copying || undefined} onClick={exporter.copying ? undefined : exporter.copy}>
      {exporter.copying ? "Copying…" : "Copy image"}
    </button>
  );
  const coding = choice.kind === "code" || choice.kind === "prompt";
  const second = coding ? (
    <button type="button" className={styles.textButton} {...OWN_DISABLED_STATE} disabled={!code.ready} onClick={code.more}>{code.second}</button>
  ) : copy || null;
  return (
    <ExportMoreRow second={second} onCopyLink={onCopyLink} copyingLink={copyingLink}>
      {/* on phones the picture goes to the share sheet, where X takes it */}
      {phone && choice.kind === "image" && raster ? (
        <button type="button" className={styles.textButton} {...OWN_DISABLED_STATE} disabled={busy || exporter.blocked !== null} onClick={exporter.postToX}>Post to X</button>
      ) : null}
    </ExportMoreRow>
  );
}

type ActionsProps = MoreProps & { more: boolean };

/**
 * The panel's foot: what you'll get, the main action, then (on larger screens) the second action and Copy link.
 * While an export runs, its progress and Cancel take their place; once saved, "Save again".
 */
export function ExportActions({ choice, exporter, code, phone = false, more, onCopyLink, copyingLink }: ActionsProps) {
  const { job } = exporter;
  const exportable = choice.kind === "image" || choice.kind === "video";
  const format: ImageFileFormat | "mp4" | "webm" = choice.kind === "video" ? (exporter.clip?.format ?? "mp4") : (exporter.image?.format ?? "png");
  const action = mainAction(choice.kind, format);
  // a phone keeps a picture or a clip: on an iPhone the share sheet's Save to Photos
  const main = phone && exportable ? { ...action, label: choice.kind === "video" ? "Save video" : format === "svg" || format === "txt" ? `Save ${formatName(format)}` : "Save image" } : action;
  const moreRow = more ? <ExportMore choice={choice} exporter={exporter} code={code} onCopyLink={onCopyLink} copyingLink={copyingLink} /> : null;

  if (exportable && job.state === "working") {
    return <ExportProgressFoot label={job.label} progress={job.progress} onCancel={exporter.cancel} more={moreRow} />;
  }

  if (exportable && job.state === "done" && job.outcome === "needs-tap") {
    return <ExportTapFoot format={format} onSave={exporter.saveAgain} more={moreRow} />;
  }

  if (!exportable) return <ExportFoot summary={code.blocked ?? code.summary} problem={code.blocked !== null} main={main} disabled={!code.ready} onMain={code.copy} more={moreRow} />;

  const line = exporter.blocked ?? (job.state === "failed" ? job.message : (exporter.failure ?? exporter.summary));
  const saved = job.state === "done" ? (job.outcome === "dismissed" ? "Not saved yet" : job.outcome === "shared" ? "Shared" : job.files.length > 1 ? `Saved ${job.files.length} images` : `Saved ${job.files[0].name}`) : null;
  return (
    <ExportFoot
      summary={line}
      problem={exporter.blocked !== null || job.state === "failed" || exporter.failure !== null}
      saved={saved ? <><span>{saved}</span> · <button type="button" className={styles.link} onClick={exporter.saveAgain}>{job.state === "done" && job.outcome === "dismissed" ? "Save" : "Save again"}</button></> : null}
      main={main}
      disabled={exporter.blocked !== null || (choice.kind === "video" ? !exporter.clip : !exporter.image)}
      onMain={exporter.run}
      more={moreRow}
    />
  );
}
