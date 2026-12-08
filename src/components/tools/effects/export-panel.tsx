"use client";

import { Copy, Download, Link2 } from "lucide-react";
import { allSettings, BLENDS, type Design, type Frame, frameRatio, isShown, optionLabel, splitParts, type TextPlacement } from "@/features/tools/effects/design";
import { effectById } from "@/features/tools/effects/table";
import { fontById } from "@/features/tools/effects/text/fonts";
import { chooseRadio, Group, Switcher } from "../picker";
import styles from "../tools.module.css";
import { Slider } from "./controls";

// Export, the rail's last tab: Image, Video, Code or Prompt at the top, the choices under them, and at the panel's
// foot a line saying what you'll get and the main action (rule 3). In the mockup every action says "Mockup".

export type ExportKind = "image" | "video" | "code" | "prompt";
export type ImageFormat = "png" | "jpg" | "webp" | "svg" | "txt";
export type ExportChoice = {
  kind: ExportKind;
  format: ImageFormat;
  show: "effect" | "compare";
  size: "1080" | "2k" | "4k";
  zoom: "in" | "out";
  seconds: number;
  code: "html" | "react";
};
export const EXPORT_DEFAULT: ExportChoice = { kind: "image", format: "png", show: "effect", size: "2k", zoom: "in", seconds: 10, code: "html" };

const KINDS: { value: ExportKind; label: string }[] = [
  { value: "image", label: "Image" },
  { value: "video", label: "Video" },
  { value: "code", label: "Code" },
  { value: "prompt", label: "Prompt" },
];
const FORMAT_NAME: Record<ImageFormat, string> = { png: "PNG", jpg: "JPG", webp: "WebP", svg: "SVG", txt: "TXT" };
/** The long side of each size. */
const LONG_SIDE: Record<ExportChoice["size"], number> = { "1080": 1080, "2k": 2048, "4k": 3840 };
const SIZE_NAME: Record<ExportChoice["size"], string> = { "1080": "1080", "2k": "2K", "4k": "4K" };
/** About how many bytes a pixel takes, for the foot's estimate. */
const BYTES_PER_PIXEL: Record<ImageFormat, number> = { png: 1.4, jpg: 0.32, webp: 0.22, svg: 0.5, txt: 0.002 };

/** Image, Video, Code or Prompt: at the top of the panel, over the choices. */
export function ExportKinds({ value, onChange }: { value: ExportKind; onChange: (kind: ExportKind) => void }) {
  return <Switcher id="export-kind" label="Export as" options={KINDS} value={value} onChange={onChange} />;
}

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

/** The files besides images that the design can make: an effect's own SVG or TXT, while it is the only layer. */
export function extraFiles(design: Design): ("svg" | "txt")[] {
  const shown = design.layers.filter((l) => !l.hidden);
  if (shown.length !== 1 || design.texts.length) return [];
  return [...(effectById(shown[0].effect)?.files ?? [])];
}

/** The pixels of one file at a size: the frame's shape with the size as its long side (a part's, for Split for X). */
export function exportSize(frame: Frame, picture: { w: number; h: number }, stageRatio: number, size: ExportChoice["size"]) {
  const parts = splitParts(frame);
  const ratio = parts ? 0.5 : (frameRatio(frame, picture) ?? stageRatio);
  const long = LONG_SIDE[size];
  return ratio >= 1 ? { w: long, h: Math.round(long / ratio), parts } : { w: Math.round(long * ratio), h: long, parts };
}

/**
 * A clip's size, as Backgrounds makes them: 1080p and 4K name its shorter side (1080 or 2160 pixels) at the frame's
 * shape, in even pixels (encoders need them), the longer side at most 3840. Split for X makes a 16:9 clip.
 */
export function videoSize(frame: Frame, picture: { w: number; h: number }, stageRatio: number, size: "1080" | "4k") {
  const ratio = splitParts(frame) ? 16 / 9 : (frameRatio(frame, picture) ?? stageRatio);
  const short = size === "4k" ? 2160 : 1080;
  const [w, h] = ratio >= 1 ? [short * ratio, short] : [short, short / ratio];
  const k = Math.min(1, 3840 / Math.max(w, h));
  const even = (n: number) => Math.max(2, Math.round((n * k) / 2) * 2);
  return { w: even(w), h: even(h) };
}

const megabytes = (bytes: number) => (bytes >= 1e6 ? `${(bytes / 1e6).toFixed(bytes >= 1e7 ? 0 : 1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`);

/** What the export comes to, for the foot: pixels, files, length and about how big. */
export function exportSummary(choice: ExportChoice, design: Design, picture: { w: number; h: number }, stageRatio: number, code: string): string {
  const format = imageFormat(choice, design);
  const { w, h, parts } = exportSize(design.frame, picture, stageRatio, choice.size);
  if (choice.kind === "image") {
    if (format === "txt") return `TXT · ${Math.round(w / 12)} characters a line`;
    if (format === "svg") return `SVG · ${w} × ${h} · about ${megabytes(w * h * BYTES_PER_PIXEL.svg)}`;
    if (parts) return `${parts} images · ${w} × ${h} each · ${FORMAT_NAME[format]}`;
    // before and after sit side by side in one image
    const width = choice.show === "compare" ? w * 2 : w;
    return `${width} × ${h} · ${FORMAT_NAME[format]} · about ${megabytes(width * h * BYTES_PER_PIXEL[format])}`;
  }
  if (choice.kind === "video") {
    const video = videoSize(design.frame, picture, stageRatio, choice.size === "4k" ? "4k" : "1080");
    const bitsPerSecond = video.w * video.h * 60 * 0.12;
    return `${video.w} × ${video.h} · 60 fps · ${choice.seconds} s · about ${megabytes((bitsPerSecond / 8) * choice.seconds)}`;
  }
  if (choice.kind === "code") {
    const effects = new Set(design.layers.filter((l) => !l.hidden).map((l) => l.effect)).size;
    return `${choice.code === "html" ? "HTML" : "React"} · one file · about ${megabytes(18_000 + effects * 9_000)} · ${effects} ${effects === 1 ? "effect" : "effects"}`;
  }
  return `About ${code.length.toLocaleString("en")} characters · the .md adds every setting`;
}

const PLACED: Record<TextPlacement, string> = {
  over: "over the effect",
  in: "in the picture, so the effect works on it too",
  inside: "with the effect showing only inside its letters",
};

/** The design as words, for the Prompt tab's preview. */
export function promptText(design: Design, credits: string): string {
  const layers = design.layers.filter((l) => !l.hidden);
  const lines = [
    "Apply this image effect to the picture in the hero.",
    "",
    layers.length ? "Layers, bottom first:" : "No effects: the picture as it is.",
    ...layers.map((layer, i) => {
      const effect = effectById(layer.effect);
      // the settings the panel shows for these values, by their names
      const values = (effect ? allSettings(effect) : [])
        .filter((s) => isShown(s.when, layer.values) && s.key in layer.values)
        .slice(0, 6)
        .map((s) => `${s.label.toLowerCase()} ${s.type === "choice" ? optionLabel(s, layer.values[s.key]).toLowerCase() : s.type === "word" ? `“${layer.values[s.key]}”` : layer.values[s.key]}`)
        .join(", ");
      const mask = layer.mask.kind === "none" ? "" : `, ${layer.mask.kind} mask${layer.mask.invert ? " (inverted)" : ""}`;
      return `${i + 1}. ${effect?.name ?? layer.effect} (${effect?.description.toLowerCase().replace(/\.$/, "") ?? ""}): ${values || "its defaults"}. Blend ${BLENDS.find((b) => b.id === layer.blend)?.label.toLowerCase() ?? layer.blend}, ${Math.round(layer.opacity * 100)}% opacity${mask}.`;
    }),
    ...(design.texts.length ? ["", "Text:", ...design.texts.map((t) => `- “${t.text}” in ${fontById(t.font)?.family ?? t.font} ${t.weight}, ${PLACED[t.placement]}.`)] : []),
    "",
    "Keep the page fast: render once per resize, off the main thread where possible.",
    credits ? `Credit: ${credits}.` : "",
  ];
  return lines.filter((line, i, all) => line || all[i - 1]).join("\n");
}

/** A glimpse of the code file, for the Code tab's preview. */
export function codeText(design: Design, kind: ExportChoice["code"]): string {
  const layers = design.layers.filter((l) => !l.hidden).map((l) => ({ effect: l.effect, values: l.values, blend: l.blend, opacity: l.opacity, mask: l.mask.kind }));
  const json = JSON.stringify(layers, null, 2).split("\n").slice(0, 14).join("\n");
  return kind === "html"
    ? `<!-- Inspora Image Effects · Terms of use: https://www.inspora.design/terms#policy-tool-exports -->\n<img src="your-picture.jpg" data-inspora-effect alt="">\n<script type="module">\n  const design = ${json}\n  // … the effects in use, nothing loaded from Inspora\n</script>`
    : `// Inspora Image Effects · Terms of use: https://www.inspora.design/terms#policy-tool-exports\nexport function InsporaEffect({ src, alt }) {\n  const design = ${json}\n  // … the effects in use, nothing loaded from Inspora\n}`;
}

const CODE_NOTE: Record<ExportChoice["code"], string> = {
  html: "One script that applies this look to any image on your site. It holds only the effects in use and loads nothing from Inspora.",
  react: "A component that draws your image with this look. It holds only the effects in use and loads nothing from Inspora.",
};

type OptionsProps = {
  design: Design;
  picture: { w: number; h: number };
  stageRatio: number;
  choice: ExportChoice;
  onChange: (choice: ExportChoice) => void;
  credits: string;
  code: string;
  prompt: string;
};

/** The choices for the chosen kind of export. */
export function ExportOptions({ design, picture, stageRatio, choice, onChange, credits, code, prompt }: OptionsProps) {
  const set = (patch: Partial<ExportChoice>) => onChange({ ...choice, ...patch });
  const files = extraFiles(design);
  const formats: (readonly [ImageFormat, string])[] = [["png", "PNG"], ["jpg", "JPG"], ["webp", "WebP"], ...files.map((f) => [f, FORMAT_NAME[f]] as const)];
  const format = formats.some(([f]) => f === choice.format) ? choice.format : "png";
  const parts = splitParts(design.frame);
  const vector = format === "svg" || format === "txt";

  return (
    <>
      {choice.kind === "image" ? (
        <>
          <Group title="File">
            <Segmented label="Format" value={format} options={formats} onChange={(f) => set({ format: f })} />
            {!vector && !parts ? <Segmented label="Show" value={choice.show} options={[["effect", "Effect"], ["compare", "Before and after"]]} onChange={(show) => set({ show })} /> : null}
            {files.length ? (
              <p className={styles.note}>{files.map((f) => FORMAT_NAME[f]).join(" and ")} {files.length === 1 ? "comes" : "come"} from {effectById(design.layers.find((l) => !l.hidden)!.effect)?.name} while it’s the only layer.</p>
            ) : null}
            {parts ? <p className={styles.note}>{parts} images for one post on X, cut where the seams are: attach them left to right.</p> : null}
          </Group>
          {format !== "txt" ? (
            <Group title="Size">
              <div className={styles.sizeList} role="radiogroup" aria-label="Size" onKeyDown={chooseRadio}>
                {(Object.keys(LONG_SIDE) as ExportChoice["size"][]).map((size) => {
                  const { w, h } = exportSize(design.frame, picture, stageRatio, size);
                  const checked = size === choice.size;
                  return (
                    <button key={size} type="button" role="radio" aria-checked={checked} tabIndex={checked ? 0 : -1} onClick={() => set({ size })}>
                      <span>{SIZE_NAME[size]}</span>
                      <span>{choice.show === "compare" && !parts && !vector ? w * 2 : w} × {h}{parts ? ` ×${parts}` : ""}</span>
                    </button>
                  );
                })}
              </div>
              <p className={styles.note}>{design.frame === "fill" ? "Fill keeps the preview’s shape. " : ""}The long side is 1080, 2048 or 3840 pixels.</p>
            </Group>
          ) : null}
        </>
      ) : null}
      {choice.kind === "video" ? (
        <>
          <Group title="Clip">
            <Segmented label="Zoom" value={choice.zoom} options={[["in", "Zoom in"], ["out", "Zoom out"]]} onChange={(zoom) => set({ zoom })} />
            <Slider label="Length" value={choice.seconds} min={5} max={60} step={1} unit=" s" onLive={(seconds) => set({ seconds })} onCommit={() => undefined} />
            <p className={styles.note}>A slow zoom through your design, as MP4 at 60 frames a second.</p>
          </Group>
          <Group title="Size">
            <Segmented bare label="Size" value={choice.size === "4k" ? "4k" : "1080"} options={[["1080", "1080p"], ["4k", "4K"]]} onChange={(size) => set({ size })} />
          </Group>
        </>
      ) : null}
      {choice.kind === "code" ? (
        <>
          <Group title="Format">
            <Segmented bare label="Format" value={choice.code} options={[["html", "HTML"], ["react", "React"]]} onChange={(c) => set({ code: c })} />
            <p className={styles.note}>{CODE_NOTE[choice.code]}{design.texts.length ? " Text blocks name their font and where to get it." : ""}</p>
          </Group>
          <Group title="Preview">
            <pre className={styles.code} tabIndex={0} aria-label="Code preview"><code>{code}</code></pre>
          </Group>
        </>
      ) : null}
      {choice.kind === "prompt" ? (
        <>
          <Group title="Preview">
            <pre className={styles.code} tabIndex={0} aria-label="Prompt preview"><code>{prompt}</code></pre>
          </Group>
          <p className={styles.note}>For a coding agent: the look in words. The .md file adds every setting.</p>
        </>
      ) : null}
      <p className={styles.note}>{credits ? `Credits travel with the file: ${credits}.` : "Made with Inspora Image Effects."}</p>
    </>
  );
}

/** The second action and Copy link: under the main action, or on phones after the choices. */
export function ExportMore({ choice, phone = false, onMockup }: { choice: ExportChoice; phone?: boolean; onMockup: (what: string) => void }) {
  const second = choice.kind === "image" ? "Copy image" : choice.kind === "code" ? `Download .${choice.code === "html" ? "html" : "jsx"}` : choice.kind === "prompt" ? "Download .md" : null;
  return (
    <div className={styles.footRow}>
      {second ? <button type="button" className={styles.textButton} onClick={() => onMockup(second)}>{second}</button> : <span />}
      {/* on phones the image goes to the share sheet, and Post to X shares it there */}
      {phone && choice.kind === "image" ? <button type="button" className={styles.textButton} onClick={() => onMockup("Post to X")}>Post to X</button> : null}
      <button type="button" className={styles.textButton} onClick={() => onMockup("Copy link")}>
        <Link2 size={14} aria-hidden="true" />
        Copy link
      </button>
    </div>
  );
}

/** The panel's foot: what you'll get, the main action, then (on larger screens) the second action and Copy link. */
export function ExportActions({ choice, summary, format, more, onMockup }: { choice: ExportChoice; summary: string; format: ImageFormat; more: boolean; onMockup: (what: string) => void }) {
  const main = {
    image: { label: `Download ${FORMAT_NAME[format]}`, icon: Download },
    video: { label: "Download MP4", icon: Download },
    code: { label: "Copy code", icon: Copy },
    prompt: { label: "Copy prompt", icon: Copy },
  }[choice.kind];
  const Icon = main.icon;
  return (
    <div className={styles.panelFoot}>
      <p id="export-summary" className={styles.exportSummary}>{summary}</p>
      <button type="button" className={styles.primary} aria-describedby="export-summary" onClick={() => onMockup(main.label)}>
        <Icon size={15} strokeWidth={1.75} aria-hidden="true" />
        {main.label}
      </button>
      {more ? <ExportMore choice={choice} onMockup={onMockup} /> : null}
    </div>
  );
}

/** The format the image tab would make now (SVG and TXT only while the design can make them). */
export function imageFormat(choice: ExportChoice, design: Design): ImageFormat {
  const files = extraFiles(design);
  return choice.format === "svg" || choice.format === "txt" ? (files.includes(choice.format) ? choice.format : "png") : choice.format;
}
