/*
 * THROWAWAY, with Image Effects ticket 03's engine test: the page a GitHub Mac opens in Safari and in iPhone
 * simulators (run.mjs serves it; build.mjs bundles it). It runs the same bench as /tools/effects/dev/engine-test and
 * hands everything to the server on that Mac: the bench's saved state before every step, so a run that crashes the
 * tab carries on when the page is opened again, and the report as it grows.
 */
import { Bench, loadStored, resultsText } from "../../src/features/tools/effects/engine-test/harness.ts";
import { connect, countFrames, describe } from "./server-link.mjs";

const STORE = "inspora-engine-test-03"; // the bench's localStorage key (harness.ts)
const part = new URLSearchParams(location.search).get("part") ?? "all";
const statusLine = document.getElementById("status");
const say = (text) => { statusLine.textContent = text; };
let link = null;

// the bench saves its state in localStorage before and after every step: the server keeps a copy, since a crashed
// tab can lose its own storage, and a page opened again after a crash starts from the server's copy
const setItem = Storage.prototype.setItem;
Storage.prototype.setItem = function (key, value) {
  setItem.call(this, key, value);
  if (key === STORE) link?.postNow("/state", value);
};

async function main() {
  link = await connect();
  if (link.state) setItem.call(localStorage, STORE, link.state);
  else localStorage.removeItem(STORE);

  await document.fonts.load("16px Inter"); // the worker's font test looks for a web font this page has used
  const frames = await countFrames(1000);
  void link.post("/progress", `page open: ${frames} animation frames in 1 s, ${document.visibilityState}${link.state ? ", carrying on" : ""}`);

  const stored = loadStored();
  let sent = 0;
  const bench = new Bench({
    bitmapCanvas: document.getElementById("bitmap"),
    putCanvas: document.getElementById("put"),
    gpuCanvas: document.getElementById("gpu"),
    photo: () => null,
    onProgress: (p) => { say(`${p.done}/${p.total}: ${p.step}`); void link.post("/progress", `${p.done}/${p.total} ${p.step}`); },
    onResults: (r) => { if (Date.now() - sent > 3000) { sent = Date.now(); void link.post("/results", resultsText(r)); } },
    cancelled: () => link.superseded,
  }, stored);
  document.addEventListener("visibilitychange", () => { if (document.hidden) bench.mark("the page was hidden, so these numbers are unfair"); });

  if (!stored) await bench.run(part);
  else if (bench.left > 0) await bench.run();
  if (link.superseded) { link.stop(); say("A newer copy of this page has taken over."); return; }
  link.postNow("/results", resultsText(bench.current));
  link.postNow("/done", "");
  link.stop();
  say("Done.");
}

main().catch((error) => { say(String(error)); void link?.post("/error", describe(error)); });
