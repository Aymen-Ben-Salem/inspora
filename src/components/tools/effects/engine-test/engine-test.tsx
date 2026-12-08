"use client";

/*
 * THROWAWAY: Image Effects ticket 03, the engine test page (Preview only). Ticket 04 deletes it, together with
 * src/features/tools/effects/engine-test and the /tools/effects/dev/engine-test route.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { EFFECT_IDS, type EffectId } from "@/features/tools/effects/engine-test/cpu";
import {
  Bench, ENGINE_NAMES, formatMs, loadStored, resultsText,
  type EngineName, type Part, type Progress, type Results,
} from "@/features/tools/effects/engine-test/harness";
import s from "./engine-test.module.css";

const PARTS: { part: Part; label: string }[] = [
  { part: "effects", label: "Effects" },
  { part: "drag", label: "Slider drags" },
  { part: "blurs", label: "Blurs" },
  { part: "memory", label: "Largest picture" },
  { part: "facts", label: "Facts only" },
];
const ENGINES: EngineName[] = ["page", "worker", "workers", "gpu", "gpu-worker"];
const never = () => () => {};

type Cell = { value: number; ok: boolean } | null;
type Row = { effect: EffectId; cells: Cell[] };

/** The performance minimums, effect by effect and engine by engine. */
function minimums(r: Results) {
  const phone = r.device.mobile === "true", dragTarget = phone ? 15 : 30;
  const byEffect = (cell: (effect: EffectId, engine: EngineName) => Cell): Row[] => EFFECT_IDS.map((effect) => ({ effect, cells: ENGINES.map((engine) => cell(effect, engine)) }));
  const drag = byEffect((effect, engine) => {
    const d = r.drag.find((x) => x.effect === effect && x.engine === engine);
    return d && Number.isFinite(d.updatesPerSecond) ? { value: d.updatesPerSecond, ok: d.updatesPerSecond >= dragTarget } : null;
  });
  const full = byEffect((effect, engine) => {
    const e = r.effects.find((x) => x.effect === effect && x.engine === engine && x.size === "full" && x.layers === 1);
    return e && Number.isFinite(e.totalMs) ? { value: e.totalMs, ok: e.totalMs <= 300 } : null;
  });
  // the page held up: the longest frame or task while rendering at draft and full size, dragging included
  const held = byEffect((effect, engine) => {
    const worst = [...r.effects.filter((x) => x.size !== "max"), ...r.drag]
      .filter((x) => x.effect === effect && x.engine === engine && Number.isFinite(x.frameGapMs))
      .map((x) => Math.max(x.frameGapMs, x.longTaskMs ?? 0));
    return worst.length ? { value: Math.max(...worst), ok: Math.max(...worst) <= 50 } : null;
  });
  return { phone, dragTarget, drag, full, held };
}

function Table({ title, note, rows, unit }: { title: string; note: string; rows: Row[]; unit: string }) {
  return (
    <div className={s.tableWrap}>
      <table className={s.table}>
        <caption>{title}<span>{note}</span></caption>
        <thead>
          <tr><th scope="col">Effect</th>{ENGINES.map((e) => <th key={e} scope="col">{ENGINE_NAMES[e]}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.effect}>
              <th scope="row">{row.effect}</th>
              {row.cells.map((c, i) => <td key={ENGINES[i]} className={c ? (c.ok ? s.ok : s.miss) : s.none}>{c ? `${formatMs(c.value)}${unit}` : "–"}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function EngineTest() {
  const bitmapRef = useRef<HTMLCanvasElement>(null);
  const putRef = useRef<HTMLCanvasElement>(null);
  const gpuRef = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const benchRef = useRef<Bench | null>(null);
  const cancelRef = useRef(false);
  const photoRef = useRef<ImageBitmap | null>(null);
  const [results, setResults] = useState<Results | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [running, setRunning] = useState(false);
  const [left, setLeft] = useState(0);
  const [note, setNote] = useState("");
  const [photo, setPhoto] = useState<string | null>(null);
  const canShare = useSyncExternalStore(never, () => "share" in navigator, () => false);

  useEffect(() => {
    cancelRef.current = false;
    const bench = new Bench({
      bitmapCanvas: bitmapRef.current!, putCanvas: putRef.current!, gpuCanvas: gpuRef.current!,
      photo: () => photoRef.current, onProgress: setProgress, onResults: setResults, cancelled: () => cancelRef.current,
    }, loadStored());
    benchRef.current = bench;
    queueMicrotask(() => { setResults({ ...bench.current }); setLeft(bench.left); });
    return () => { cancelRef.current = true; bench.dispose(); benchRef.current = null; };
  }, []);

  // a run on a phone is only fair with the page in front: say so in the results when it wasn't
  useEffect(() => {
    if (!running) return;
    const hidden = () => { if (document.hidden) benchRef.current?.mark("the page was hidden (another app or tab), so these numbers are unfair"); };
    document.addEventListener("visibilitychange", hidden);
    return () => document.removeEventListener("visibilitychange", hidden);
  }, [running]);

  const text = useMemo(() => (results ? resultsText(results) : ""), [results]);
  const verdicts = useMemo(() => (results ? minimums(results) : null), [results]);

  const go = async (part?: Part) => {
    const bench = benchRef.current;
    if (!bench || running) return;
    cancelRef.current = false;
    setRunning(true);
    setNote("");
    const lock = await navigator.wakeLock?.request("screen").catch(() => null);
    try { await bench.run(part); } finally { setRunning(false); setLeft(bench.left); void lock?.release(); }
  };
  const look = async (effect: EffectId) => {
    const bench = benchRef.current;
    if (!bench || running) return;
    setRunning(true);
    try { setNote(await bench.show(effect)); } catch (error) { setNote(String(error)); } finally { setRunning(false); }
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setNote("Copied. Paste it into the chat."); }
    catch { textRef.current?.select(); setNote("This browser wouldn't copy: the text below is selected, so copy it from there."); }
  };
  const share = async () => {
    try { await navigator.share({ title: "Engine test results", text }); } catch { /* closed */ }
  };
  const clear = () => {
    if (running) return;
    benchRef.current?.reset();
    setLeft(0); setProgress(null); setNote("");
  };
  const pick = async (file: File | undefined) => {
    photoRef.current?.close();
    photoRef.current = file ? await createImageBitmap(file, { imageOrientation: "from-image" }) : null;
    benchRef.current?.resetSource();
    setPhoto(file?.name ?? null);
  };

  return (
    <main className={s.sheet}>
      <header className={s.head}>
        <h1>Engine test</h1>
        <p>
          Image Effects ticket 03, for the team (Preview only). It times five effects (Halftone, Dither, Paint, Glass,
          Focus) on the page, in background threads and on the GPU, at draft size (768 px), full size (1536 px) and the
          largest export size, with 1 and 4 layers. Throwaway: ticket 04 removes this page.
        </p>
      </header>

      <section className={s.phone} aria-label="On a phone">
        <strong>On a phone:</strong> plug it in, keep this page in front and the screen on, tap <em>Run everything</em> and
        leave it until it says done (5 to 15 minutes). If the tab reloads or crashes, open this page again and tap{" "}
        <em>Carry on</em>. Then tap <em>Share</em> or <em>Copy results</em> and send them.
      </section>

      <div className={s.controls}>
        <button type="button" className={s.button} data-main="" disabled={running} onClick={() => void go("all")}>Run everything</button>
        {left > 0 && !running ? <button type="button" className={s.button} data-main="" onClick={() => void go()}>Carry on ({left} steps left)</button> : null}
        {PARTS.map(({ part, label }) => <button key={part} type="button" className={s.button} disabled={running} onClick={() => void go(part)}>{label}</button>)}
        {running ? <button type="button" className={s.button} onClick={() => { cancelRef.current = true; }}>Stop</button> : null}
      </div>
      <div className={s.controls}>
        <button type="button" className={s.button} disabled={!text} onClick={() => void copy()}>Copy results</button>
        {canShare ? <button type="button" className={s.button} disabled={!text} onClick={() => void share()}>Share</button> : null}
        <button type="button" className={s.button} disabled={running} onClick={clear}>Clear</button>
        <label className={s.button} data-disabled={running ? "" : undefined}>
          {photo ? `Photo: ${photo}` : "Use a photo"}
          <input type="file" accept="image/*" disabled={running} className={s.file} onChange={(e) => void pick(e.target.files?.[0])} />
        </label>
        {photo ? <button type="button" className={s.button} disabled={running} onClick={() => void pick(undefined)}>Use the test card</button> : null}
      </div>

      <div className={s.progress} aria-live="polite">
        {progress ? `${progress.step === "done" ? "Done" : progress.step === "stopped" ? "Stopped" : progress.step} · ${progress.done} of ${progress.total} steps` : "Not run yet on this visit."}
        {progress && progress.total ? <div className={s.bar}><span style={{ width: `${(100 * progress.done) / progress.total}%` }} /></div> : null}
      </div>
      {note ? <p className={s.note}>{note}</p> : null}

      <div className={s.looks}>
        <span>Look at one effect, CPU against GPU:</span>
        {EFFECT_IDS.map((effect) => <button key={effect} type="button" className={s.button} disabled={running} onClick={() => void look(effect)}>{effect}</button>)}
      </div>
      <div className={s.canvases}>
        <figure><canvas ref={bitmapRef} width={4} height={3} /><figcaption>CPU in a worker (last render)</figcaption></figure>
        <figure><canvas ref={gpuRef} width={4} height={3} /><figcaption>GPU on the page (last render)</figcaption></figure>
        <figure><canvas ref={putRef} width={4} height={3} /><figcaption>CPU on the page (last render)</figcaption></figure>
      </div>

      {verdicts ? (
        <section className={s.section}>
          <h2>Against the minimums</h2>
          <p className={s.small}>Green meets the spec&apos;s minimum, red misses it, a dash isn&apos;t measured yet. Targets for a {verdicts.phone ? "phone" : "laptop"}.</p>
          <Table title="Dragging a slider: updates a second" note={`draft size, at least ${verdicts.dragTarget} a second`} rows={verdicts.drag} unit="" />
          <Table title="Full picture after letting go: ms to screen" note="1536 × 1152, one layer, about 300 ms at most" rows={verdicts.full} unit=" ms" />
          <Table title="The page held up: longest frame or task, ms" note="while rendering and dragging at draft and full size, 50 ms at most" rows={verdicts.held} unit=" ms" />
        </section>
      ) : null}

      <section className={s.section}>
        <h2>Every number</h2>
        <textarea ref={textRef} className={s.text} readOnly value={text} aria-label="Every number, as text" />
      </section>
    </main>
  );
}
