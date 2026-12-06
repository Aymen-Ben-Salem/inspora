// Types for gifenc 1.0.3 (MIT, Matt DesLauriers), which ships none: only the parts the GIF export uses.
declare module "gifenc" {
  export type GifPalette = number[][];

  export function quantize(
    rgba: Uint8Array | Uint8ClampedArray,
    maxColors: number,
    options?: { format?: "rgb565" | "rgb444" | "rgba4444"; oneBitAlpha?: boolean | number; clearAlpha?: boolean; useSqrt?: boolean },
  ): GifPalette;

  export type GifStream = {
    writeByte(byte: number): void;
    writeBytes(bytes: ArrayLike<number>, offset?: number, length?: number): void;
    writeBytesView(bytes: Uint8Array, offset?: number, length?: number): void;
  };

  export type GifEncoder = {
    /** Writes one frame of palette indices; the first frame's palette becomes the global one. Delay in ms. */
    writeFrame(
      index: Uint8Array,
      width: number,
      height: number,
      options?: { palette?: GifPalette; delay?: number; repeat?: number; colorDepth?: number; transparent?: boolean; transparentIndex?: number; dispose?: number; first?: boolean },
    ): void;
    finish(): void;
    bytes(): Uint8Array;
    bytesView(): Uint8Array;
    readonly stream: GifStream;
  };

  export function GIFEncoder(options?: { initialCapacity?: number; auto?: boolean }): GifEncoder;
}
