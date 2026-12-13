import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { designKey, holdSaveForSignIn, keepDraft, openCode, readDraft, restoreCode, savedName, storeCode, takeHeldSave } from "@/components/tools/effects/design-storage";
import { encodeDesign } from "./code/link";
import { type Design, CENTRED, initialDesign, newLayer, newText } from "./design";
import { OPENING_IMAGE } from "./library";
import { WORK_PRESETS } from "./presets";

// the account's saving is a server action, which a test doesn't reach
vi.mock("@/features/tools/designs/actions", () => ({}));

// What Image Effects keeps in this browser beside a design's code: which of your pictures it was made on (here only,
// never in the code), the draft and a save held through sign-in.

function fakeStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    getItem: (key) => items.get(key) ?? null,
    key: (i) => [...items.keys()][i] ?? null,
    removeItem: (key) => void items.delete(key),
    setItem: (key, value) => void items.set(key, String(value)),
  };
}

let local: Storage;
beforeEach(() => {
  local = fakeStorage();
  vi.stubGlobal("localStorage", local);
  vi.stubGlobal("sessionStorage", fakeStorage());
});
afterEach(() => vi.unstubAllGlobals());

const PICTURE_ID = "own-picture-7f3a";
const framing = { x: 0.25, y: -0.5, zoom: 2 };

function onOwnPicture(): Design {
  const base = initialDesign();
  return { ...base, picture: { kind: "own", id: PICTURE_ID }, framing, layers: [newLayer("halftone")], texts: [{ ...newText(initialDesign()), text: "Hello" }] };
}

/** Everything this browser keeps, as one string. */
const everythingKept = () => Array.from({ length: local.length }, (_, i) => `${local.key(i)}=${local.getItem(local.key(i)!)}`).join("\n");

describe("a design made on a picture of yours", () => {
  it("has a code that names no picture and no framing, while this browser remembers both", () => {
    const design = onOwnPicture();
    const code = storeCode(design);
    expect(code).toBe(encodeDesign({ ...design, picture: { kind: "own", id: "someone-else" }, framing: CENTRED }));
    expect(atob(code.replace(/-/g, "+").replace(/_/g, "/"))).not.toContain(PICTURE_ID);
    expect(restoreCode(code)).toMatchObject({ picture: { kind: "own", id: PICTURE_ID }, framing });
  });

  it("opens with no picture of yours in a browser that never saw it", () => {
    const code = encodeDesign(onOwnPicture());
    expect(restoreCode(code)).toMatchObject({ picture: { kind: "own", id: "" }, framing: CENTRED });
    // a link opens it on the opening picture, saying it was made on someone's own
    expect(openCode(code)).toMatchObject({ design: { picture: { kind: "library", id: OPENING_IMAGE } }, own: true });
  });

  it("keeps its picture note from going over the limit, newest first", () => {
    for (let i = 0; i < 320; i++) storeCode({ ...onOwnPicture(), texts: [{ ...newText(initialDesign()), text: `n${i}` }] });
    const notes = JSON.parse(local.getItem("inspora.effects.picture-notes.v1")!) as unknown[];
    expect(notes).toHaveLength(300);
    const newest = encodeDesign({ ...onOwnPicture(), texts: [{ ...newText(initialDesign()), text: "n319" }] });
    const oldest = encodeDesign({ ...onOwnPicture(), texts: [{ ...newText(initialDesign()), text: "n0" }] });
    expect(restoreCode(newest)?.picture).toEqual({ kind: "own", id: PICTURE_ID });
    expect(restoreCode(oldest)?.picture).toEqual({ kind: "own", id: "" });
  });

  it("ignores picture notes that aren't well formed", () => {
    const code = storeCode(onOwnPicture());
    const [[name]] = JSON.parse(local.getItem("inspora.effects.picture-notes.v1")!) as [string][];
    local.setItem("inspora.effects.picture-notes.v1", JSON.stringify([[name, "<script>", framing]]));
    expect(restoreCode(code)?.picture).toEqual({ kind: "own", id: "" });
    local.setItem("inspora.effects.picture-notes.v1", "not json");
    expect(restoreCode(code)?.picture).toEqual({ kind: "own", id: "" });
  });
});

describe("the draft", () => {
  it("comes back on your picture while this browser still has it, and on the opening picture once it's gone", () => {
    keepDraft(onOwnPicture());
    expect(readDraft([PICTURE_ID])).toMatchObject({ design: { picture: { kind: "own", id: PICTURE_ID }, framing }, lost: false });
    expect(readDraft([])).toMatchObject({ design: { picture: { kind: "library", id: OPENING_IMAGE }, framing: CENTRED }, lost: true });
  });

  it("keeps a design on a library picture as it was", () => {
    const design = { ...initialDesign(), framing, layers: [newLayer("barrier")] };
    keepDraft(design);
    const read = readDraft([]);
    expect(read?.lost).toBe(false);
    expect(read && encodeDesign(read.design)).toBe(encodeDesign(design));
  });

  it("reads the old JSON draft once, then replaces it", () => {
    const old = { ...initialDesign(), layers: [newLayer("halftone")] };
    local.setItem("inspora.effects.draft.v1", JSON.stringify(old));
    expect(readDraft([]) && encodeDesign(readDraft([])!.design)).toBe(encodeDesign(old));
    keepDraft(old);
    expect(local.getItem("inspora.effects.draft.v1")).toBeNull();
  });

  it("is nothing when unreadable", () => {
    local.setItem("inspora.effects.draft.v2", JSON.stringify({ code: "@@@" }));
    expect(readDraft([])).toBeNull();
    local.setItem("inspora.effects.draft.v2", "{");
    expect(readDraft([])).toBeNull();
  });
});

describe("a save held through sign-in", () => {
  it("is taken once, with its picture of yours", () => {
    holdSaveForSignIn(onOwnPicture());
    expect(takeHeldSave()).toMatchObject({ picture: { kind: "own", id: PICTURE_ID }, framing });
    expect(takeHeldSave()).toBeNull();
  });

  it("is forgotten after half an hour", () => {
    vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    holdSaveForSignIn(onOwnPicture());
    vi.spyOn(Date, "now").mockReturnValue(1_000_000 + 31 * 60 * 1000);
    expect(takeHeldSave()).toBeNull();
    vi.restoreAllMocks();
  });
});

describe("saved designs", () => {
  it("match by what they draw, not their picture, framing, ids or credits", () => {
    const preset = WORK_PRESETS[0];
    const a = onOwnPicture();
    const b: Design = { ...a, picture: { kind: "library", id: OPENING_IMAGE }, framing: CENTRED, layers: a.layers.map((l) => ({ ...l, id: "other", preset: preset.post })) };
    expect(designKey(b)).toBe(designKey(a));
    expect(designKey({ ...a, texts: [] })).not.toBe(designKey(a));
  });

  it("are named after their top layer, numbered when the name is taken", () => {
    const design = { ...initialDesign(), layers: [newLayer("barrier"), newLayer("halftone")] };
    expect(savedName(design, [])).toBe("Halftone");
    expect(savedName(design, [{ name: "Halftone" }, { name: "Halftone 2" }])).toBe("Halftone 3");
    expect(savedName({ layers: [] }, [])).toBe("No effect");
  });

  it("keep nothing about your picture outside this browser's own notes", () => {
    const code = storeCode(onOwnPicture());
    expect(code).not.toContain(PICTURE_ID);
    // the only place the picture's id is kept is the note in this browser
    expect(everythingKept().split("\n").filter((line) => line.includes(PICTURE_ID)).map((line) => line.split("=")[0])).toEqual(["inspora.effects.picture-notes.v1"]);
  });
});
