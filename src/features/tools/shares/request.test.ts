import { describe, expect, it, vi } from "vitest";
import { encodeDesign as encodeBackgrounds } from "../backgrounds/code/link";
import { BACKGROUNDS_FORMAT } from "../backgrounds/format";
import { HOUSE_PRESETS, presetDesign } from "../backgrounds/presets";
import { encodeDesign as encodeEffects } from "../effects/code/link";
import { DEFAULT_MASK, initialDesign, newText } from "../effects/design";
import { EFFECTS_FORMAT } from "../effects/format";
import { MAX_INLINE_CODE_LENGTH, NO_SHARE, shareHeader } from "./header";
import type { OpenShare } from "./open";
import { shareFromHeader, shareFromRequest } from "./request";

// What the proxy hands a short link's page, and what the page takes from it: a link's code rides in the header while
// it is short, and a longer one (an Image Effects design with painted masks or text) is read from the database.

const id = "abcdefghijklmnop";
const live = (tool: "backgrounds" | "effects", code: string): OpenShare => ({ id, tool, code, title: "Folio · After Shader Dial by @raul_d", previewKey: `tools/${tool}/shares/${id}.jpg` });

const folio = encodeBackgrounds({ ...presetDesign(HOUSE_PRESETS[0]), frame: "fill", origin: { preset: HOUSE_PRESETS[0].id, palette: null } });
const small = encodeEffects(initialDesign());
let noise = 3;
const random = () => ((noise = (noise * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const painted = Array.from({ length: 64 * 64 }, () => Math.floor(random() * 16).toString(16)).join("");
const base = initialDesign();
const big = encodeEffects({ ...base, layers: [{ ...base.layers[0], mask: { ...DEFAULT_MASK, kind: "paint", paint: painted } }], texts: [{ ...newText(base), id: "t0", text: "🎨".repeat(200) }] });

describe("a short link's request header", () => {
  it("carries a short code to the page, as Backgrounds' always are", () => {
    expect(folio.length).toBeLessThan(MAX_INLINE_CODE_LENGTH);
    expect(shareFromHeader(shareHeader({ kind: "live", share: live("backgrounds", folio) }), "backgrounds", BACKGROUNDS_FORMAT)).toEqual(live("backgrounds", folio));
    expect(shareFromHeader(shareHeader({ kind: "live", share: live("effects", small) }), "effects", EFFECTS_FORMAT)).toEqual(live("effects", small));
  });

  it("stays under 4 KB with the longest title, and names a long code's link without it", async () => {
    const longest = { ...live("effects", big), title: "ÿ".repeat(300) };
    expect(big.length).toBeGreaterThan(MAX_INLINE_CODE_LENGTH);
    const header = shareHeader({ kind: "live", share: longest });
    expect(header.length).toBeLessThan(4096);
    expect(shareHeader({ kind: "live", share: { ...longest, code: "A".repeat(MAX_INLINE_CODE_LENGTH) } }).length).toBeLessThan(4096);
    expect(shareFromHeader(header, "effects", EFFECTS_FORMAT)).toBeNull();
    const lookUp = vi.fn(async () => ({ kind: "live" as const, share: longest }));
    expect(await shareFromRequest(header, "effects", EFFECTS_FORMAT, lookUp)).toEqual(longest);
    expect(lookUp).toHaveBeenCalledWith("effects", id);
  });

  it("asks the database only for a link the header names without its code", async () => {
    const lookUp = vi.fn(async () => ({ kind: "missing" as const }));
    const inline = shareHeader({ kind: "live", share: live("effects", small) });
    expect(await shareFromRequest(inline, "effects", EFFECTS_FORMAT, lookUp)).toEqual(live("effects", small));
    expect(await shareFromRequest(NO_SHARE, "effects", EFFECTS_FORMAT, lookUp)).toBeNull();
    expect(await shareFromRequest(null, "effects", EFFECTS_FORMAT, lookUp)).toBeNull();
    // a header for another tool's link, or one whose code doesn't read
    expect(await shareFromRequest(inline, "backgrounds", BACKGROUNDS_FORMAT, lookUp)).toBeNull();
    const broken = Buffer.from(JSON.stringify({ id, code: "!!", title: "T", previewKey: `tools/effects/shares/${id}.jpg` })).toString("base64url");
    expect(await shareFromRequest(broken, "effects", EFFECTS_FORMAT, lookUp)).toBeNull();
    expect(lookUp).not.toHaveBeenCalled();
    // the long link gone by the time the page asks
    const named = shareHeader({ kind: "live", share: live("effects", big) });
    expect(await shareFromRequest(named, "effects", EFFECTS_FORMAT, lookUp)).toBeNull();
    expect(lookUp).toHaveBeenCalledOnce();
  });
});
