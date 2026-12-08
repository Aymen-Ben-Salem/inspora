/*
 * THROWAWAY, with Image Effects ticket 03's engine test: the presentation test. In the iPhone simulators the engine
 * test's GPU in a worker drew in milliseconds but took 0.3 to 1.4 s to reach the screen, about one full read-back
 * of the picture. This page times each way a worker's WebGL picture can reach the screen (present-worker.mjs), with
 * premultipliedAlpha true and false, and watches the page's frames meanwhile, so a simulator's costs can be told apart
 * from Safari's.
 */
import { connect, countFrames, describe } from "./server-link.mjs";

const SIZES = [[768, 576], [1536, 1152], [4096, 3072]];
const statusLine = document.getElementById("status");
const say = (text) => { statusLine.textContent = text; };
let link = null;

async function main() {
  link = await connect();
  const frames = await countFrames(1000);
  void link.post("/progress", `presentation test open: ${frames} animation frames in 1 s, ${document.visibilityState}`);
  const facts = {
    "page: OffscreenCanvas": typeof OffscreenCanvas !== "undefined",
    "page: transferControlToOffscreen": typeof HTMLCanvasElement.prototype.transferControlToOffscreen === "function",
  };

  // the longest gap between the page's frames in each phase the worker names
  const gaps = {};
  let phase = "", last = 0;
  const tick = (t) => { if (last && phase) gaps[phase] = Math.max(gaps[phase] ?? 0, t - last); last = t; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);

  const worker = new Worker(new URL("./present-worker.js", import.meta.url), { type: "module" });
  const shownContext = document.getElementById("shown").getContext("bitmaprenderer");
  const answers = [];
  worker.onmessage = (e) => {
    const m = e.data;
    if (m.t === "phase") { phase = m.name; last = 0; return; }
    if (m.t === "bitmap") {
      const t0 = performance.now();
      shownContext.transferFromImageBitmap(m.bitmap);
      const pageMs = performance.now() - t0;
      requestAnimationFrame(() => worker.postMessage({ t: "shown", pageMs }));
      return;
    }
    answers.shift()?.(m);
  };
  worker.onerror = (e) => answers.shift()?.({ t: "error", error: e.message || "the worker failed to start" });
  const ask = (m, transfer = []) => new Promise((resolve) => { answers.push(resolve); worker.postMessage(m, transfer); });

  // two of the page's canvases, drawn by the worker with premultipliedAlpha true and false
  const offer = (id) => {
    if (!facts["page: transferControlToOffscreen"]) return null;
    try { return document.getElementById(id).transferControlToOffscreen(); } catch (error) { facts["page: transferControlToOffscreen"] = `throws: ${error}`; return null; }
  };
  const canvas = offer("direct"), canvasStraight = offer("direct-straight");
  const hello = await ask({ t: "hello", canvas, canvasStraight }, [canvas, canvasStraight].filter(Boolean));
  Object.assign(facts, hello.facts ?? { "worker": hello.error });

  const lines = ["# Presentation test (Safari check, Image Effects ticket 03)", "", `- userAgent: ${navigator.userAgent}`, `- page: ${frames} animation frames in 1 s`, ...Object.entries(facts).map(([k, v]) => `- ${k}: ${v}`), ""];
  for (const [w, h] of SIZES) {
    say(`Measuring ${w}×${h}…`);
    void link.post("/progress", `measuring ${w}×${h}`);
    for (const key of Object.keys(gaps)) delete gaps[key];
    const answer = await ask({ t: "measure", w, h });
    if (answer.t !== "rows") { lines.push(`## ${w}×${h}`, `Failed: ${answer.error}`, ""); continue; }
    lines.push(`## ${w}×${h}`, "| what | ms (median, or as named) | longest gap between the page's frames meanwhile (ms) |", "|---|---|---|");
    for (const [what, value, name] of answer.rows) lines.push(`| ${what} | ${typeof value === "number" ? (Number.isInteger(value) ? value : value.toFixed(1)) : value} | ${name && gaps[name] ? gaps[name].toFixed(0) : ""} |`);
    lines.push("");
  }
  worker.terminate();
  link.postNow("/results", lines.join("\n"));
  link.postNow("/done", "");
  link.stop();
  say("Done.");
}

main().catch((error) => { say(String(error)); void link?.post("/error", describe(error)); });
