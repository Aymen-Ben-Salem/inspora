import { CENTRED, type Layer, newLayer } from "../design";
import type { Engine } from "../engine";
import type { Size } from "../engine/effect";
import type { RenderJob, RenderResult } from "../engine/protocol";
import { effectById } from "../table";

// The effects sheet (/tools/effects/dev, Preview only): every effect the engine has, at its defaults on two library
// pictures, and the measurements the spec asks of each (decision "Performance", step 7): drafts a second while a
// slider is dragged and the full picture after letting go, at the stage size and at the largest size the device
// allows, and how long the page's thread was held up meanwhile.

/** A landscape and a portrait, both with fine detail and smooth skies or skin. */
export const SHEET_PICTURES = ["mj-lighthouse-field", "profile-light"] as const;
/** The spec's timing size: the picture's long side. */
export const STAGE_SIDE = 1536;
/** The spec's minimums. */
export const MINIMUMS = { draftsComputer: 30, draftsPhone: 15, fullMs: 300, heldMs: 50 } as const;

/** A picture's shape at a long side of `side` pixels. */
export function sizeFor(picture: { readonly w: number; readonly h: number }, side: number): Size {
  const k = side / Math.max(picture.w, picture.h);
  return { width: Math.max(1, Math.round(picture.w * k)), height: Math.max(1, Math.round(picture.h * k)) };
}

/** The slider a drag moves: the effect's first number setting. */
export function dragSetting(effectId: string) {
  const entry = effectById(effectId);
  const setting = entry?.settings.find((s) => s.type === "number");
  return setting && setting.type === "number" ? setting : null;
}

/**
 * The effect's own layer at its defaults; with `t`, its drag slider moved to that share of the middle half of its
 * range (a drag goes back and forth around the default, not to the ends).
 */
export function layerAt(effectId: string, t?: number): Layer {
  const layer = newLayer(effectId), setting = t === undefined ? null : dragSetting(effectId);
  if (!setting || t === undefined) return layer;
  const span = setting.max - setting.min, raw = setting.min + span * (0.25 + 0.5 * t);
  const value = Math.round(raw / setting.step) * setting.step;
  return { ...layer, values: { ...layer.values, [setting.key]: Number(value.toFixed(3)) } };
}

export const jobFor = (layers: readonly Layer[], size: Size, quality: RenderJob["quality"]): RenderJob => ({ quality, width: size.width, height: size.height, framing: CENTRED, layers, timed: true });

let drawn = 0;
/**
 * The layer with its Light a hair off from every layer measured before: a design the engine has never drawn, so its
 * layer cache can't answer for the effect (a drag that comes back over a value would otherwise measure the cache).
 */
export const unseen = (layer: Layer): Layer => ({ ...layer, tone: { ...layer.tone, light: layer.tone.light + ++drawn * 1e-7 } });

export const median = (values: readonly number[]) => {
  if (!values.length) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b), mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

export type Held = { readonly frameGapMs: number; readonly longTaskMs: number | null };

/**
 * Watches the page's thread until stopped: the longest gap between frames (every browser) and the longest task
 * (where the browser reports them: not Safari, so it is judged by frame gaps there).
 */
export function watchThread(): { stop(): Held } {
  const longTasks = typeof PerformanceObserver !== "undefined" && (PerformanceObserver.supportedEntryTypes ?? []).includes("longtask");
  let gap = 0, longest = 0, last = 0, raf = 0;
  const tick = (t: number) => {
    if (last) gap = Math.max(gap, t - last);
    last = t;
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  const observer = longTasks ? new PerformanceObserver((list) => list.getEntries().forEach((e) => (longest = Math.max(longest, e.duration)))) : null;
  observer?.observe({ type: "longtask" });
  return {
    stop() {
      cancelAnimationFrame(raf);
      observer?.disconnect();
      return { frameGapMs: gap, longTaskMs: longTasks ? longest : null };
    },
  };
}

const frame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));

/** What an effect measured at one size. */
export type Timing = {
  /** Drafts drawn a second while its slider moved every frame. */
  readonly draftsPerSecond: number;
  /** Request to picture drawn after letting go: the median of its full renders, NaN when none finished. */
  readonly fullMs: number;
  /** The page's thread meanwhile. */
  readonly held: Held;
};

/** At the largest size the device allows: a drag of 1 s, then one full render at the default. */
export type Largest = Timing & { readonly size: Size; readonly failed?: string };

/** At the stage size: a drag of 1.5 s, then full renders at five places along the slider. */
export type Measured = Timing & {
  readonly effect: string;
  readonly picture: string;
  /** Null until measured, after all the drags at the stage size (see measureLargest). */
  readonly largest: Largest | null;
  readonly failed?: string;
};

type Show = (result: Extract<RenderResult, { status: "done" }>) => void;
type SheetPicture = { readonly id: string; readonly w: number; readonly h: number };
const close: Show = (r) => r.bitmap.close();

/**
 * Drags the effect's slider for `forMs`: a draft asked for every frame, the slider a step further each time (the
 * engine draws the newest), each draft drawn going to `show`. Drafts drawn a second, and a failure's words.
 */
async function drag(engine: Engine, effect: string, size: Size, forMs: number, show: Show, stopped: () => boolean) {
  let shown = 0, failed = "";
  const drafts: Promise<void>[] = [];
  const started = performance.now();
  for (let i = 0; performance.now() - started < forMs && !stopped(); i++) {
    const t = (i % 60) / 59, back = Math.floor(i / 60) % 2 ? 1 - t : t;
    drafts.push(engine.render(jobFor([unseen(layerAt(effect, back))], size, "draft")).then((r) => {
      if (r.status === "done") {
        shown++;
        show(r);
      } else if (r.status === "failed") {
        failed = r.message;
        r.still?.close();
      }
    }));
    await frame();
  }
  await Promise.all(drafts);
  return { draftsPerSecond: (shown * 1000) / (performance.now() - started), failed };
}

/**
 * A full render with the slider at `t` (its default when undefined), going to `show`: request to done in ms (NaN when
 * it didn't finish), and a failure's words.
 */
async function fullRender(engine: Engine, effect: string, size: Size, t: number | undefined, show: Show) {
  const t0 = performance.now(), r = await engine.render(jobFor([unseen(layerAt(effect, t))], size, "full"));
  const took = performance.now() - t0;
  if (r.status === "done") show(r);
  else if (r.status === "failed") r.still?.close();
  return { ms: r.status === "done" ? took : Number.NaN, failed: r.status === "failed" ? r.message : "" };
}

/** Measures editing one effect at the stage size, on the picture the engine has (`picture`, its file size), showing each frame. */
export async function measureEditing(engine: Engine, effect: string, picture: SheetPicture, show: Show, stopped: () => boolean): Promise<Measured> {
  const stage = sizeFor(picture, STAGE_SIDE), watch = watchThread();
  const dragged = await drag(engine, effect, stage, 1500, show, stopped);
  const fulls: number[] = [];
  let failed = dragged.failed;
  for (const t of [0.1, 0.3, 0.5, 0.7, 0.9]) {
    if (stopped()) break;
    const done = await fullRender(engine, effect, stage, t, show);
    if (Number.isFinite(done.ms)) fulls.push(done.ms);
    failed = done.failed || failed;
    await frame();
  }
  const held = watch.stop();
  return { effect, picture: picture.id, draftsPerSecond: dragged.draftsPerSecond, fullMs: median(fulls), held, largest: null, ...(failed ? { failed } : {}) };
}

/**
 * Measures one effect at the largest size the device allows, on the picture the engine has, showing nothing; null
 * when stopped. After a render this big, the GPU spends a while freeing hundreds of megabytes, which held up the page
 * through whatever was measured next by 100–230 ms on Windows (Dec 9). So the sheet measures these after all the drags
 * at the stage size, and each only after an unwatched full render of its own (the last effect's surfaces go meanwhile)
 * and half a second's rest.
 */
export async function measureLargest(engine: Engine, effect: string, picture: SheetPicture, maxSide: number, stopped: () => boolean): Promise<Largest | null> {
  const size = sizeFor(picture, maxSide);
  if (stopped()) return null;
  await fullRender(engine, effect, size, undefined, close);
  await new Promise((resolve) => setTimeout(resolve, 500));
  if (stopped()) return null;
  const watch = watchThread();
  const dragged = await drag(engine, effect, size, 1000, close, stopped);
  const done = await fullRender(engine, effect, size, undefined, close);
  await frame();
  const held = watch.stop(), failed = done.failed || dragged.failed;
  return { size, draftsPerSecond: dragged.draftsPerSecond, fullMs: done.ms, held, ...(failed ? { failed } : {}) };
}

/** A timing against the spec's minimums, each true when met. */
function judge(t: Timing, phone: boolean) {
  return {
    drafts: t.draftsPerSecond >= (phone ? MINIMUMS.draftsPhone : MINIMUMS.draftsComputer),
    full: t.fullMs <= MINIMUMS.fullMs,
    held: Math.max(t.held.frameGapMs, t.held.longTaskMs ?? 0) <= MINIMUMS.heldMs,
  };
}

/** Each measurement against the spec's minimums, at the stage size and at the largest (null until measured). */
export const verdicts = (m: Measured, phone: boolean) => ({ ...judge(m, phone), largest: m.largest ? judge(m.largest, phone) : null });

const ms = (v: number) => (Number.isFinite(v) ? `${Math.round(v)}` : "–");

/** The measurements as a Markdown table, for the ticket's comments. */
export function resultsText(rows: readonly Measured[], about: { readonly device: string; readonly gpu: string; readonly phone: boolean; readonly when: string }): string {
  const lines = [
    `Effects sheet, ${about.when}. ${about.device}. GPU: ${about.gpu}.`,
    `Minimums, at ${STAGE_SIDE} px and at the largest size: drafts ≥ ${about.phone ? MINIMUMS.draftsPhone : MINIMUMS.draftsComputer}/s, full ≤ ${MINIMUMS.fullMs} ms, page held ≤ ${MINIMUMS.heldMs} ms (longest frame gap / longest task). ✗ marks a miss.`,
    "",
    "| Effect | Picture | Drafts/s | Full ms | Held ms (gap / task) | Largest | Drafts/s | Full ms | Held ms (gap / task) |",
    "|---|---|---|---|---|---|---|---|---|",
  ];
  const miss = (ok: boolean) => (ok ? "" : " ✗");
  const task = (h: Held) => (h.longTaskMs === null ? "n/a" : ms(h.longTaskMs));
  const cells = (t: Timing, ok: ReturnType<typeof judge>) => `${t.draftsPerSecond.toFixed(1)}${miss(ok.drafts)} | ${ms(t.fullMs)}${miss(ok.full)} | ${ms(t.held.frameGapMs)} / ${task(t.held)}${miss(ok.held)}`;
  const failure = (message: string) => `|  | ${message} |${"  |".repeat(7)}`;
  for (const m of rows) {
    const v = verdicts(m, about.phone), at = m.largest, size = at ? `${at.size.width}×${at.size.height}` : "";
    lines.push(`| ${m.effect} | ${m.picture} | ${cells(m, v)} | ${at && v.largest ? `${size} | ${cells(at, v.largest)}` : "– | – | – | –"} |`);
    if (m.failed) lines.push(failure(`failed: ${m.failed}`));
    if (at?.failed) lines.push(failure(`failed at ${size}: ${at.failed}`));
  }
  return lines.join("\n");
}
