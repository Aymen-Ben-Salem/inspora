import { CENTRED, type Layer, newLayer } from "../design";
import type { Engine } from "../engine";
import type { Size } from "../engine/effect";
import type { RenderJob, RenderResult } from "../engine/protocol";
import { effectById } from "../table";

// The effects sheet (/tools/effects/dev, Preview only): every effect the engine has, at its defaults on two library
// pictures, and the measurements the spec asks of each (decision "Performance"): drafts a second while a slider is
// dragged, the full picture after letting go, the largest size the device allows, and how long the page's thread
// was held up meanwhile.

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

/** One render at the largest size the device allows. */
export type Largest = { readonly size: Size; readonly ms: number; readonly held: Held; readonly failed?: string };

export type Measured = {
  readonly effect: string;
  readonly picture: string;
  /** Drafts shown a second while the drag slider moves every frame. */
  readonly draftsPerSecond: number;
  /** Request to frame shown, at the stage size, the drag slider at five places: the median. */
  readonly fullMs: number;
  readonly held: Held;
  /** Null until measured: the sheet draws the largest sizes after every effect's drag (see measureLargest). */
  readonly largest: Largest | null;
  readonly failed?: string;
};

type Show = (result: Extract<RenderResult, { status: "done" }>) => void;
type SheetPicture = { readonly id: string; readonly w: number; readonly h: number };

/**
 * Measures dragging one effect's slider and letting go, on the picture the engine has (`picture`, its file size),
 * showing each frame it draws.
 */
export async function measureEditing(engine: Engine, effect: string, picture: SheetPicture, show: Show, stopped: () => boolean): Promise<Measured> {
  const stage = sizeFor(picture, STAGE_SIDE);
  const watch = watchThread();
  // a drag: a draft asked for every frame, the slider a step further each time; the engine draws the newest
  let shown = 0, failed = "";
  const drags: Promise<void>[] = [];
  const started = performance.now();
  for (let i = 0; performance.now() - started < 1500 && !stopped(); i++) {
    const t = (i % 60) / 59, back = Math.floor(i / 60) % 2 ? 1 - t : t;
    drags.push(engine.render(jobFor([unseen(layerAt(effect, back))], stage, "draft")).then((r) => {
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
  await Promise.all(drags);
  const draftsPerSecond = (shown * 1000) / (performance.now() - started);
  // letting go: a full render at five places along the slider
  const fulls: number[] = [];
  for (const t of [0.1, 0.3, 0.5, 0.7, 0.9]) {
    if (stopped()) break;
    const t0 = performance.now(), r = await engine.render(jobFor([unseen(layerAt(effect, t))], stage, "full"));
    if (r.status === "done") {
      show(r);
      fulls.push(performance.now() - t0);
    } else if (r.status === "failed") {
      failed = r.message;
      r.still?.close();
    }
    await frame();
  }
  const held = watch.stop();
  return { effect, picture: picture.id, draftsPerSecond, fullMs: median(fulls), held, largest: null, ...(failed ? { failed } : {}) };
}

/**
 * One render of the effect at the largest size the device allows, watched on its own; null when stopped. The sheet
 * draws these after every drag: the GPU spends a while after one freeing hundreds of megabytes, which held up the
 * page through the next effect's drag by 100–200 ms on Windows (Dec 9) and is no part of that effect's speed.
 */
export async function measureLargest(engine: Engine, effect: string, picture: SheetPicture, maxSide: number, stopped: () => boolean): Promise<Largest | null> {
  if (stopped()) return null;
  const size = sizeFor(picture, maxSide), watch = watchThread(), t0 = performance.now();
  const r = await engine.render(jobFor([unseen(layerAt(effect))], size, "full"));
  const ms = performance.now() - t0;
  await frame();
  const held = watch.stop();
  if (r.status === "done") r.bitmap.close();
  else if (r.status === "failed") r.still?.close();
  return { size, ms: r.status === "done" ? ms : Number.NaN, held, ...(r.status === "failed" ? { failed: r.message } : {}) };
}

/** Each measurement against the spec's minimums: true met, false missed, null not measured yet. */
export function verdicts(m: Measured, phone: boolean) {
  const held = (h: Held) => Math.max(h.frameGapMs, h.longTaskMs ?? 0);
  return {
    drafts: m.draftsPerSecond >= (phone ? MINIMUMS.draftsPhone : MINIMUMS.draftsComputer),
    full: m.fullMs <= MINIMUMS.fullMs,
    held: held(m.held) <= MINIMUMS.heldMs,
    largestHeld: m.largest ? held(m.largest.held) <= MINIMUMS.heldMs : null,
  };
}

const ms = (v: number) => (Number.isFinite(v) ? `${Math.round(v)}` : "–");

/** The measurements as a Markdown table, for the ticket's comments. */
export function resultsText(rows: readonly Measured[], about: { readonly device: string; readonly gpu: string; readonly phone: boolean; readonly when: string }): string {
  const lines = [
    `Effects sheet, ${about.when}. ${about.device}. GPU: ${about.gpu}.`,
    `Minimums: drafts ≥ ${about.phone ? MINIMUMS.draftsPhone : MINIMUMS.draftsComputer}/s, full ≤ ${MINIMUMS.fullMs} ms at ${STAGE_SIDE} px, page held ≤ ${MINIMUMS.heldMs} ms (longest frame gap / longest task). ✗ marks a miss.`,
    "",
    "| Effect | Picture | Drafts/s | Full ms | Held ms (gap / task) | Largest | Largest ms | Held ms (gap / task) |",
    "|---|---|---|---|---|---|---|---|",
  ];
  for (const m of rows) {
    const v = verdicts(m, about.phone), x = (ok: boolean | null) => (ok === false ? " ✗" : "");
    const task = (h: Held) => (h.longTaskMs === null ? "n/a" : ms(h.longTaskMs));
    const big = m.largest;
    const largest = big ? `${big.size.width}×${big.size.height} | ${big.failed ? `failed: ${big.failed}` : ms(big.ms)} | ${ms(big.held.frameGapMs)} / ${task(big.held)}${x(v.largestHeld)}` : "– | – | –";
    lines.push(`| ${m.effect} | ${m.picture} | ${m.draftsPerSecond.toFixed(1)}${x(v.drafts)} | ${ms(m.fullMs)}${x(v.full)} | ${ms(m.held.frameGapMs)} / ${task(m.held)}${x(v.held)} | ${largest} |`);
    if (m.failed) lines.push(`|  | failed: ${m.failed} |  |  |  |  |  |  |`);
  }
  return lines.join("\n");
}
