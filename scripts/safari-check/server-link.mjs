/*
 * THROWAWAY, with Image Effects ticket 03's engine test: a page's link to run.mjs's server. It says hello (which
 * makes this copy of the page the current one), beats every 2 s so the server knows the page is alive, and posts
 * what the page has to report. A 409 answer means a newer copy of the page has taken over, so this one stops.
 */
export async function connect() {
  const device = new URLSearchParams(location.search).get("device") ?? "unknown";
  const hello = await (await fetch(`/hello?device=${encodeURIComponent(device)}`, { method: "POST" })).json();
  const address = (path) => `${path}?device=${encodeURIComponent(device)}&token=${hello.token}`;
  const link = {
    /** The state the server kept from an earlier copy of this page, or null. */
    state: hello.state,
    superseded: false,
    /** Posts without waiting. */
    post(path, body = "") {
      return fetch(address(path), { method: "POST", body }).then((r) => { if (r.status === 409) link.superseded = true; }, () => undefined);
    },
    /** Posts and waits, so the server has it before the next thing this page does (which may crash the tab). */
    postNow(path, body) {
      try {
        const x = new XMLHttpRequest();
        x.open("POST", address(path), false);
        x.send(body);
        if (x.status === 409) link.superseded = true;
      } catch { /* the server has gone: there is no one to keep it for */ }
    },
    stop() { clearInterval(beat); },
  };
  const beat = setInterval(() => void link.post("/beat"), 2000);
  addEventListener("error", (e) => void link.post("/error", `${e.message} (${e.filename}:${e.lineno})`));
  addEventListener("unhandledrejection", (e) => void link.post("/error", describe(e.reason)));
  return link;
}

/** An error as text with its message and stack (Safari's stack leaves the message out). */
export const describe = (error) => `${error}${error?.stack ? `\n${error.stack}` : ""}`.slice(0, 1200);

/** Animation frames in a while: a page that gets none can't measure frames, so it says so. */
export const countFrames = (ms) => new Promise((resolve) => {
  let n = 0;
  const end = performance.now() + ms;
  const tick = (t) => { n++; if (t < end) requestAnimationFrame(tick); else resolve(n); };
  requestAnimationFrame(tick);
  setTimeout(() => resolve(n), ms + 1000);
});
