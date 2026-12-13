"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { Credit } from "@/features/tools/effects/credits";
import type { Design } from "@/features/tools/effects/design";
import { CODE_FILE, type CodeFiles, codeNeeds, exportCode, type FontNeed, fontNeeds, standaloneDesign } from "@/features/tools/effects/export/code";
import { namedAfter } from "@/features/tools/effects/export/files";
import { type ModuleManifest, linkScript } from "@/features/tools/effects/export/link";
import type { ExportChoice } from "@/features/tools/effects/export/plan";
import { sizeText } from "@/features/tools/effects/export/plan";
import { promptFile, promptText } from "@/features/tools/effects/export/prompt";
import { MONO_FILES } from "@/features/tools/effects/engine/helpers/fonts";
import { fontUrl } from "@/features/tools/effects/text/fonts";
import { download } from "@/features/tools/export/deliver";
import { textFileName } from "@/features/tools/export/names";
import type { EnginePicture } from "./pictures";

// The Code and Prompt tabs' engine room (ticket 16). When one of them opens, it fetches what the code is made from,
// once: the modules a design's script is linked from (public/tools/effects/scripts/modules.json, built from the
// editor's own source), the effects' font when an effect sets type, the text blocks' fonts with their licences (from
// the media storage, by the font table's keys alone), and for the HTML page the picture the design was made on, made
// smaller. All of it is fetched by the editor; the code it makes loads nothing.

const MODULES_URL = "/tools/effects/scripts/modules.json";
const MONO_LICENCE_URL = "/tools/effects/fonts/OFL.txt";
/** The Apache License 2.0, carried in full by a script holding code under it (Heat glow's). */
const APACHE_URL = "/tools/effects/licences/apache-2.0.txt";
/** The HTML page's picture: the design's own, at most this long a side, as a JPEG. */
const PICTURE_SIDE = 1600;

const pending = new Map<string, Promise<unknown>>();

/** Fetches once (and again after a failure). */
function once<T>(key: string, load: () => Promise<T>): Promise<T> {
  let found = pending.get(key) as Promise<T> | undefined;
  if (!found) {
    found = load();
    found.catch(() => pending.delete(key));
    pending.set(key, found);
  }
  return found;
}

async function fetched(url: string): Promise<Response> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return response;
}

const base64 = (bytes: Uint8Array) => {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
};

/** A font file as a data: URL. */
const fontData = (url: string) =>
  once(url, async () => {
    const bytes = new Uint8Array(await (await fetched(url)).arrayBuffer());
    return `data:${url.endsWith(".woff2") ? "font/woff2" : "font/woff"};base64,${base64(bytes)}`;
  });

const textFile = (url: string) => once(url, async () => (await fetched(url)).text());

/** The picture as a JPEG data: URL, at most PICTURE_SIDE a side: the HTML page's picture. */
const pictureData = (picture: EnginePicture) =>
  once(`picture ${picture.key}`, async () => {
    const blob = "blob" in picture ? picture.blob : await (await fetched(picture.url)).blob();
    const probe = await createImageBitmap(blob);
    const k = Math.min(1, PICTURE_SIDE / Math.max(probe.width, probe.height));
    const width = Math.max(1, Math.round(probe.width * k)), height = Math.max(1, Math.round(probe.height * k));
    probe.close();
    const bitmap = await createImageBitmap(blob, { resizeWidth: width, resizeHeight: height, resizeQuality: "high" });
    const canvas = new OffscreenCanvas(width, height);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
    bitmap.close();
    const jpeg = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 });
    return `data:image/jpeg;base64,${base64(new Uint8Array(await jpeg.arrayBuffer()))}`;
  });

type Loaded<T> = { state: "loading" } | { state: "ready"; value: T } | { state: "failed" };

/** The value `load` gives for `key` while it's wanted (key null: not wanted). Asked for again after a failure, it tries again. */
function useLoaded<T>(key: string | null, load: () => Promise<T>): Loaded<T> {
  const [loaded, setLoaded] = useState<Record<string, Loaded<T>>>({});
  useEffect(() => {
    if (!key) return;
    let live = true;
    load().then(
      (value) => live && setLoaded((all) => ({ ...all, [key]: { state: "ready", value } })),
      () => live && setLoaded((all) => ({ ...all, [key]: { state: "failed" } })),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `load` is keyed by `key`
  }, [key]);
  return key ? (loaded[key] ?? { state: "loading" }) : { state: "loading" };
}

export type CodeExporter = {
  /** The code or the prompt as the panel previews it: the script and the files' contents left out. */
  preview: string;
  /** The line over the main button. */
  summary: string;
  /** Why the main action can't run (what the code is made from couldn't load), or null. */
  blocked: string | null;
  ready: boolean;
  /** The second action's words: Download .html, Download .tsx or Download .md. */
  second: string;
  copy: () => void;
  more: () => void;
};

export function useCodeExport({ design, credits, choice, open, picture, media, say }: {
  design: Design;
  credits: readonly Credit[];
  choice: ExportChoice;
  /** The Code or Prompt tab is showing: its files load only then. */
  open: boolean;
  /** The picture the design is on, for the HTML page. */
  picture: EnginePicture | null;
  /** The media storage's address, where the text fonts are. */
  media: string;
  say: (text: string) => void;
}): CodeExporter {
  const kind = choice.kind === "prompt" ? "prompt" : choice.code;
  const coding = open && kind !== "prompt";
  const exact = useMemo(() => standaloneDesign(design), [design]);
  const modules = useLoaded<ModuleManifest>(coding ? MODULES_URL : null, () => once(MODULES_URL, async () => (await fetched(MODULES_URL)).json() as Promise<ModuleManifest>));
  // what the design's script holds decides which fonts it carries
  const linked = useMemo(() => (modules.state === "ready" ? linkScript(modules.value, codeNeeds(exact)) : null), [modules, exact]);
  const mono = linked?.mono ?? false, apache = linked?.apache ?? false;
  const monoFiles = useLoaded(coding && mono ? "mono" : null, () =>
    Promise.all([fontData(MONO_FILES[400]), fontData(MONO_FILES[500]), textFile(MONO_LICENCE_URL)]).then(([a, b, licence]) => ({ 400: a, 500: b, licence })),
  );
  const needs = useMemo(() => fontNeeds(exact), [exact]);
  const textKey = coding && needs.length ? needs.map((n) => n.key).join("|") : null;
  const textFiles = useLoaded(textKey, () =>
    Promise.all(needs.map(async (need: FontNeed) => ({ need, url: await fontData(fontUrl(media, need.key)), licence: await textFile(fontUrl(media, need.licenceKey)) }))),
  );
  const apacheText = useLoaded(coding && apache ? APACHE_URL : null, () => textFile(APACHE_URL));
  const pictureFile = useLoaded(coding && kind === "html" && picture ? `picture ${picture.key}` : null, () => pictureData(picture!));

  const failed = coding && [modules, ...(mono ? [monoFiles] : []), ...(textKey ? [textFiles] : []), ...(apache ? [apacheText] : [])].some((l) => l.state === "failed");
  const ready = kind === "prompt" || (modules.state === "ready" && (!mono || monoFiles.state === "ready") && (!textKey || textFiles.state === "ready") && (!apache || apacheText.state === "ready") && (kind !== "html" || !picture || pictureFile.state !== "loading"));

  const files: CodeFiles | null = useMemo(
    () =>
      // the script can't be made without the licence text its code needs, not even for the preview
      modules.state === "ready" && (!apache || apacheText.state === "ready")
        ? {
            modules: modules.value,
            mono: monoFiles.state === "ready" ? monoFiles.value : null,
            text: textFiles.state === "ready" ? textFiles.value : [],
            apache: apacheText.state === "ready" ? apacheText.value : null,
          }
        : null,
    [modules, apache, monoFiles, textFiles, apacheText],
  );

  /** The code or the prompt, in full or as the preview shows it. */
  const make = useCallback(
    (preview: boolean): string | null => {
      if (kind === "prompt") return preview ? promptText({ design, credits }) : promptFile({ design, credits });
      if (!files) return null;
      const parts = { design, credits, picture: pictureFile.state === "ready" ? pictureFile.value : null };
      return exportCode(kind, parts, files, { preview });
    },
    [kind, design, credits, files, pictureFile],
  );

  const preview = useMemo(() => (open ? (make(true) ?? "") : ""), [open, make]);
  const full = useMemo(() => (open && ready ? make(false) : null), [open, ready, make]);
  const bytes = full === null ? null : new Blob([full]).size;
  const about = bytes === null ? "about …" : `about ${sizeText(bytes)}`;
  const summary = kind === "prompt" ? `${preview.split("\n").length} lines · the .md adds every setting` : `${kind === "html" ? "One HTML page" : "One React component"} · ${about}`;
  const blocked = failed ? "What the code is made from couldn’t be loaded. Check the connection and try again." : null;

  const fileName = (ext: string, suffix?: string) => textFileName({ ...namedAfter(design, credits), ext, suffix });

  const copy = useCallback(async () => {
    const text = kind === "prompt" ? promptText({ design, credits }) : full;
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      say(kind === "prompt" ? "Prompt copied. Paste it into your coding agent." : "Code copied.");
    } catch {
      say("Couldn’t copy here. Download saves it as a file instead.");
    }
  }, [kind, design, credits, full, say]);

  const more = useCallback(() => {
    if (kind === "prompt") {
      const file = new File([promptFile({ design, credits })], fileName("md", "prompt"), { type: "text/markdown;charset=utf-8" });
      download(file);
      return say(`Saved ${file.name}`);
    }
    if (!full) return;
    const { ext, type } = CODE_FILE[kind];
    const file = new File([full], fileName(ext), { type: `${type};charset=utf-8` });
    download(file);
    say(`Saved ${file.name}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fileName reads design and credits
  }, [kind, design, credits, full, say]);

  return {
    preview,
    summary,
    blocked,
    ready,
    second: kind === "prompt" ? "Download .md" : `Download .${CODE_FILE[kind].ext}`,
    copy: () => void copy(),
    more,
  };
}
