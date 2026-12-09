"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { jobFor, layerAt, measureEditing, measureLargest, type Measured, MINIMUMS, resultsText, SHEET_PICTURES, sizeFor, STAGE_SIDE, verdicts } from "@/features/tools/effects/dev/sheet";
import { type Engine, type EngineReady, showFrame, startEngine } from "@/features/tools/effects/engine";
import { deviceHints } from "@/features/tools/effects/engine/client";
import { deviceClass } from "@/features/tools/effects/engine/limits";
import { libraryImage, libraryUrl } from "@/features/tools/effects/library";
import { EFFECTS } from "@/features/tools/effects/table";
import s from "./effects-sheet.module.css";

// The effects sheet: the engine's effects as tiles, each at its defaults on two library pictures with its draft and
// full timings, and a run that measures each against the spec's minimums. For the team, on Preview.

type Timed = { draftMs?: number; fullMs?: number; message?: string };
type Picture = NonNullable<ReturnType<typeof libraryImage>>;
const BUILT = EFFECTS.filter((e) => !e.unbuilt);
const PICTURES: Picture[] = SHEET_PICTURES.map((id) => libraryImage(id)!);
const key = (picture: string, effect: string) => `${picture}|${effect}`;
const ms = (v: number | undefined) => (v === undefined || !Number.isFinite(v) ? "–" : `${Math.round(v)} ms`);
const never = () => () => {};

async function load(engine: Engine, media: string, picture: Picture) {
  const result = await engine.setPicture({ url: libraryUrl(media, picture.id, "full") });
  if (!result.ok) throw new Error(`${picture.title}: ${result.message}`);
}

export function EffectsSheet({ media, only }: { media: string; only: string[] | null }) {
  const shown = only?.join(",") ?? "";
  const effects = BUILT.filter((e) => !shown || shown.split(",").includes(e.id));
  const engineRef = useRef<Engine | null>(null);
  const canvases = useRef(new Map<string, HTMLCanvasElement>());
  const liveRef = useRef<HTMLCanvasElement>(null);
  const stopRef = useRef(false);
  const [ready, setReady] = useState<EngineReady | null>(null);
  const [problem, setProblem] = useState("");
  const [timed, setTimed] = useState<Record<string, Timed>>({});
  const [status, setStatus] = useState("Starting the engine…");
  const [drawing, setDrawing] = useState(true);
  const [running, setRunning] = useState(false);
  const [rows, setRows] = useState<Measured[]>([]);
  const [copied, setCopied] = useState("");
  const phone = useSyncExternalStore(never, () => deviceClass(deviceHints()) === "handheld", () => false);

  // the tiles: each effect's draft, then its full picture, one after another
  useEffect(() => {
    const engine = startEngine();
    engineRef.current = engine;
    const tiles = BUILT.filter((e) => !shown || shown.split(",").includes(e.id));
    let gone = false;
    (async () => {
      setReady(await engine.ready);
      for (const picture of PICTURES) {
        setStatus(`Loading ${picture.title}…`);
        await load(engine, media, picture);
        const stage = sizeFor(picture, STAGE_SIDE);
        for (const effect of tiles) {
          if (gone) return;
          setStatus(`Drawing ${effect.name} on ${picture.title}…`);
          const t0 = performance.now(), draft = await engine.render(jobFor([layerAt(effect.id)], stage, "draft"));
          const t1 = performance.now(), full = await engine.render(jobFor([layerAt(effect.id)], stage, "full"));
          const t2 = performance.now();
          if (draft.status === "done") draft.bitmap.close();
          else if (draft.status === "failed") draft.still?.close();
          const canvas = canvases.current.get(key(picture.id, effect.id));
          const frame = full.status === "done" ? full.bitmap : full.status === "failed" ? full.still : undefined; // a failed one shows the picture as it is
          if (frame && canvas && !gone) showFrame(canvas, frame);
          else frame?.close();
          const message = full.status === "failed" ? full.message : draft.status === "failed" ? draft.message : undefined;
          setTimed((t) => ({ ...t, [key(picture.id, effect.id)]: { draftMs: t1 - t0, fullMs: t2 - t1, message } }));
        }
      }
      setStatus("");
    })()
      .catch((error: unknown) => {
        if (gone) return;
        setProblem(error instanceof Error ? error.message : String(error));
        setStatus("");
      })
      .finally(() => setDrawing(false));
    return () => {
      gone = true;
      stopRef.current = true;
      engine.dispose();
    };
  }, [media, shown]);

  const run = async () => {
    const engine = engineRef.current;
    if (!engine || !ready || running || drawing) return;
    stopRef.current = false;
    setRunning(true);
    setRows([]);
    setCopied("");
    const lock = await navigator.wakeLock?.request("screen").catch(() => null);
    const show = (r: { bitmap: ImageBitmap }) => (liveRef.current ? showFrame(liveRef.current, r.bitmap) : r.bitmap.close());
    const stopped = () => stopRef.current, count = PICTURES.length * effects.length;
    /** Every effect on every picture, a picture at a time, saying which. */
    const eachEffect = async (doing: (effect: string, picture: string) => string, measure: (effect: string, picture: Picture) => Promise<void>) => {
      let step = 0;
      for (const picture of PICTURES) {
        if (stopped()) return;
        await load(engine, media, picture);
        for (const effect of effects) {
          if (stopped()) return;
          setStatus(`${doing(effect.name, picture.title)} (${++step} of ${count})…`);
          await measure(effect.id, picture);
        }
      }
    };
    try {
      await eachEffect((effect, picture) => `Dragging ${effect} on ${picture}`, async (effect, picture) => {
        const row = await measureEditing(engine, effect, picture, show, stopped);
        setRows((all) => [...all, row]);
      });
      // the largest sizes after all the drags (see measureLargest)
      await eachEffect((effect, picture) => `Drawing ${effect} on ${picture} at the largest size`, async (effect, picture) => {
        const largest = await measureLargest(engine, effect, picture, ready.limits.maxSide, stopped);
        setRows((all) => all.map((m) => (m.effect === effect && m.picture === picture.id ? { ...m, largest } : m)));
      });
      setStatus(stopped() ? "Stopped." : "Done.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    } finally {
      void lock?.release();
      setRunning(false);
    }
  };

  const text = rows.length && ready ? resultsText(rows, { device: navigator.userAgent, gpu: ready.facts.renderer, phone, when: new Date().toISOString().slice(0, 16).replace("T", " ") }) : "";
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied("Copied.");
    } catch {
      setCopied("This browser wouldn't copy: select the text below instead.");
    }
  };

  return (
    <main className={s.sheet}>
      <header className={s.head}>
        <h1>Effects sheet</h1>
        <p>
          Every effect the engine has, at its defaults on two library pictures. Under each: its draft (half size) and its
          full picture at {STAGE_SIDE} px, from asking to on screen. <em>Measure</em>{" "}checks each against the
          spec&apos;s minimums. For the team, on Preview.
        </p>
        {ready ? (
          <p className={s.facts}>
            GPU: {ready.facts.renderer} · largest side {ready.limits.maxSide} px · float targets {ready.facts.floatTargets} · {phone ? "phone or tablet" : "computer"}
          </p>
        ) : null}
      </header>

      {problem ? <p className={s.problem} role="alert">{problem}</p> : null}
      {status ? <p className={s.status} aria-live="polite">{status}</p> : null}

      {PICTURES.map((picture) => (
        <section key={picture.id} className={s.section}>
          <h2>{picture.title}</h2>
          <div className={s.tiles} data-portrait={picture.h > picture.w ? "" : undefined}>
            {effects.map((effect) => {
              const t = timed[key(picture.id, effect.id)];
              return (
                <figure key={effect.id} className={s.tile}>
                  <canvas ref={(c) => void (c ? canvases.current.set(key(picture.id, effect.id), c) : canvases.current.delete(key(picture.id, effect.id)))} width={picture.w} height={picture.h} />
                  <figcaption>
                    <strong>{effect.name}</strong>
                    <span>{t?.message ?? (t ? `draft ${ms(t.draftMs)} · full ${ms(t.fullMs)}` : "…")}</span>
                  </figcaption>
                </figure>
              );
            })}
          </div>
        </section>
      ))}

      <section className={s.section}>
        <h2>Measure</h2>
        <p className={s.small}>
          For each effect and picture: a slider dragged for 1.5 s (drafts shown a second) and the full picture at five places
          along it (the median), while the page&apos;s thread is watched. Then, after all of those, the same at the largest
          size: a drag of 1 s and one full picture, each effect after a render of its own and a moment&apos;s rest. Minimums
          {phone ? ` on a phone: ${MINIMUMS.draftsPhone}` : `: ${MINIMUMS.draftsComputer}`} drafts a second, the full picture in
          {" "}{MINIMUMS.fullMs} ms, the page never held up over {MINIMUMS.heldMs} ms, at both sizes. It takes a minute or
          two: keep this tab in front while it runs.
        </p>
        <div className={s.controls}>
          <button type="button" className={s.button} data-main="" disabled={!ready || running || drawing} onClick={() => void run()}>Measure</button>
          {running ? <button type="button" className={s.button} onClick={() => (stopRef.current = true)}>Stop</button> : null}
          {text ? <button type="button" className={s.button} onClick={() => void copy()}>Copy results</button> : null}
          {copied ? <span className={s.small}>{copied}</span> : null}
        </div>
        <canvas ref={liveRef} className={s.live} width={4} height={3} aria-label="The frame being measured" />
        {rows.length ? (
          <div className={s.tableWrap}>
            <table className={s.table}>
              <thead>
                <tr>
                  <th scope="col">Effect</th><th scope="col">Picture</th><th scope="col">Drafts a second</th><th scope="col">Full</th><th scope="col">Page held</th>
                  <th scope="col">Largest</th><th scope="col">Drafts a second</th><th scope="col">Full</th><th scope="col">Page held</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((m) => {
                  const v = verdicts(m, phone), at = m.largest, atV = v.largest, pending = running ? "…" : "–";
                  const held = (h: Measured["held"]) => `${Math.round(h.frameGapMs)} / ${h.longTaskMs === null ? "n/a" : Math.round(h.longTaskMs)} ms`;
                  const mark = (ok: boolean | undefined) => (ok === undefined ? undefined : ok ? s.ok : s.miss);
                  return (
                    <tr key={key(m.picture, m.effect)}>
                      <th scope="row">{effectName(m.effect)}</th>
                      <td>{libraryImage(m.picture)?.title}</td>
                      <td className={mark(v.drafts)}>{m.draftsPerSecond.toFixed(1)}</td>
                      <td className={mark(v.full)}>{ms(m.fullMs)}</td>
                      <td className={mark(v.held)}>{held(m.held)}</td>
                      <td>{at ? (at.failed ?? `${at.size.width}×${at.size.height}`) : pending}</td>
                      <td className={mark(atV?.drafts)}>{at ? at.draftsPerSecond.toFixed(1) : pending}</td>
                      <td className={mark(atV?.full)}>{at ? ms(at.fullMs) : pending}</td>
                      <td className={mark(atV?.held)}>{at ? held(at.held) : pending}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className={s.small}>Page held: the longest gap between frames / the longest task on the page&apos;s thread (n/a where the browser doesn&apos;t report tasks).</p>
          </div>
        ) : null}
        {text ? <textarea className={s.text} readOnly value={text} aria-label="The results, as text" /> : null}
      </section>
    </main>
  );
}

const effectName = (id: string) => EFFECTS.find((e) => e.id === id)?.name ?? id;
