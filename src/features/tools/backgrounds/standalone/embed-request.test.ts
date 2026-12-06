import { describe, expect, it } from "vitest";
import { embedQuery, embedRequest } from "./embed-request";

describe("an embed address", () => {
  it("carries the design's code in its hash", () => {
    expect(embedRequest("#AbC_d-1", "")).toEqual({ code: "AbC_d-1", still: false, maxDpr: undefined, at: undefined });
    expect(embedRequest("", "").code).toBeNull();
    expect(embedRequest("#", "").code).toBeNull();
  });

  it("reads its options from the query, or after the code in the hash", () => {
    expect(embedRequest("#AbC", "?still&dpr=1&at=0.25")).toEqual({ code: "AbC", still: true, maxDpr: 1, at: 0.25 });
    expect(embedRequest("#AbC?dpr=1", "")).toMatchObject({ code: "AbC", maxDpr: 1 });
    expect(embedRequest("#AbC&still", "")).toMatchObject({ code: "AbC", still: true });
    // the hash's say wins over the query's
    expect(embedRequest("#AbC?still=0", "?still")).toMatchObject({ still: false });
  });

  it("takes the last hash when a link has two", () => {
    expect(embedRequest("#Old#New", "").code).toBe("New");
  });

  it("keeps what it can't read at the defaults, and bounds what it can", () => {
    expect(embedRequest("#AbC", "?dpr=abc&at=x")).toMatchObject({ maxDpr: undefined, at: undefined });
    expect(embedRequest("#AbC", "?dpr=9")).toMatchObject({ maxDpr: 2 });
    expect(embedRequest("#AbC", "?dpr=0.1")).toMatchObject({ maxDpr: 0.5 });
    expect(embedRequest("#AbC", "?dpr=-1")).toMatchObject({ maxDpr: undefined });
    expect(embedRequest("#AbC", "?at=1.25")).toMatchObject({ at: 0.25 });
    expect(embedRequest("#AbC", "?at=-0.25")).toMatchObject({ at: 0.75 });
    expect(embedRequest("#AbC", "?still=no")).toMatchObject({ still: false });
    expect(embedRequest("#AbC", "?still=yes")).toMatchObject({ still: true });
  });

  it("is written with only the options asked for", () => {
    expect(embedQuery({})).toBe("");
    expect(embedQuery({ still: true, dpr: 1, at: 0.12345 })).toBe("?still&dpr=1&at=0.123");
    expect(embedQuery({ still: false, at: 0 })).toBe("");
    expect(embedRequest("#x", embedQuery({ still: true, dpr: 1, at: 0.5 }))).toEqual({ code: "x", still: true, maxDpr: 1, at: 0.5 });
  });
});
