// What an embed address asks for: /tools/backgrounds/embed#<code>, with its options in the query (?dpr=1&still) or
// after the code in the hash (#<code>?dpr=1, #<code>&still), since people add options at the end of a link.

export type EmbedRequest = {
  /** The design's long-link code, or null for none (the default design then). */
  code: string | null;
  /** `still`: one frame, never moving. */
  still: boolean;
  /** `dpr`: the sharpest it draws, 0.5..2 device pixels per CSS pixel; undefined for the usual cap. */
  maxDpr: number | undefined;
  /** `at`: where in the loop it starts (and a still stops), 0..1; undefined for the loop's start. */
  at: number | undefined;
};

/** The options an embed address can carry, as written: `still`, `dpr` and `at`. */
export type EmbedOptions = { still?: boolean; dpr?: number; at?: number };

const OFF = /^(0|false|no|off)$/i;

/** Reads an embed address's hash and query. Anything unreadable is left at its default. */
export function embedRequest(hash: string, search: string): EmbedRequest {
  // a repeated hash (#a#b) means the last one
  const last = hash.split("#").pop() ?? "";
  const cut = last.search(/[?&]/);
  const code = (cut >= 0 ? last.slice(0, cut) : last).trim();
  const params = new URLSearchParams(search.replace(/^\?/, ""));
  if (cut >= 0) new URLSearchParams(last.slice(cut + 1)).forEach((value, key) => params.set(key, value));

  const still = params.has("still") && !OFF.test(params.get("still") ?? "");
  const dpr = Number(params.get("dpr"));
  const maxDpr = params.has("dpr") && Number.isFinite(dpr) && dpr > 0 ? Math.min(2, Math.max(0.5, dpr)) : undefined;
  const at = Number(params.get("at"));
  return {
    code: code || null,
    still,
    maxDpr,
    at: params.has("at") && params.get("at") !== "" && Number.isFinite(at) ? ((at % 1) + 1) % 1 : undefined,
  };
}

/** The query an embed address carries for these options: "" for none, else "?still&dpr=1&at=0.25". */
export function embedQuery(options: EmbedOptions): string {
  const parts: string[] = [];
  if (options.still) parts.push("still");
  if (options.dpr !== undefined) parts.push(`dpr=${options.dpr}`);
  if (options.at !== undefined && options.at > 0) parts.push(`at=${Math.round(options.at * 1000) / 1000}`);
  return parts.length ? `?${parts.join("&")}` : "";
}
