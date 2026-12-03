"use client";

import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { X } from "lucide-react";
import { BottomSheet } from "@/components/bottom-sheet";
import { LOOKS } from "@/features/tools/backgrounds/mockup-data";
import type { Design, Frame } from "@/features/tools/backgrounds/mockup-state";
import { effectById } from "@/features/tools/backgrounds/mockup-state";
import { usePhone } from "../picker";
import styles from "../tools.module.css";

type Tab = "image" | "video" | "code" | "prompt";
const TABS: [Tab, string][] = [["image", "Image"], ["video", "Video"], ["code", "Code"], ["prompt", "Prompt"]];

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

function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (value: T) => void }) {
  return (
    <div className={styles.field}>
      <span className={styles.fieldLabel}>{label}</span>
      <div className={styles.segmented} role="radiogroup" aria-label={label}>
        {options.map(([v, text]) => (
          <button key={v} type="button" role="radio" aria-checked={v === value} onClick={() => onChange(v)}>{text}</button>
        ))}
      </div>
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

function ExportContent({ design, credits, onInert }: { design: Design; credits: string; onInert: (what: string) => void }) {
  const [tab, setTab] = useState<Tab>("image");
  const [format, setFormat] = useState<"png" | "jpg">("png");
  const [layout, setLayout] = useState<"one" | "mirror" | "turn" | "split">("one");
  const sizes = layout !== "one" ? PAIR_SIZES : SIZES[design.frame] ?? FILL_SIZES;
  const [size, setSize] = useState(0);
  const [shape, setShape] = useState<"frame" | "9:16" | "4:5" | "1:1" | "16:9">("frame");
  const [resolution, setResolution] = useState<"720" | "1080" | "1440" | "2160">("1080");
  const [seconds, setSeconds] = useState("10");
  const [code, setCode] = useState<"html" | "react" | "css" | "embed">("html");
  const [where, setWhere] = useState<"Section" | "Page" | "Hero" | "Card" | "Sign-in">("Hero");
  const tabsId = useId();

  const codeSample: Record<typeof code, string> = {
    html: `<!doctype html>\n<!-- Moving background: ${LOOKS.find((l) => l.id === design.look)?.name} -->\n<canvas id="bg"></canvas>\n<script type="module">\n  // the exact renderer and shaders, no Inspora dependency\n</script>`,
    react: `export function MovingBackground() {\n  // the exact renderer and shaders, no Inspora dependency\n  return <canvas aria-hidden="true" />;\n}`,
    css: `.moving-background {\n  background: linear-gradient(160deg, ${design.cols[0]}, ${design.cols.at(-1)});\n}`,
    embed: `<iframe src="https://inspora.design/tools/backgrounds/embed#…" title="Moving background" loading="lazy"></iframe>`,
  };

  return (
    <div className={styles.exportBody}>
      <div role="tablist" aria-label="Export as" className={styles.tabs}>
        {TABS.map(([id, label]) => (
          <button key={id} type="button" role="tab" id={`${tabsId}-${id}`} aria-selected={tab === id} aria-controls={`${tabsId}-${id}-panel`} tabIndex={tab === id ? 0 : -1} onClick={() => setTab(id)}
            onKeyDown={(event) => {
              const i = TABS.findIndex(([t]) => t === tab);
              const next = event.key === "ArrowRight" ? TABS[(i + 1) % 4] : event.key === "ArrowLeft" ? TABS[(i + 3) % 4] : null;
              if (!next) return;
              setTab(next[0]);
              document.getElementById(`${tabsId}-${next[0]}`)?.focus();
            }}
          >{label}</button>
        ))}
      </div>
      <div role="tabpanel" id={`${tabsId}-${tab}-panel`} aria-labelledby={`${tabsId}-${tab}`} className={styles.tabPanel}>
        {tab === "image" ? (
          <>
            <Segmented label="Format" value={format} options={[["png", "PNG"], ["jpg", "JPG"]]} onChange={setFormat} />
            <Segmented label="For X" value={layout} options={[["one", "One"], ["mirror", "Mirror"], ["turn", "Turn"], ["split", "Split"]]} onChange={(v) => { setLayout(v); setSize(0); }} />
            <div className={styles.field}>
              <span className={styles.fieldLabel}>Size</span>
              <div className={styles.sizeList} role="radiogroup" aria-label="Size">
                {sizes.map(([w, h, name], i) => (
                  <button key={`${w}x${h}`} type="button" role="radio" aria-checked={i === size} onClick={() => setSize(i)}>
                    <span>{name}</span><span>{w} × {h}{layout !== "one" ? " ×2" : ""}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className={styles.exportActions}>
              <button type="button" className={styles.primary} onClick={() => onInert("Download")}>Download {format.toUpperCase()}</button>
              <button type="button" className={styles.textButton} onClick={() => onInert("Copy image")}>Copy image</button>
            </div>
          </>
        ) : null}
        {tab === "video" ? (
          design.speed === 0 ? (
            <p className={styles.note}>Speed is 0, so there is nothing to record. <button type="button" className={styles.link} onClick={() => setTab("image")}>Export an image instead</button></p>
          ) : (
            <>
              <Segmented label="Shape" value={shape} options={[["frame", "Frame"], ["9:16", "Story"], ["4:5", "Post"], ["1:1", "Square"], ["16:9", "Wide"]]} onChange={setShape} />
              <Segmented label="Resolution" value={resolution} options={[["720", "720p"], ["1080", "1080p"], ["1440", "1440p"], ["2160", "4K"]]} onChange={setResolution} />
              <label className={styles.field}>
                <span className={styles.fieldLabel}>Length</span>
                <span className={styles.inline}>
                  <input className={styles.numberField} inputMode="numeric" value={seconds} onChange={(e) => setSeconds(e.target.value.replace(/\D/g, "").slice(0, 2))} aria-describedby={`${tabsId}-loop`} />
                  <span>seconds</span>
                </span>
              </label>
              <p className={styles.note} id={`${tabsId}-loop`}>MP4, 60 fps. Loops without a seam: the clip holds whole cycles.</p>
              <div className={styles.exportActions}>
                <button type="button" className={styles.primary} onClick={() => onInert("Video export")}>Record video</button>
              </div>
            </>
          )
        ) : null}
        {tab === "code" ? (
          <>
            <Segmented label="As" value={code} options={[["html", "HTML"], ["react", "React"], ["css", "CSS"], ["embed", "Embed"]]} onChange={setCode} />
            <pre className={styles.code} tabIndex={0} aria-label="Code preview"><code>{codeSample[code]}</code></pre>
            <p className={styles.note}>{code === "css" ? "A still fallback for places that can't run WebGL." : code === "embed" ? "One line. Add ?still for a still frame, ?dpr=1 to save battery." : "Runs on its own: the exact renderer and shaders, nothing loaded from Inspora."}</p>
            <div className={styles.exportActions}>
              <button type="button" className={styles.primary} onClick={() => onInert("Copy code")}>Copy code</button>
              <button type="button" className={styles.textButton} onClick={() => onInert("Download")}>Download</button>
            </div>
          </>
        ) : null}
        {tab === "prompt" ? (
          <>
            <Segmented label="Where it goes" value={where} options={[["Section", "Section"], ["Page", "Page"], ["Hero", "Hero"], ["Card", "Card"], ["Sign-in", "Sign-in"]]} onChange={setWhere} />
            <pre className={styles.code} tabIndex={0} aria-label="Prompt preview"><code>{promptFor(design, where, credits)}</code></pre>
            <p className={styles.note}>For a coding agent. The .md file adds the renderer and exact shaders.</p>
            <div className={styles.exportActions}>
              <button type="button" className={styles.primary} onClick={() => onInert("Copy prompt")}>Copy prompt</button>
              <button type="button" className={styles.textButton} onClick={() => onInert("Download .md")}>Download .md</button>
            </div>
          </>
        ) : null}
      </div>
      <div className={styles.exportFoot}>
        <span>{credits ? `Credits travel with the file: ${credits}` : "Made with Inspora Moving Backgrounds"}</span>
        <button type="button" className={styles.textButton} onClick={() => onInert("Copy link")}>Copy link</button>
      </div>
    </div>
  );
}

export function ExportSheet({ open, onClose, design, credits, onInert }: { open: boolean; onClose: () => void; design: Design; credits: string; onInert: (what: string) => void }) {
  const phone = usePhone();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const node = dialog.current;
    if (!node || phone) return;
    if (open && !node.open) node.showModal();
    if (!open && node.open) node.close();
  }, [open, phone]);

  if (phone) {
    return open ? (
      <BottomSheet open onClose={onClose} title="Export" description="Image, video, code or a prompt for your agent.">
        <div className={styles.sheetBody}><ExportContent design={design} credits={credits} onInert={onInert} /></div>
      </BottomSheet>
    ) : null;
  }
  return (
    <dialog
      ref={dialog}
      className={styles.exportDialog}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(event) => event.target === event.currentTarget && onClose()}
    >
      {open ? (
        <ExportFrame titleId={titleId} onClose={onClose}>
          <ExportContent design={design} credits={credits} onInert={onInert} />
        </ExportFrame>
      ) : null}
    </dialog>
  );
}

function ExportFrame({ titleId, onClose, children }: { titleId: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className={styles.exportFrame}>
      <div className={styles.popoverHead}>
        <div>
          <h2 id={titleId}>Export</h2>
          <p>Image, video, code or a prompt for your agent.</p>
        </div>
        <button type="button" className={styles.iconButton} aria-label="Close" onClick={onClose}><X size={16} aria-hidden="true" /></button>
      </div>
      {children}
    </div>
  );
}
