/*
 * THROWAWAY, with Image Effects ticket 03's engine test: the page a GitHub Mac opens in Safari and in iPhone
 * simulators (run.mjs serves it; build.mjs bundles it). It runs the same bench as /tools/effects/dev/engine-test and
 * hands everything to the server on that Mac: the bench's saved state before every step, so a run that crashes the
 * tab carries on when the page is opened again, and the report as it grows.
 */
import { Bench, loadStored, resultsText } from "../../src/features/tools/effects/engine-test/harness.ts";

const STORE = "inspora-engine-test-03"; // the bench's localStorage key (harness.ts)
const query = new URLSearchParams(location.search);
const device = query.get("device") ?? "unknown";
const part = query.get("part") ?? "all";
const statusLine = document.getElementById("status");
let token = "";
let superseded = false;

const address = (path) => `${path}?device=${encodeURIComponent(device)}&token=${token}`;
const say = (text) => { statusLine.textContent = text; };

/** Posts without waiting. A 409 means a newer copy of this page has taken over, so this one stops. */
function post(path, body = "") {
  return fetch(address(path), { method: "POST", body }).then((r) => { if (r.status === 409) superseded = true; }, () => undefined);
}

/** Posts and waits, so the server holds the bench's state before a step that may crash the tab begins. */
function postNow(path, body) {
  try {
    const x = new XMLHttpRequest();
    x.open("POST", address(path), false);
    x.send(body);
    if (x.status === 409) superseded = true;
  } catch { /* the server has gone: there is no one to keep it for */ }
}

// the bench saves its state in localStorage before and after every step: the server keeps a copy, since a crashed
// tab can lose its own storage, and a page opened again after a crash starts from the server's copy
const setItem = Storage.prototype.setItem;
Storage.prototype.setItem = function (key, value) {
  setItem.call(this, key, value);
  if (key === STORE) postNow("/state", value);
};

addEventListener("error", (e) => void post("/error", `${e.message} (${e.filename}:${e.lineno})`));
addEventListener("unhandledrejection", (e) => void post("/error", String(e.reason?.stack ?? e.reason)));

/** Animation frames in a while: the bench waits on them, so none at all would stall it. */
const countFrames = (ms) => new Promise((resolve) => {
  let n = 0;
  const end = performance.now() + ms;
  const tick = (t) => { n++; if (t < end) requestAnimationFrame(tick); else resolve(n); };
  requestAnimationFrame(tick);
  setTimeout(() => resolve(n), ms + 1000);
});

async function main() {
  const hello = await (await fetch(`/hello?device=${encodeURIComponent(device)}`, { method: "POST" })).json();
  token = hello.token;
  if (hello.state) setItem.call(localStorage, STORE, hello.state);
  else localStorage.removeItem(STORE);
  const beat = setInterval(() => void post("/beat"), 2000);

  await document.fonts.load("16px Inter"); // the worker's font test looks for a web font this page has used
  const frames = await countFrames(1000);
  void post("/progress", `page open: ${frames} animation frames in 1 s, ${document.visibilityState}${hello.state ? ", carrying on" : ""}`);

  const stored = loadStored();
  let sent = 0;
  const bench = new Bench({
    bitmapCanvas: document.getElementById("bitmap"),
    putCanvas: document.getElementById("put"),
    gpuCanvas: document.getElementById("gpu"),
    photo: () => null,
    onProgress: (p) => { say(`${p.done}/${p.total}: ${p.step}`); void post("/progress", `${p.done}/${p.total} ${p.step}`); },
    onResults: (r) => { if (Date.now() - sent > 3000) { sent = Date.now(); void post("/results", resultsText(r)); } },
    cancelled: () => superseded,
  }, stored);
  document.addEventListener("visibilitychange", () => { if (document.hidden) bench.mark("the page was hidden, so these numbers are unfair"); });

  if (!stored) await bench.run(part);
  else if (bench.left > 0) await bench.run();
  if (superseded) { clearInterval(beat); say("A newer copy of this page has taken over."); return; }
  postNow("/results", resultsText(bench.current));
  postNow("/done", "");
  clearInterval(beat);
  say("Done.");
}

main().catch((error) => { say(String(error)); void post("/error", String(error?.stack ?? error)); });
