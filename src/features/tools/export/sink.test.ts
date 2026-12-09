import { describe, expect, it } from "vitest";
import { ByteSink } from "./sink";

describe("a muxer's file", () => {
  it("joins pieces written in order, fills a gap, and takes writes back over earlier bytes", () => {
    const sink = new ByteSink();
    sink.write(new Uint8Array([1, 2, 3]), 0);
    sink.write(new Uint8Array([4, 5]), 3);
    sink.write(new Uint8Array([9]), 7); // a gap of two
    expect([...sink.bytes()]).toEqual([1, 2, 3, 4, 5, 0, 0, 9]);
    sink.write(new Uint8Array([7, 7, 7]), 2); // across two pieces
    expect([...sink.bytes()]).toEqual([1, 2, 7, 7, 7, 0, 0, 9]);
    sink.write(new Uint8Array([6, 6, 6]), 7); // back over the end and past it
    expect([...sink.bytes()]).toEqual([1, 2, 7, 7, 7, 0, 0, 6, 6, 6]);
    expect(sink.size).toBe(10);
  });

  it("makes a blob of the whole file", async () => {
    const sink = new ByteSink();
    sink.write(new Uint8Array([0, 0, 0, 0]), 0);
    sink.write(new Uint8Array([5, 6]), 4);
    sink.write(new Uint8Array([1, 2]), 1);
    const blob = sink.blob("video/mp4");
    expect(blob.type).toBe("video/mp4");
    expect([...new Uint8Array(await blob.arrayBuffer())]).toEqual([0, 1, 2, 0, 5, 6]);
  });
});
