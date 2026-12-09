import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { deviceClass, fitWithin, limitsFor, MAX_FILE_BYTES } from "./limits";
import { checkPicture, pictureType, readPictureHeader } from "./picture";

const make = (format: "png" | "jpeg" | "webp" | "gif" | "avif", width: number, height: number, options: Record<string, unknown> = {}) =>
  sharp({ create: { width, height, channels: 3, background: { r: 200, g: 120, b: 40 } } })
    .toFormat(format, options)
    .toBuffer()
    .then((b) => new Uint8Array(b));

const computer = limitsFor("computer");
const handheld = limitsFor("handheld");

describe("a picture's header", () => {
  it("gives each of the five types and its size", async () => {
    for (const [format, options] of [["png", {}], ["jpeg", {}], ["jpeg", { progressive: true }], ["webp", {}], ["webp", { lossless: true }], ["gif", {}], ["avif", {}]] as const) {
      const header = readPictureHeader(await make(format, 301, 157, options));
      expect(header, `${format} ${JSON.stringify(options)}`).toEqual({ type: format, width: 301, height: 157 });
    }
  });

  it("reads WebP's extended header, which carries alpha", async () => {
    const bytes = new Uint8Array(await sharp({ create: { width: 64, height: 40, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0.5 } } }).webp().toBuffer());
    expect(readPictureHeader(bytes)).toEqual({ type: "webp", width: 64, height: 40 });
  });

  it("knows a type by its bytes, never its name, and nothing else passes", () => {
    expect(pictureType(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBeNull();
    expect(pictureType(new Uint8Array([0x42, 0x4d, 0, 0, 0, 0, 0, 0]))).toBeNull(); // BMP
    expect(pictureType(new Uint8Array(0))).toBeNull();
  });
});

describe("checking a picture before it is decoded", () => {
  it("passes a normal picture", async () => {
    expect(checkPicture(await make("jpeg", 2048, 1365), computer)).toBeNull();
    expect(checkPicture(await make("png", 640, 480), handheld)).toBeNull();
  });

  it("refuses a file that isn't a picture we open", () => {
    expect(checkPicture(new TextEncoder().encode("GIF? no, a text file"), computer)?.code).toBe("unsupported");
  });

  it("refuses a broken file: a cut-off header, or a picture with no size", async () => {
    const png = await make("png", 32, 32), jpeg = await make("jpeg", 32, 32);
    expect(checkPicture(png.slice(0, 20), computer)?.code).toBe("broken");
    expect(checkPicture(jpeg.slice(0, 40), computer)?.code).toBe("broken");
    const zero = png.slice();
    zero.set([0, 0, 0, 0], 16); // width 0
    expect(checkPicture(zero, computer)?.code).toBe("broken");
  });

  it("refuses a picture with more pixels than the device can decode, before decoding it", async () => {
    // a real PNG's header told it is 20000 × 20000 (400 megapixels): checked without decoding a byte of it
    const huge = (await make("png", 32, 32)).slice();
    new DataView(huge.buffer).setUint32(16, 20000);
    new DataView(huge.buffer).setUint32(20, 20000);
    expect(checkPicture(huge, computer)?.code).toBe("too-many-pixels");
    // a 64-megapixel photo opens on a computer, not on a phone
    const photo = (await make("jpeg", 64, 64)).slice(), sof = photo.findIndex((v, i) => v === 0xff && photo[i + 1] === 0xc0);
    new DataView(photo.buffer).setUint16(sof + 5, 6000);
    new DataView(photo.buffer).setUint16(sof + 7, 10_667);
    expect(readPictureHeader(photo)).toEqual({ type: "jpeg", width: 10_667, height: 6000 });
    expect(checkPicture(photo, computer)).toBeNull();
    expect(checkPicture(photo, handheld)?.code).toBe("too-many-pixels");
    expect(checkPicture(photo, handheld)?.message).toMatch(/too large for this device/);
  });

  it("refuses a file over 40 MB", () => {
    const big = new Uint8Array(MAX_FILE_BYTES + 1);
    big.set([0xff, 0xd8, 0xff]);
    expect(checkPicture(big, computer)?.code).toBe("file-too-large");
  });
});

describe("device limits", () => {
  it("tells phones and tablets from computers", () => {
    expect(deviceClass({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/146.0", maxTouchPoints: 0 })).toBe("computer");
    expect(deviceClass({ userAgent: "Mozilla/5.0 (Linux; Android 14; SM-A165F) Chrome/146.0 Mobile", maxTouchPoints: 5 })).toBe("handheld");
    expect(deviceClass({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) Safari/604.1", maxTouchPoints: 5 })).toBe("handheld");
    // an iPad says it is a Mac; its touch screen gives it away
    expect(deviceClass({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/18.6 Safari/605.1.15", maxTouchPoints: 5 })).toBe("handheld");
    expect(deviceClass({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/18.6 Safari/605.1.15", maxTouchPoints: 0 })).toBe("computer");
  });

  it("decodes to 8192 a side on computers and 4096 on phones, never past the GPU's own limit", () => {
    expect(computer.maxSide).toBe(8192);
    expect(handheld.maxSide).toBe(4096);
    expect(limitsFor("computer", { maxTexture: 16384, maxRenderbuffer: 16384, maxViewport: [32767, 32767] }).maxSide).toBe(8192);
    expect(limitsFor("computer", { maxTexture: 4096, maxRenderbuffer: 8192, maxViewport: [8192, 8192] }).maxSide).toBe(4096);
  });

  it("scales a size down to fit, never up", () => {
    expect(fitWithin(12000, 9000, 8192)).toEqual({ width: 8192, height: 6144 });
    expect(fitWithin(3000, 4000, 4096)).toEqual({ width: 3000, height: 4000 });
    expect(fitWithin(5000, 1, 4096)).toEqual({ width: 4096, height: 1 });
  });
});
