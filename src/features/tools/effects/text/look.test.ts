import { describe, expect, it } from "vitest";
import { clampText, type TextBlock } from "../design";
import { hasEffects, LOOK_DEFAULTS, LOOK_RANGES, lookCss, readLook, rgba } from "./look";
import { readTexts } from "./words";

// A block's look: capitals and the four effects round its letters, read and bounded wherever a design is read, and
// drawn by the page with CSS where the engine can't run.

describe("readLook", () => {
  it("gives a design from before the effects every effect off, at its defaults", () => {
    expect(readLook({})).toEqual(LOOK_DEFAULTS);
    expect(hasEffects(readLook({}))).toBe(false);
    const [old] = readTexts([{ id: "t1", text: "Hi" }]);
    expect(old).toMatchObject(LOOK_DEFAULTS);
  });

  it("keeps what is in bounds and holds the rest to them", () => {
    const look = readLook({
      upper: true,
      shadow: { on: true, x: 9, y: -9, blur: -1, colour: "#AABBCC", opacity: 2 },
      glow: { on: true, size: 0.5, strength: 0.25, colour: "#123456" },
      outline: { on: true, width: 1, colour: "red" },
      background: { on: true, padding: Number.NaN, radius: 0.5, colour: "#000000", opacity: 0.4 },
    });
    expect(look.upper).toBe(true);
    expect(look.shadow).toEqual({ on: true, x: LOOK_RANGES.shadow.x.max, y: LOOK_RANGES.shadow.y.min, blur: 0, colour: "#aabbcc", opacity: 1 });
    expect(look.glow).toEqual({ on: true, size: 0.5, strength: 0.25, colour: "#123456" });
    // a colour that isn't #rrggbb takes the default: it reaches CSS where the page draws the block
    expect(look.outline).toEqual({ on: true, width: LOOK_RANGES.outline.width.max, colour: LOOK_DEFAULTS.outline.colour });
    expect(look.background).toEqual({ on: true, padding: LOOK_DEFAULTS.background.padding, radius: 0.5, colour: "#000000", opacity: 0.4 });
  });

  it("switches an effect on only for true, and reads anything else in its place as empty", () => {
    expect(readLook({ shadow: { on: "yes" }, glow: 1, outline: null, background: [1, 2], upper: "true" })).toEqual(LOOK_DEFAULTS);
  });

  it("is what clampText holds a block's look to", () => {
    const block = readTexts([{ id: "t1", text: "Hi" }])[0];
    const wild = { ...block, glow: { ...block.glow, size: 5, colour: "url(x)" } } as TextBlock;
    expect(clampText(wild).glow).toEqual({ ...block.glow, size: LOOK_RANGES.glow.size.max, colour: LOOK_DEFAULTS.glow.colour });
  });
});

describe("rgba", () => {
  it("writes a colour at an opacity", () => {
    expect(rgba("#ff8000", 0.5)).toBe("rgba(255, 128, 0, 0.5)");
    expect(rgba("#000000", 1)).toBe("rgba(0, 0, 0, 1)");
  });
});

describe("lookCss", () => {
  it("draws nothing extra for a plain block", () => {
    expect(lookCss(LOOK_DEFAULTS, 40)).toEqual({ box: {}, words: {} });
  });

  it("sizes each effect by the type's size, as the engine does", () => {
    const { box, words } = lookCss(
      {
        upper: true,
        shadow: { on: true, x: 0.1, y: 0.2, blur: 0.25, colour: "#000000", opacity: 0.5 },
        glow: { on: true, size: 0.3, strength: 1, colour: "#ffffff" },
        outline: { on: true, width: 0.05, colour: "#ff0000" },
        background: LOOK_DEFAULTS.background,
      },
      40,
    );
    expect(box).toEqual({ textTransform: "uppercase" });
    expect(words.textShadow).toBe("0 0 12px rgba(255, 255, 255, 1), 0 0 4px rgba(255, 255, 255, 1), 4px 8px 10px rgba(0, 0, 0, 0.5)");
    expect(words.WebkitTextStroke).toBe("4px #ff0000");
    expect(words.paintOrder).toBe("stroke fill");
  });

  it("puts the shadow on the background when there is one, each line its own", () => {
    const { words } = lookCss({ ...LOOK_DEFAULTS, shadow: { ...LOOK_DEFAULTS.shadow, on: true }, background: { ...LOOK_DEFAULTS.background, on: true } }, 10);
    expect(words.textShadow).toBeUndefined();
    expect(words.boxShadow).toBe("0px 0.6px 1.2px rgba(0, 0, 0, 0.5)");
    expect(words).toMatchObject({ display: "inline", backgroundColor: "rgba(0, 0, 0, 1)", padding: "3px", borderRadius: "1.5px", boxDecorationBreak: "clone" });
  });
});
