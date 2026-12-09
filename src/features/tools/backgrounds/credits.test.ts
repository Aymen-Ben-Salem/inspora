import { describe, expect, it } from "vitest";
import { NO_ORIGIN, type Origin, designCredits, leadCredit, settleOrigin } from "./credits";
import { creditLine } from "../credits/credit";
import { archivePalette } from "../color/archive-palettes";
import { DEFAULT_PRESET, presetDesign, workPreset } from "./presets";
import type { Work, Works } from "../credits/works";
import type { BackgroundDesign } from "./renderer/design";

const work = (post: string, title: string, username: string): Work => ({ post, title, creator: { name: username, username }, avatar: null, media: null });
const WORKS: Works = {
  "shader-dial": work("shader-dial", "Shader Dial", "raul_dronca"),
  "7-8": work("7-8", "Shader Credit Card", "raul_dronca"),
  "moving-mountains": work("moving-mountains", "Moving mountains", "nicforey"),
  "voice-model": work("voice-model", "voice model", "studiobakers"),
};

const DIAL = workPreset("shader-dial")!;
const dial = presetDesign(DIAL); // satin, six greens
const fromDial: Origin = { preset: "shader-dial", palette: null };

/** Applies changes one after another, settling the origin after each as the editor does. */
function edit(design: BackgroundDesign, origin: Origin, ...changes: Partial<BackgroundDesign>[]) {
  for (const change of changes) {
    design = { ...design, ...change };
    origin = settleOrigin(design, origin);
  }
  return { design, origin, credits: designCredits(design, origin, WORKS) };
}
const kinds = (credits: { kind: string; post: string }[]) => credits.map((c) => `${c.kind} ${c.post}`);

describe("credits", () => {
  it("credits a work's preset 'After' as it comes, and 'Started from' once changed", () => {
    expect(designCredits(dial, fromDial, WORKS)).toEqual([
      { kind: "After", post: "shader-dial", title: "Shader Dial", creator: { name: "raul_dronca", username: "raul_dronca" }, href: "/posts/shader-dial" },
    ]);
    expect(kinds(edit(dial, fromDial, { size: 1.6 }).credits)).toEqual(["Started from shader-dial"]);
    expect(kinds(edit(dial, fromDial, { size: 1.6 }, { size: dial.size }).credits)).toEqual(["After shader-dial"]);
  });

  it("keeps the credit while the look or the colours are still the work's", () => {
    // other colours, same look
    expect(kinds(edit(dial, fromDial, { colours: ["#000000", "#ffffff"] }).credits)).toEqual(["Started from shader-dial"]);
    // other look, same colours (in another order too)
    expect(kinds(edit(dial, fromDial, { look: "mesh", colours: [...dial.colours].reverse() }).credits)).toEqual(["Started from shader-dial"]);
  });

  it("drops it for good once neither is left: going back to the look doesn't bring it back", () => {
    const gone = edit(dial, fromDial, { look: "mesh" }, { colours: ["#000000", "#ffffff"] });
    expect(gone.origin).toEqual(NO_ORIGIN);
    expect(gone.credits).toEqual([]);
    expect(edit(gone.design, gone.origin, { look: "satin" }, { colours: dial.colours }).credits).toEqual([]);
    // both changed at once (a Remix) drops it too
    expect(edit(dial, fromDial, { look: "mesh", colours: ["#000000", "#ffffff"] }).origin.preset).toBeNull();
  });

  it("credits nothing for a work that isn't public, and nothing for Inspora's own presets", () => {
    expect(designCredits(dial, fromDial, {})).toEqual([]);
    expect(designCredits(presetDesign(DEFAULT_PRESET), { preset: "folio", palette: null }, WORKS)).toEqual([]);
  });

  it("credits the work a look was shaped after whenever the look is used, by name even when the post is gone", () => {
    const contours = edit(dial, fromDial, { look: "contours" });
    expect(kinds(contours.credits)).toEqual(["Started from shader-dial", "Shape after moving-mountains"]);
    const house = { ...presetDesign(DEFAULT_PRESET), look: "ribbons" as const };
    expect(designCredits(house, NO_ORIGIN, WORKS)).toEqual([
      { kind: "Shape after", post: "voice-model", title: "voice model", creator: { name: "studiobakers", username: "studiobakers" }, href: "/posts/voice-model" },
    ]);
    expect(designCredits(house, NO_ORIGIN, {})).toEqual([
      { kind: "Shape after", post: "voice-model", title: "voice model", creator: { name: "Bakers Studio", username: "studiobakers" }, href: null },
    ]);
  });

  it("credits a work once: its own preset on the look shaped after it is 'After', not 'Shape after' as well", () => {
    const mountains = presetDesign(workPreset("moving-mountains")!);
    expect(kinds(designCredits(mountains, { preset: "moving-mountains", palette: null }, WORKS))).toEqual(["After moving-mountains"]);
  });

  it("credits an archive palette while every colour is still one of its own; part of it, as a start", () => {
    const palette = archivePalette("7-8")!;
    const start = edit(presetDesign(DEFAULT_PRESET), { preset: "folio", palette: "7-8" }, { colours: palette.colours });
    expect(kinds(start.credits)).toEqual(["Colours from 7-8"]);
    // the order changed: all of it still
    const turned = edit(start.design, start.origin, { colours: [...palette.colours].reverse() });
    expect(kinds(turned.credits)).toEqual(["Colours from 7-8"]);
    // some removed: still its colours, but only part of them
    const fewer = edit(start.design, start.origin, { colours: [palette.colours[3], palette.colours[0], palette.colours[1]] });
    expect(kinds(fewer.credits)).toEqual(["Colours started from 7-8"]);
    expect(leadCredit(fewer.credits, fewer.design)?.post).toBe("7-8");
    // a colour of the user's own: gone, and not back after an undo-less return
    const own = edit(fewer.design, fewer.origin, { colours: [...fewer.design.colours, "#ff0000"] });
    expect(own.credits).toEqual([]);
    expect(edit(own.design, own.origin, { colours: palette.colours }).credits).toEqual([]);
  });

  it("names one lead credit for a file name, and writes the credits as one line", () => {
    const after = designCredits(dial, fromDial, WORKS);
    expect(leadCredit(after, dial)?.post).toBe("shader-dial");
    const contours = edit(dial, fromDial, { look: "contours" });
    expect(leadCredit(contours.credits, contours.design)?.post).toBe("moving-mountains");
    const changed = edit(dial, fromDial, { size: 1.6 });
    expect(leadCredit(changed.credits, changed.design)?.post).toBe("shader-dial");
    const palette = edit(presetDesign(DEFAULT_PRESET), { preset: null, palette: "7-8" }, { colours: archivePalette("7-8")!.colours });
    expect(leadCredit(palette.credits, palette.design)?.post).toBe("7-8");
    expect(leadCredit([], dial)).toBeNull();
    expect(creditLine(contours.credits)).toBe("Started from Shader Dial by @raul_dronca · Shape after Moving mountains by @nicforey");
  });
});
