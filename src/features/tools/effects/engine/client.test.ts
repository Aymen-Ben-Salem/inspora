import { describe, expect, it } from "vitest";
import { CENTRED } from "../design";
import { createEngine } from "./client";
import type { FromWorker, RenderJob, ToWorker } from "./protocol";

// The engine as the page sees it, against a stand-in worker: what the page is told when the device can't run the
// engine or the worker dies, and replies reaching the request they answer.

function fakeWorker() {
  const sent: ToWorker[] = [];
  const worker = {
    onmessage: null as ((event: MessageEvent<FromWorker>) => void) | null,
    onerror: null as ((event: ErrorEvent) => void) | null,
    postMessage: (m: ToWorker) => sent.push(m),
    terminate: () => {},
  };
  const reply = (m: FromWorker) => worker.onmessage?.({ data: m } as MessageEvent<FromWorker>);
  return { worker: worker as unknown as Worker, sent, reply, crash: () => worker.onerror?.({ preventDefault() {} } as ErrorEvent) };
}

const HINTS = { userAgent: "test", maxTouchPoints: 0 };
const JOB: RenderJob = { quality: "full", width: 10, height: 10, framing: CENTRED, layers: [] };

describe("the engine's client", () => {
  it("starts the worker with what the page knows about the device", () => {
    const w = fakeWorker();
    createEngine(() => w.worker, HINTS);
    expect(w.sent).toEqual([{ type: "init", hints: HINTS }]);
  });

  it("gives the device's message to everything once the engine can't run here", async () => {
    const w = fakeWorker(), engine = createEngine(() => w.worker, HINTS);
    const pending = engine.render(JOB);
    w.reply({ type: "unsupported", message: "No WebGL 2 here." });
    await expect(engine.ready).rejects.toThrow("No WebGL 2 here.");
    expect(await pending).toEqual({ status: "failed", message: "No WebGL 2 here." });
    expect(await engine.render(JOB)).toEqual({ status: "failed", message: "No WebGL 2 here." });
    expect(await engine.setPicture("card", { url: "/card.png" })).toMatchObject({ ok: false, code: "unloadable", message: "No WebGL 2 here." });
  });

  it("fails what was waiting when the worker dies", async () => {
    const w = fakeWorker(), engine = createEngine(() => w.worker, HINTS);
    const render = engine.render(JOB), picture = engine.setPicture("card", { url: "/card.png" });
    w.crash();
    expect(await render).toMatchObject({ status: "failed", message: expect.stringContaining("Reload the page") });
    expect(await picture).toMatchObject({ ok: false, code: "unloadable" });
  });

  it("matches replies and progress to their requests", async () => {
    const w = fakeWorker(), engine = createEngine(() => w.worker, HINTS);
    const progress: number[][] = [[], []];
    const first = engine.render(JOB, (v) => progress[0].push(v)), second = engine.render({ ...JOB, quality: "draft" }, (v) => progress[1].push(v));
    const ids = w.sent.filter((m) => m.type === "render").map((m) => (m as { id: number }).id);
    w.reply({ type: "progress", id: ids[1], value: 0.5 });
    w.reply({ type: "rendered", id: ids[1], result: { status: "cancelled" } });
    w.reply({ type: "rendered", id: ids[0], result: { status: "superseded" } });
    expect(await first).toEqual({ status: "superseded" });
    expect(await second).toEqual({ status: "cancelled" });
    expect(progress).toEqual([[], [0.5]]);
  });

  it("tells listeners when the GPU context is lost and back, until they stop listening", () => {
    const w = fakeWorker(), engine = createEngine(() => w.worker, HINTS), heard: boolean[] = [];
    const stop = engine.onContext((lost) => heard.push(lost));
    w.reply({ type: "context", lost: true });
    w.reply({ type: "context", lost: false });
    stop();
    w.reply({ type: "context", lost: true });
    expect(heard).toEqual([true, false]);
  });
});
