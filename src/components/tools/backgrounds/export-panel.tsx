"use client";

import { Copy, Download, Video } from "lucide-react";
import { LOOKS } from "@/features/tools/backgrounds/mockup-data";
import type { Design, Frame } from "@/features/tools/backgrounds/mockup-state";
import { effectById } from "@/features/tools/backgrounds/mockup-state";
import { Group, Switcher } from "../picker";
import styles from "../tools.module.css";

// Export lives in the right sidebar: the rail's last tab shows these choices in the panel, so the picture stays in
// view while you choose, and the main action sits at the panel's foot.

export type ExportKind = "image" | "video" | "code" | "prompt";
export type ExportChoice = {
  kind: ExportKind;
  format: "png" | "jpg";
  layout: "one" | "mirror" | "turn" | "split";
  size: number;
  shape: "frame" | "9:16" | "4:5" | "1:1" | "16:9";
  resolution: "720" | "1080" | "1440" | "2160";
  seconds: string;
  code: "html" | "react" | "css" | "embed";
  where: "Section" | "Page" | "Hero" | "Card" | "Sign-in";
};
export const EXPORT_DEFAULT: ExportChoice = {
  kind: "image",
  format: "png",
  layout: "one",
  size: 0,
  shape: "frame",
  resolution: "1080",
  seconds: "10",
  code: "html",
  where: "Hero",
};

const KINDS: { value: ExportKind; label: string }[] = [
  { value: "image", label: "Image" },
  { value: "video", label: "Video" },
  { value: "code", label: "Code" },
  { value: "prompt", label: "Prompt" },
];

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

function Segmented<T extends string>({ label, value, options, onChange, bare }: { label: string; value: T; options: [T, string][]; onChange: (value: T) => void; bare?: boolean }) {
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
  const look = LOOKS.find((l) => l.id === design.look)!;
  const effects = design.effects.map((e) => effectById(e.id).name.toLowerCase()).join(", ") || "none";
  return [
    `Add a moving background to the ${where.toLowerCase()} of this project.`,
    `Look: ${look.name} — ${look.about.toLowerCase()}`,
    `Colours, in order: ${design.cols.join(", ")}.`,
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
  const sizes = choice.layout !== "one" ? PAIR_SIZES : SIZES[design.frame] ?? FILL_SIZES;
  const size = Math.min(choice.size, sizes.length - 1);
  const look = LOOKS.find((l) => l.id === design.look);
  const codeSample: Record<ExportChoice["code"], string> = {
    html: `<!doctype html>\n<!-- Moving background: ${look?.name} -->\n<canvas id="bg"></canvas>\n<script type="module">\n  // the exact renderer and shaders, no Inspora dependency\n</script>`,
    react: `export function MovingBackground() {\n  // the exact renderer and shaders, no Inspora dependency\n  return <canvas aria-hidden="true" />;\n}`,
    css: `.moving-background {\n  background: linear-gradient(160deg, ${design.cols[0]}, ${design.cols.at(-1)});\n}`,
    embed: `<iframe src="https://inspora.design/tools/backgrounds/embed#…" title="Moving background" loading="lazy"></iframe>`,
  };

  return (
    <>
      {choice.kind === "image" ? (
        <>
          <Group title="File">
            <Segmented label="Format" value={choice.format} options={[["png", "PNG"], ["jpg", "JPG"]]} onChange={(format) => set({ format })} />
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
        design.speed === 0 ? (
          <p className={styles.note}>Speed is 0, so there is nothing to record. <button type="button" className={styles.link} onClick={() => set({ kind: "image" })}>Export an image instead</button></p>
        ) : (
          <Group title="Clip">
            <Segmented label="Shape" value={choice.shape} options={[["frame", "Frame"], ["9:16", "Story"], ["4:5", "Post"], ["1:1", "Square"], ["16:9", "Wide"]]} onChange={(shape) => set({ shape })} />
            <Segmented label="Resolution" value={choice.resolution} options={[["720", "720p"], ["1080", "1080p"], ["1440", "1440p"], ["2160", "4K"]]} onChange={(resolution) => set({ resolution })} />
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Length</span>
              <span className={styles.inline}>
                <input className={styles.numberField} inputMode="numeric" value={choice.seconds} onChange={(e) => set({ seconds: e.target.value.replace(/\D/g, "").slice(0, 2) })} aria-describedby="export-loop" />
                <span>seconds</span>
              </span>
            </label>
            <p className={styles.note} id="export-loop">MP4, 60 fps. Loops without a seam: the clip holds whole cycles.</p>
          </Group>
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
export function ExportMore({ choice, onInert }: { choice: ExportChoice; onInert: (what: string) => void }) {
  const second = SECOND[choice.kind];
  return (
    <div className={styles.footRow}>
      {second ? <button type="button" className={styles.textButton} onClick={() => onInert(second)}>{second}</button> : <span />}
      <button type="button" className={styles.textButton} onClick={() => onInert("Copy link")}>Copy link</button>
    </div>
  );
}

/**
 * The panel's foot: the chosen export's main action, then its second one and a link to the design. Phones pass
 * `more={false}` and show those after the choices instead, so the short panel keeps room for the choices.
 */
export function ExportActions({ design, choice, onInert, more = true }: { design: Design; choice: ExportChoice; onInert: (what: string) => void; more?: boolean }) {
  const main = {
    image: { label: `Download ${choice.format.toUpperCase()}`, icon: Download },
    video: { label: "Record video", icon: Video },
    code: { label: "Copy code", icon: Copy },
    prompt: { label: "Copy prompt", icon: Copy },
  }[choice.kind];
  const Icon = main.icon;
  return (
    <div className={styles.panelFoot}>
      <button type="button" className={styles.primary} disabled={choice.kind === "video" && design.speed === 0} onClick={() => onInert(main.label)}>
        <Icon size={15} strokeWidth={1.75} aria-hidden="true" />
        {main.label}
      </button>
      {more ? <ExportMore choice={choice} onInert={onInert} /> : null}
    </div>
  );
}
