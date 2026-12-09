/*
 * The Safari check's page for Image Effects' engine: a GitHub Mac opens it in Safari and in iPhone simulators
 * (run.mjs serves it; build.mjs bundles it). It starts the real engine in its worker, draws the designs the GPU tests
 * draw (engine/testing/jobs.ts) on the test card, and compares each with Chromium's result (engine/results/safari/):
 * what works in Safari, and whether it draws the same. It also loses the GPU context on purpose, and times each
 * effect at 1536 px: the Mac's speed, not a phone's, so never read phone speed from it.
 */
import { layerAt, jobFor, median, watchThread } from "../../src/features/tools/effects/dev/sheet.ts";
import { createEngine, showFrame } from "../../src/features/tools/effects/engine/client.ts";
import { CARD, cardPixels } from "../../src/features/tools/effects/engine/testing/card.ts";
import { jobOf, SAFARI_CASES, SAFARI_SIZE } from "../../src/features/tools/effects/engine/testing/jobs.ts";
import { EFFECTS } from "../../src/features/tools/effects/table.ts";
import { connect, countFrames, describe } from "./server-link.mjs";

const statusLine = document.getElementById("status");
const canvas = document.getElementById("frame");
const say = (text) => { statusLine.textContent = text; };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const lines = [`Safari check: ${navigator.userAgent}`, ""];
let link = null;

/** An image's pixels, rows top first, as a canvas reads them. */
async function pixelsOf(url) {
  const bitmap = await createImageBitmap(await (await fetch(url)).blob(), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
  const c = document.createElement("canvas");
  c.width = bitmap.width;
  c.height = bitmap.height;
  const context = c.getContext("2d", { willReadFrequently: true });
  context.drawImage(bitmap, 0, 0);
  return { width: c.width, height: c.height, data: context.getImageData(0, 0, c.width, c.height).data };
}

/** The test card as a PNG made here, as a person's own file would come in. */
function cardBlob() {
  const c = document.createElement("canvas");
  c.width = CARD.width;
  c.height = CARD.height;
  c.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(cardPixels()), CARD.width, CARD.height), 0, 0);
  return new Promise((resolve) => c.toBlob(resolve, "image/png"));
}

/** As the GPU tests measure it (engine/testing/compare.ts): the mean difference a channel, and the share off by more than 24. */
function difference(a, b) {
  if (a.width !== b.width || a.height !== b.height) return { mean: 255, off: 1 };
  let sum = 0, off = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    let worst = 0;
    for (let c = 0; c < 3; c++) { const d = Math.abs(a.data[i + c] - b.data[i + c]); sum += d; worst = Math.max(worst, d); }
    if (worst > 24) off++;
  }
  const n = a.data.length / 4;
  return { mean: sum / (n * 3), off: off / n };
}
const verdict = (d) => (d.mean < 1 && d.off < 0.005 ? "SAME" : d.mean < 3 && d.off < 0.03 ? "CLOSE" : "DIFFERENT");

/** `promise`, or an error saying what never came: a stalled step then names itself in the report. */
const within = (what, seconds, promise) => Promise.race([promise, sleep(seconds * 1000).then(() => { throw new Error(`${what}: no answer after ${seconds} s`); })]);

/** Whether a module worker of the page's own starts here and gets a WebGL 2 context off the page: said in words. */
async function probeWorker() {
  const code = `let said = "it started";
try { said = new OffscreenCanvas(1, 1).getContext("webgl2") ? "it started and got a WebGL 2 context" : "it started but got no WebGL 2 context"; }
catch (error) { said = "it started but OffscreenCanvas failed: " + error; }
postMessage(said);`;
  const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" })), worker = new Worker(url, { type: "module" });
  try {
    return await within("a worker of the page's own", 30, new Promise((resolve) => {
      worker.onmessage = (event) => resolve(`A worker of the page's own: ${event.data}.`);
      worker.onerror = (event) => resolve(`A worker of the page's own: failed (${event.message ?? "no message"}).`);
    }));
  } catch (error) {
    return `${error.message}.`;
  } finally {
    worker.terminate();
    URL.revokeObjectURL(url);
  }
}

async function main() {
  link = await connect();
  const report = () => void link.post("/results", lines.join("\n"));
  const step = (text) => { say(text); void link.post("/progress", text); };
  step(`page open: ${await countFrames(1000)} animation frames in 1 s, ${document.visibilityState}`);

  step("starting the engine");
  const engine = createEngine(() => new Worker("./worker.js", { type: "module" }));
  const contextEvents = [];
  engine.onContext((lost) => contextEvents.push(lost));
  let ready;
  try {
    ready = await within("the engine's start", 60, engine.ready);
  } catch (error) {
    lines.push(`Engine: ${/no answer/.test(error.message) ? error.message : `UNSUPPORTED: ${error.message}`}`);
    step("probing a worker of the page's own");
    lines.push(await probeWorker());
    return;
  }
  const f = ready.facts;
  lines.push(`Engine: ready. GPU: ${f.renderer}; float targets ${f.floatTargets}; max texture ${f.maxTexture}; parallel compile ${f.parallelCompile}; largest side ${ready.limits.maxSide} px.`);

  // the picture's way in: this page's PNG of the card, decoded as the engine decodes a file, against Chromium's
  step("reading the stored card");
  const card = await within("reading the stored card", 60, pixelsOf("ref-card.png")), made = { ...CARD, data: cardPixels() };
  lines.push(`The stored card read back: ${verdict(difference(card, made))} (mean ${difference(card, made).mean.toFixed(2)}).`);
  step("giving the engine the picture");
  const picture = await within("the engine taking the picture", 60, cardBlob().then((blob) => engine.setPicture({ blob })));
  lines.push(`Picture: ${picture.ok ? `taken, ${picture.width}×${picture.height}` : `REFUSED: ${picture.message}`}`, "");
  report();
  if (!picture.ok) return;

  lines.push("Each design against Chromium's result:", "", "| Design | Mean difference | Pixels off | Verdict |", "|---|---|---|---|");
  for (const c of SAFARI_CASES) {
    step(`drawing ${c.name}`);
    const r = await within(`drawing ${c.name}`, 120, engine.render(jobOf({ layers: c.layers, ...SAFARI_SIZE, pixels: true })));
    if (r.status !== "done") {
      lines.push(`| ${c.name} | – | – | ${r.status.toUpperCase()}${r.message ? `: ${r.message}` : ""} |`);
      r.still?.close();
      continue;
    }
    showFrame(canvas, r.bitmap);
    const d = difference({ width: r.width, height: r.height, data: r.pixels }, await pixelsOf(`ref-${c.name}.png`));
    lines.push(`| ${c.name} | ${d.mean.toFixed(2)} | ${(d.off * 100).toFixed(2)}% | ${verdict(d)} |`);
    report();
  }

  step("losing the GPU context");
  const first = SAFARI_CASES[0].layers;
  const before = await engine.render(jobOf({ layers: first, ...SAFARI_SIZE, pixels: true }));
  engine.loseContext(300);
  const during = await engine.render(jobOf({ layers: [{ effect: "focus" }], ...SAFARI_SIZE }));
  if (during.status === "done") during.bitmap.close();
  for (let waited = 0; contextEvents.length < 2 && waited < 15_000; waited += 100) await sleep(100);
  const after = await engine.render(jobOf({ layers: first, ...SAFARI_SIZE, pixels: true }));
  const same = before.status === "done" && after.status === "done" ? ` (mean difference from before: ${difference({ ...before, data: before.pixels }, { ...after, data: after.pixels }).mean.toFixed(2)})` : "";
  if (before.status === "done") before.bitmap.close();
  if (after.status === "done") showFrame(canvas, after.bitmap);
  lines.push("", `Lost context: events ${JSON.stringify(contextEvents)} (true lost, false back); a render meanwhile: ${during.status}${during.message ? ` ("${during.message}")` : ""}; the render after: ${after.status}${same}.`);
  report();

  lines.push("", "Each effect at 1536 × 1024, this Mac's GPU (not a phone's): full render, request to frame, median of 3, and the longest frame gap meanwhile.", "", "| Effect | Full ms | Frame gap ms |", "|---|---|---|");
  const size = { width: 1536, height: 1024 };
  for (const effect of EFFECTS.filter((e) => !e.unbuilt).map((e) => e.id)) {
    step(`timing ${effect}`);
    const watch = watchThread(), times = [];
    for (const t of [0.2, 0.5, 0.8]) {
      const t0 = performance.now(), r = await engine.render(jobFor([layerAt(effect, t)], size, "full"));
      if (r.status === "done") { times.push(performance.now() - t0); showFrame(canvas, r.bitmap); } else r.still?.close();
    }
    const held = watch.stop();
    lines.push(`| ${effect} | ${Math.round(median(times))} | ${Math.round(held.frameGapMs)} |`);
    report();
  }
  engine.dispose();
}

main()
  .catch((error) => { say(String(error)); lines.push("", `Stopped by an error: ${describe(error)}`); void link?.post("/error", describe(error)); })
  .finally(() => {
    if (!link) return;
    link.postNow("/results", lines.join("\n"));
    link.postNow("/done", "");
    link.stop();
    say("Done.");
  });
