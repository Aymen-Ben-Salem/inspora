"use client";

import type { ReactNode } from "react";
import { Copy, Download, Link2, type LucideIcon } from "lucide-react";
import type { ExportKind, FileFormat } from "@/features/tools/export/kinds";
import { chooseRadio, OWN_DISABLED_STATE, Switcher } from "./picker";
import styles from "./tools.module.css";

// Export, the rail's last tab, as every tool has it: Image, Video, Code or Prompt at the top, the choices under
// them, and at the panel's foot a line saying what you'll get, the main action, then a second one and Copy link.

const KINDS: { value: ExportKind; label: string }[] = [
  { value: "image", label: "Image" },
  { value: "video", label: "Video" },
  { value: "code", label: "Code" },
  { value: "prompt", label: "Prompt" },
];

/** Image, Video, Code or Prompt: kept at the top of the panel while the choices under it scroll. */
export function ExportKinds({ value, onChange }: { value: ExportKind; onChange: (kind: ExportKind) => void }) {
  return <Switcher id="export-kind" label="Export as" options={KINDS} value={value} onChange={onChange} />;
}

/** A choice of a few, side by side, under its label (`bare`: without one). */
export function Segmented<T extends string>({ label, value, options, onChange, bare }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (value: T) => void; bare?: boolean }) {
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

const FORMAT_NAME: Record<FileFormat, string> = { png: "PNG", jpg: "JPG", webp: "WebP", svg: "SVG", txt: "TXT", mp4: "MP4", webm: "WebM", gif: "GIF" };

/** A file format as the panel names it: PNG, WebP, MP4. */
export const formatName = (format: FileFormat) => FORMAT_NAME[format];

/** The foot's main action: a picture or a clip downloads in its format; code and the prompt are copied. */
export function mainAction(kind: ExportKind, format: FileFormat): { label: string; icon: LucideIcon } {
  if (kind === "code") return { label: "Copy code", icon: Copy };
  if (kind === "prompt") return { label: "Copy prompt", icon: Copy };
  return { label: `Download ${formatName(format)}`, icon: Download };
}

/**
 * The foot, as it stands until an export runs: a line saying what you'll get, or what stops it (`problem`), which
 * describes the main action; once a file is saved, `saved` takes the line's place. Then the main action, and `more`
 * (the second row, where it shows).
 */
export function ExportFoot({ summary, problem = false, saved = null, main, disabled = false, onMain, more }: {
  summary: string | null;
  problem?: boolean;
  saved?: ReactNode;
  main: { label: string; icon: LucideIcon };
  disabled?: boolean;
  onMain: () => void;
  more?: ReactNode;
}) {
  const Icon = main.icon;
  return (
    <div className={styles.panelFoot}>
      {saved ? (
        <p className={styles.exportSummary} data-saved>{saved}</p>
      ) : summary ? (
        <p id="export-summary" className={styles.exportSummary} data-problem={problem || undefined}>{summary}</p>
      ) : null}
      <button type="button" className={styles.primary} {...OWN_DISABLED_STATE} disabled={disabled} aria-describedby={summary && !saved ? "export-summary" : undefined} onClick={onMain}>
        <Icon size={15} strokeWidth={1.75} aria-hidden="true" />
        {main.label}
      </button>
      {more}
    </div>
  );
}

/**
 * The foot's second row: the kind's second action (or room for one), anything a tool adds, then Copy link, which
 * says so while a short link is being made.
 */
export function ExportMoreRow({ second, children, copyingLink = false, onCopyLink }: { second: ReactNode; children?: ReactNode; copyingLink?: boolean; onCopyLink: () => void }) {
  return (
    <div className={styles.footRow}>
      {second ?? <span />}
      {children}
      <button type="button" className={styles.textButton} aria-disabled={copyingLink || undefined} onClick={copyingLink ? undefined : onCopyLink}>
        <Link2 size={14} aria-hidden="true" />
        {copyingLink ? "Making link…" : "Copy link"}
      </button>
    </div>
  );
}
