// The small readers a design is read back with, wherever it comes from (stored.ts, text/words.ts): an object, a
// number in bounds, an id.

export type Unknown = Record<string, unknown>;
export const isObject = (value: unknown): value is Unknown => typeof value === "object" && value !== null && !Array.isArray(value);
/** A finite number held within min and max, or the fallback. */
export const num = (value: unknown, min: number, max: number, fallback: number) => (typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback);
/** A layer's or a text block's id. */
export const ID = /^[a-z0-9-]{1,40}$/i;
