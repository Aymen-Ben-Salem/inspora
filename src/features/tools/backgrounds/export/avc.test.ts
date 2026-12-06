import { describe, expect, it } from "vitest";
import { nalUnits, readAvcC, soundAvcC, writeAvcC } from "./avc";

const bytes = (hex: string) => new Uint8Array(hex.match(/../g)!.map((b) => parseInt(b, 16)));
const hexOf = (data: Uint8Array) => [...data].map((b) => b.toString(16).padStart(2, "0")).join("");
/** A length-prefixed sample from NAL units. */
const sample = (...units: string[]) => bytes(units.map((u) => (u.length / 2).toString(16).padStart(8, "0") + u).join(""));

// Firefox 157's H.264 encoder on Windows, Constrained Baseline at 1080p: its record, and its first keyframe's sets.
const SPS = "6742c02895b01e0089f9610000030001000003003c0da08846e0";
const PPS = "68ca8f20";
const FIREFOX_RECORD = "0142c0280301001b676742c02895b01e0089f9610000030001000003003c0da08846e00100056868ca8f20";
const FIREFOX_KEYFRAME = sample("0910", SPS, PPS, "06052f02f86150fc", "6588804bfffff0f4");
const SOUND = `0142c028ffe1001a${SPS}010004${PPS}`;

describe("H.264 records", () => {
  it("reads a sample's NAL units", () => {
    expect(nalUnits(FIREFOX_KEYFRAME).map((u) => u[0] & 0x1f)).toEqual([9, 7, 8, 6, 5]);
    expect(nalUnits(bytes("0000000a6588"))).toEqual([]); // cut short
  });

  it("rebuilds Firefox's record, whose sets start with their header byte twice, from its keyframe", () => {
    const record = readAvcC(bytes(FIREFOX_RECORD))!;
    expect(hexOf(record.sps[0])).toBe(`67${SPS}`);
    expect(hexOf(soundAvcC(bytes(FIREFOX_RECORD), FIREFOX_KEYFRAME))).toBe(SOUND);
  });

  it("mends the doubled bytes when the keyframe carries no sets", () => {
    expect(hexOf(soundAvcC(bytes(FIREFOX_RECORD), sample("6588804bfffff0f4")))).toBe(SOUND);
  });

  it("keeps a sound record as it is", () => {
    const sound = bytes(SOUND);
    expect(soundAvcC(sound, FIREFOX_KEYFRAME)).toBe(sound);
    const high = writeAvcC([bytes("67640028ac2cac0780227e58")], [bytes("68ce3c30")], 4, bytes("fdf8f800"));
    expect(hexOf(high.subarray(0, 6))).toBe("01640028ffe1");
    expect(soundAvcC(high, FIREFOX_KEYFRAME)).toBe(high);
    expect(hexOf(readAvcC(high)!.rest)).toBe("fdf8f800");
  });

  it("leaves what it can't read or mend alone", () => {
    const junk = bytes("ffffffff");
    expect(readAvcC(junk)).toBeNull();
    expect(soundAvcC(junk, sample("6588"))).toBe(junk);
  });
});
