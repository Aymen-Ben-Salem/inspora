/** Text as a search compares it: without accents, and in lower case. */
export const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** A search's words, folded; a match has every one. */
export const searchWords = (query: string) => fold(query).split(/\s+/).filter(Boolean);
