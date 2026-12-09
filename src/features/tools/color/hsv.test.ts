import { expect, it } from "vitest";
import { hexToHsv, hsvToHex } from "./hsv";

it("places a colour in the picker and gives it back unchanged", () => {
  expect(hexToHsv("#ff0000")).toEqual([0, 1, 1]);
  expect(hexToHsv("#0000ff")).toEqual([240, 1, 1]);
  for (const hex of ["#d9d4cb", "#11356f", "#ff3d8b", "#05060d", "#e8a93c", "#ffffff", "#000000", "#808080"]) expect(hsvToHex(hexToHsv(hex))).toBe(hex);
});

it("keeps the hue strip where it was for a grey", () => {
  expect(hexToHsv("#808080", 200)).toEqual([200, 0, 128 / 255]);
  expect(hexToHsv("#ffffff", 37)[0]).toBe(37);
});
