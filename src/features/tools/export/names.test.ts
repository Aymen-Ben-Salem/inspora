import { describe, expect, it } from "vitest";
import { mediaFileName, textFileName } from "./names";

describe("file names", () => {
  it("names what the design is, its creator and its size", () => {
    expect(mediaFileName({ what: "Night drive", by: null, width: 1920, height: 1080, ext: "png" })).toBe("inspora-night-drive-1920x1080.png");
    expect(mediaFileName({ what: "silk", by: "raul_dronca", width: 3840, height: 2160, ext: "mp4", fps: 30 })).toBe("inspora-silk-by-raul_dronca-3840x2160-30fps.mp4");
    expect(mediaFileName({ what: "folio", by: null, width: 1050, height: 1200, ext: "png", side: "left" })).toBe("inspora-folio-1050x1200-left.png");
  });

  it("ends with a tool's own tag, made safe", () => {
    expect(mediaFileName({ what: "Riso", by: "Zoë", width: 1200, height: 2400, ext: "png", tag: "2 of 3" })).toBe("inspora-riso-by-zoe-1200x2400-2-of-3.png");
    expect(mediaFileName({ what: "Riso", by: null, width: 1080, height: 1350, ext: "jpg", tag: "../Before & after" })).toBe("inspora-riso-1080x1350-before-after.jpg");
    expect(textFileName({ what: "ASCII", by: null, ext: "txt" })).toBe("inspora-ascii.txt");
  });
});
