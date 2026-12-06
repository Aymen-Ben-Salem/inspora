"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { encodeDesign } from "@/features/tools/backgrounds/code/link";
import type { Credit } from "@/features/tools/backgrounds/credits";
import type { Design } from "@/features/tools/backgrounds/editor-state";
import type { ExportChoice } from "@/features/tools/backgrounds/export/choice";
import { CODE_FILE, type CodeDesign, type CodeRuntime, carriesRuntime, embedUrl, exportCode, needsGlyphFont } from "@/features/tools/backgrounds/export/code";
import { download } from "@/features/tools/backgrounds/export/deliver";
import { codeFileName } from "@/features/tools/backgrounds/export/names";
import { promptFile, promptText } from "@/features/tools/backgrounds/export/prompt";
import { fileSizeText } from "@/features/tools/backgrounds/export/sizes";
import { lookById } from "@/features/tools/backgrounds/looks";
import { presetById } from "@/features/tools/backgrounds/presets";
import type { BackgroundDesign } from "@/features/tools/backgrounds/renderer/design";
import { GLYPH_FONT_URL } from "@/features/tools/backgrounds/renderer/glyphs";

// The Code and Prompt tabs' engine: the files exported code carries (the renderer, bundled from the editor's own
// modules by scripts/build-tools-bundles.mjs, and the ASCII font when that effect is on), fetched once when one of
// the tabs opens; the chosen code or prompt; and copying, downloading or opening it.

const SCRIPTS = "/tools/backgrounds/scripts";
const FONT_LICENCE_URL = "/tools/backgrounds/fonts/OFL.txt";
const RENDERER_PLACEHOLDER = "/* The renderer (InsporaBackground) goes here: Copy code and Download include it. */";

type Loaded = { state: "loading" } | { state: "ready"; text: string } | { state: "failed" };

const pending = new Map<string, Promise<string>>();

/** Fetches once (and again after a failure). */
function once(url: string, read: (response: Response) => Promise<string>): Promise<string> {
  let load = pending.get(url);
  if (!load) {
    load = fetch(url).then((response) => {
      if (!response.ok) throw new Error(`${url}: ${response.status}`);
      return read(response);
    });
    load.catch(() => pending.delete(url));
    pending.set(url, load);
  }
  return load;
}

/** A file of the site's as text. */
const loadText = (url: string) => once(url, (response) => response.text());

/** The glyph font as a data: URL, so exported code needs nothing from Inspora. */
const loadDataUrl = (url: string) =>
  once(url, async (response) => {
    const bytes = new Uint8Array(await response.arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return `data:font/woff2;base64,${btoa(binary)}`;
  });

/** The file at `url` while it's wanted (null: not wanted). Asked for again after a failure, it tries again. */
function useLoaded(url: string | null, load: (url: string) => Promise<string>): Loaded {
  const [loaded, setLoaded] = useState<Record<string, Loaded>>({});
  useEffect(() => {
    if (!url) return;
    let live = true;
    load(url).then(
      (text) => {
        if (live) setLoaded((all) => ({ ...all, [url]: { state: "ready", text } }));
      },
      () => {
        if (live) setLoaded((all) => ({ ...all, [url]: { state: "failed" } }));
      },
    );
    return () => {
      live = false;
    };
  }, [url, load]);
  return url ? (loaded[url] ?? { state: "loading" }) : { state: "loading" };
}

export type CodeExporter = {
  /** The code or prompt as the panel previews it: HTML and React without the renderer's 40 kB. */
  preview: string;
  /** The line over the main button. */
  summary: string;
  /** Why the main action can't run (the renderer couldn't load), or null. */
  blocked: string | null;
  /** What the main action hands over is ready. */
  ready: boolean;
  /** The second action: Download, Open (the embed page) or Download .md. */
  second: string;
  copy: () => void;
  more: () => void;
};

export function useCodeExport({
  design,
  credits,
  choice,
  open,
  start,
  follow,
  say,
}: {
  design: Design;
  credits: readonly Credit[];
  choice: ExportChoice;
  /** The Code or Prompt tab is showing: its files load only then. */
  open: boolean;
  /** Where in the loop the code starts, 0..1. */
  start: () => number;
  /** Pointer-follow, as the stage has it (0 off). */
  follow: number;
  say: (text: string) => void;
}): CodeExporter {
  const kind = choice.kind === "prompt" ? "prompt" : choice.code;
  const needsRuntime = kind === "prompt" || carriesRuntime(kind);
  const wantsFont = open && needsRuntime && needsGlyphFont(design);
  // the minified renderer for HTML and React, the readable one for the prompt's .md
  const runtime = useLoaded(open && needsRuntime ? `${SCRIPTS}/${kind === "prompt" ? "runtime.js" : "runtime.min.js"}` : null, loadText);
  const font = useLoaded(wantsFont ? GLYPH_FONT_URL : null, loadDataUrl);
  const licence = useLoaded(wantsFont ? FONT_LICENCE_URL : null, loadText);
  const failed = (needsRuntime && runtime.state === "failed") || (wantsFont && (font.state === "failed" || licence.state === "failed"));
  const ready = !needsRuntime || (runtime.state === "ready" && (!wantsFont || (font.state === "ready" && licence.state === "ready")));

  const name = useMemo(() => {
    const preset = presetById(design.origin.preset);
    return preset?.kind === "house" ? preset.name : lookById(design.look).name;
  }, [design.origin.preset, design.look]);
  const picture: BackgroundDesign = useMemo(
    () => ({ look: design.look, colours: design.colours, size: design.size, warp: design.warp, speed: design.speed, extra: design.extra, seed: design.seed, centre: design.centre, mirror: design.mirror, effects: design.effects }),
    [design],
  );
  const code = useMemo(() => encodeDesign(design), [design]);
  const embed = useMemo(() => ({ still: choice.embedStill, dpr1: choice.embedDpr1 }), [choice.embedStill, choice.embedDpr1]);
  const origin = typeof window === "undefined" ? "" : window.location.origin;

  /** The code or prompt, starting at `at`: the preview leaves the renderer and the font out. */
  const make = useCallback(
    (at: number, what: "preview" | "copy" | "file"): string => {
      const preview = what === "preview";
      const files: CodeRuntime = {
        runtime: preview ? RENDERER_PLACEHOLDER : runtime.state === "ready" ? runtime.text : "",
        font: font.state === "ready" && licence.state === "ready" ? { url: preview ? "data:font/woff2;base64,…" : font.text, licence: licence.text } : null,
      };
      const parts: CodeDesign = { design: picture, name, credits, code, start: at, follow };
      if (kind === "prompt") return what === "file" ? promptFile({ ...parts, where: choice.where }, files) : promptText({ ...parts, where: choice.where });
      return exportCode(kind, parts, files, origin, embed);
    },
    [picture, name, credits, code, follow, kind, choice.where, runtime, font, licence, origin, embed],
  );

  // the preview starts where the stage is now; the actions take the moment they run
  const at = open ? start() : 0;
  const preview = useMemo(() => (open ? make(at, "preview") : ""), [open, make, at]);
  const fileBytes = useMemo(() => (open && ready && kind !== "embed" ? new Blob([make(at, "file")]).size : null), [open, ready, kind, make, at]);

  const about = fileBytes === null ? "about …" : `about ${fileSizeText(fileBytes)}`;
  const summary = {
    html: `One HTML file · ${about}`,
    react: `One React component · ${about}`,
    css: `CSS gradients · ${about}`,
    embed: choice.embedStill ? "One line · a still frame" : "One line · it plays from this site",
    prompt: `${preview.split("\n").length} lines · the .md is ${about}`,
  }[kind];
  const blocked = failed ? "The renderer couldn’t be loaded, so this can’t be made right now. Check the connection and try again." : null;

  const copy = useCallback(async () => {
    if (!ready) return;
    try {
      await navigator.clipboard.writeText(make(start(), "copy"));
      say(kind === "prompt" ? "Prompt copied. Paste it into your coding agent." : kind === "embed" ? "Embed code copied." : "Code copied.");
    } catch {
      say(kind === "embed" ? "Couldn’t copy here: select the code in the preview and copy it." : "Couldn’t copy here. Download saves it as a file instead.");
    }
  }, [ready, make, start, kind, say]);

  const more = useCallback(() => {
    if (kind === "embed") {
      window.open(embedUrl(origin, code, embed, start()), "_blank", "noopener");
      return;
    }
    if (!ready) return;
    const { ext, type } = kind === "prompt" ? { ext: "md", type: "text/markdown" } : CODE_FILE[kind];
    const file = new File([make(start(), "file")], codeFileName({ design, credits, ext, suffix: kind === "prompt" ? "prompt" : undefined }), { type: `${type};charset=utf-8` });
    download(file);
    say(`Saved ${file.name}`);
  }, [kind, origin, code, embed, start, ready, make, design, credits, say]);

  return {
    preview,
    summary,
    blocked,
    ready,
    second: kind === "embed" ? "Open" : kind === "prompt" ? "Download .md" : "Download",
    copy: () => void copy(),
    more,
  };
}
