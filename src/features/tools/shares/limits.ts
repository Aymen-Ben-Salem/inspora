// A short link's preview picture, as the editor draws it and the server takes it: what X, WhatsApp and Slack show.

export const SHARE_IMAGE = { width: 1200, height: 630 } as const;

/** The largest preview accepted, and the most the server's own encoding may come to. */
export const MAX_SHARE_IMAGE_BYTES = 300 * 1024;
