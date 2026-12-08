/*
 * THROWAWAY, with Image Effects ticket 03's engine test. Run by .github/workflows/safari-check.yml on a GitHub Mac:
 * serves the pages build.mjs made, opens them in this Mac's Safari and in iPhone simulators, one browser after the
 * other, and writes what each page reports to the out folder. The page hands its state to this server before every step, so when
 * a step crashes the tab, Safari's reload (or this script opening the page again) carries on from the next step.
 *
 *   node scripts/safari-check/run.mjs <site folder> <out folder> <target> [<target> …]
 *   targets: macos-safari, ios-<major version> (the newest iOS of that version installed here), or manual (prints
 *   the address for a browser you open yourself, on any machine)
 */
import { execFile, execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { basename, extname, join } from "node:path";

const [siteDir, outDir, ...targets] = process.argv.slice(2);
if (!siteDir || !outDir || !targets.length) throw new Error("usage: run.mjs <site folder> <out folder> <target> [<target> …]");
mkdirSync(outDir, { recursive: true });

const PORT = 8123;
const PART = process.env.SAFARI_CHECK_PART || "all";
const DEVICE_MINUTES = Number(process.env.SAFARI_CHECK_MINUTES || 55); // the most one device may take
const SILENT_S = 150; // no word from the page for this long: it crashed or hung, so open it again
const STALLED_S = 20 * 60; // no new step for this long: give up on the device
const MAX_OPENS = 10;
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".woff2": "font/woff2" };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const stamp = () => new Date().toISOString();
const say = (line) => console.log(`[${stamp().slice(11, 19)}] ${line}`);
const run = (cmd, args, timeout = 120_000) => execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout }).trim();
const firstLine = (error) => String(error?.message ?? error).split("\n")[0];
const tryRun = (cmd, args) => { try { return run(cmd, args); } catch (error) { return `(${cmd} failed: ${firstLine(error)})`; } };
/** Like run, without holding up the server while it waits. */
const later = (cmd, args, timeout = 120_000) => new Promise((resolve, reject) => {
  execFile(cmd, args, { encoding: "utf8", timeout }, (error, stdout, stderr) => (error ? reject(new Error(`${cmd} ${args.join(" ")}: ${firstLine(error)} ${String(stderr).trim().slice(0, 300)}`)) : resolve(stdout.trim())));
});
const tryLater = (cmd, args, timeout) => later(cmd, args, timeout).catch((error) => `(${firstLine(error)})`);
const fileFor = (id, ext) => join(outDir, `${id.replace(/[^\w.-]/g, "_")}${ext}`);
const versionOrder = (a, b) => { const x = a.split(".").map(Number), y = b.split(".").map(Number); for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0); return 0; };

// ------------------------------------------------------------ the server the page talks to

/** What the server knows of each device's page: which copy of the page is current, its saved state, when it last spoke. */
const pages = new Map();
const pageOf = (id) => { if (!pages.has(id)) pages.set(id, { copy: 0, state: null, heardAt: 0, stepAt: 0, done: false }); return pages.get(id); };

const server = createServer(async (req, res) => {
  if (!/^(::1|::ffff:127\.|127\.)/.test(req.socket.remoteAddress ?? "")) { res.writeHead(403).end(); return; }
  const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);
  if (req.method === "GET") {
    const name = url.pathname === "/" ? "page.html" : basename(url.pathname), path = join(siteDir, name);
    if (!TYPES[extname(name)] || !existsSync(path)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { "content-type": TYPES[extname(name)], "cache-control": "no-store" }).end(readFileSync(path));
    return;
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString("utf8"), id = url.searchParams.get("device") || "unknown", page = pageOf(id);
  if (url.pathname === "/hello") { // a copy of the page has opened: it becomes the current one
    page.copy++;
    page.heardAt = page.stepAt = Date.now();
    say(`${id}: the page opened (copy ${page.copy})${page.state ? ", carrying on" : ""}`);
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ token: String(page.copy), state: page.state }));
    return;
  }
  if (url.searchParams.get("token") !== String(page.copy)) { res.writeHead(409).end(); return; } // an older copy: it stops
  page.heardAt = Date.now();
  switch (url.pathname) {
    case "/beat": break;
    case "/state": page.state = text; break;
    case "/progress": page.stepAt = Date.now(); appendFileSync(fileFor(id, ".log"), `${stamp()} ${text}\n`); say(`${id}: ${text}`); break;
    case "/results": writeFileSync(fileFor(id, ".md"), text); break;
    case "/error": appendFileSync(fileFor(id, ".errors"), `${stamp()} ${text}\n`); say(`${id}: error: ${text.slice(0, 300)}`); break;
    case "/done": page.done = true; say(`${id}: done`); break;
    default: res.writeHead(404).end(); return;
  }
  res.writeHead(204).end();
});

// ------------------------------------------------------------ the browsers

function macosSafari() {
  const version = tryRun("defaults", ["read", "/Applications/Safari.app/Contents/Info.plist", "CFBundleShortVersionString"]);
  return {
    id: "macos-safari",
    label: `Safari ${version} on macOS ${tryRun("sw_vers", ["-productVersion"])}`,
    start: async () => undefined,
    open: (url) => later("open", ["-a", "Safari", url]),
    picture: (path) => tryLater("screencapture", ["-x", path]),
    stop: () => tryLater("killall", ["Safari"]),
  };
}

function manual() {
  return {
    id: "manual",
    label: "a browser opened by hand",
    start: async () => undefined,
    open: async (url) => say(`open ${url}`),
    picture: async () => undefined,
    stop: async () => undefined,
  };
}

function iphone(major) {
  const runtimes = JSON.parse(run("xcrun", ["simctl", "list", "runtimes", "-j"])).runtimes
    .filter((r) => r.isAvailable && /\.iOS-/.test(r.identifier) && Number(r.version.split(".")[0]) === major)
    .sort((a, b) => versionOrder(b.version, a.version));
  const made = JSON.parse(run("xcrun", ["simctl", "list", "devices", "available", "-j"])).devices;
  // a plain numbered iPhone ("iPhone 17") on the newest iOS of that version, rather than a Pro, an Air or a special model
  const plain = (name) => /^iPhone \d+$/.test(name);
  const newestFirst = (a, b) => versionOrder(b.runtime.version, a.runtime.version) || b.name.localeCompare(a.name, "en", { numeric: true });
  const phones = runtimes.flatMap((runtime) => (made[runtime.identifier] ?? []).filter((d) => /^iPhone/.test(d.name)).map((d) => ({ runtime, name: d.name, udid: d.udid })));
  let pick = phones.filter((p) => plain(p.name)).sort(newestFirst)[0] ?? phones[0];
  for (const runtime of pick ? [] : runtimes) { // none made on this image: make one
    const types = (runtime.supportedDeviceTypes ?? []).filter((t) => /^iPhone/.test(t.name)), type = types.find((t) => plain(t.name)) ?? types[0];
    if (type) { pick = { runtime, name: type.name, udid: run("xcrun", ["simctl", "create", `Check ${type.name}`, type.identifier, runtime.identifier]) }; break; }
  }
  if (!pick) throw new Error(`no iPhone simulator with iOS ${major} here (installed: ${JSON.parse(run("xcrun", ["simctl", "list", "runtimes", "-j"])).runtimes.map((r) => r.name).join(", ")})`);
  const { runtime, name, udid } = pick;
  return {
    id: `iphone-ios-${runtime.version}`,
    label: `${name} simulator, iOS ${runtime.version} (${runtime.buildversion})`,
    start: async () => {
      await later("xcrun", ["simctl", "bootstatus", udid, "-b"], 900_000);
      await tryLater("open", ["-a", "Simulator", "--args", "-CurrentDeviceUDID", udid]); // on screen, so it draws frames
      // Safari's first start on a new simulator can take minutes on these machines: start it before giving it the page
      await later("xcrun", ["simctl", "launch", udid, "com.apple.mobilesafari"], 600_000);
      await sleep(10_000);
    },
    open: (url) => later("xcrun", ["simctl", "openurl", udid, url], 600_000),
    picture: (path) => tryLater("xcrun", ["simctl", "io", udid, "screenshot", path]),
    stop: () => tryLater("xcrun", ["simctl", "shutdown", udid]),
  };
}

/** The pages each browser opens, in order: the presentation test (a minute or two), then the engine test. */
const PAGES = {
  present: { file: "present.html", suffix: "-present", label: " (presentation test)", minutes: 8 },
  engine: { file: "page.html", suffix: "", label: "", minutes: DEVICE_MINUTES },
};
const PAGE_ORDER = (process.env.SAFARI_CHECK_PAGES || "present,engine").split(",").filter((name) => PAGES[name]);

/** Starts one browser, runs each page in it, then takes a picture of the screen and stops it. */
async function check(browser) {
  try {
    await browser.start();
    for (const name of PAGE_ORDER) await watch(browser, PAGES[name]);
  } catch (error) {
    appendFileSync(join(outDir, "setup-errors.txt"), `${browser.id}: ${firstLine(error)}\n`);
    say(`${browser.id}: ${firstLine(error)}`);
  } finally {
    await browser.picture(fileFor(browser.id, ".png"));
    await browser.stop();
  }
}

/** Opens one page and keeps it going until it is done, it stalls, or its time is up. */
async function watch(browser, which) {
  const id = `${browser.id}${which.suffix}`, page = pageOf(id), began = Date.now();
  const url = `http://localhost:${PORT}/${which.file}?device=${encodeURIComponent(id)}&part=${PART}`;
  writeFileSync(fileFor(id, ".label"), `${browser.label}${which.label}`);
  const note = (line) => { appendFileSync(fileFor(id, ".log"), `${stamp()} ${line}\n`); say(`${id}: ${line}`); };
  note(`${browser.label}${which.label}`);
  let opens = 0, outcome = "", opening = null;
  const open = () => { // one at a time; the silence is counted from when the browser has taken the page
    opens++;
    page.heardAt = page.stepAt = Date.now();
    note(`opening the page (${opens})`);
    opening = browser.open(url)
      .catch((error) => note(`opening the page failed: ${firstLine(error)}`))
      .finally(() => { opening = null; page.heardAt = Math.max(page.heardAt, Date.now()); });
  };
  try {
    open();
    while (!page.done) {
      await sleep(5000);
      const now = Date.now();
      if (now - began > which.minutes * 60_000) { outcome = `stopped: out of time after ${which.minutes} minutes`; break; }
      if (now - page.stepAt > STALLED_S * 1000) { outcome = `stopped: no new step for ${STALLED_S / 60} minutes`; break; }
      if (!opening && now - page.heardAt > SILENT_S * 1000) {
        if (opens >= MAX_OPENS) { outcome = `stopped: the page went silent ${opens} times`; break; }
        note(`watchdog: no word from the page for ${SILENT_S} s (crashed, hung or never opened), opening it again`);
        open();
      }
    }
  } finally {
    writeFileSync(fileFor(id, ".outcome"), `${outcome || "done"}; the page opened ${page.copy} time(s), ${opens} by this script; ${((Date.now() - began) / 60000).toFixed(1)} minutes`);
    await opening;
  }
}

writeFileSync(join(outDir, "machine.txt"), [
  `macOS ${tryRun("sw_vers", ["-productVersion"])} (${tryRun("sw_vers", ["-buildVersion"])})`,
  `CPU: ${tryRun("sysctl", ["-n", "machdep.cpu.brand_string"])}, ${tryRun("sysctl", ["-n", "hw.ncpu"])} cores, ${(Number(tryRun("sysctl", ["-n", "hw.memsize"])) / 2 ** 30).toFixed(1)} GB`,
  tryRun("xcodebuild", ["-version"]).replace(/\n/g, ", "),
  tryRun("system_profiler", ["SPDisplaysDataType"]),
].join("\n"));

await new Promise((resolve) => server.listen(PORT, resolve));
for (const target of targets) {
  try { await check(target === "macos-safari" ? macosSafari() : target === "manual" ? manual() : iphone(Number(target.replace(/^ios-/, "")))); }
  catch (error) { say(`${target}: ${error.message}`); appendFileSync(join(outDir, "setup-errors.txt"), `${target}: ${String(error.stack ?? error)}\n`); }
}
server.close();
