import type { ToolsLimits } from "../access";
import type { Works } from "../credits/works";
import type { ToolsData } from "../db";
import type { DesignFormats } from "../designs/format";
import { designSettings } from "../designs/settings";
import { isToolSlug } from "../list";
import { shareId } from "./ids";
import { sharePreviewJpeg } from "./image";
import { MAX_SHARE_IMAGE_BYTES } from "./limits";
import { sharePath, sharePreviewKey } from "./open";
import { findShare, liveShare, recordShare, shareAllowance } from "./repository";
import { fitTitle } from "./title";

// Short links: made by signed-in accounts from the editor, opened by anyone. A link shows only what the tool wrote:
// the design's settings (read by the tool's format), the title the tool writes from the design and the catalog,
// and the preview picture the server encoded. Each is stored once under its hash and never changed.

export type ShareDeps = {
  data: ToolsData;
  /** Each tool's design format (the tools' registry, formats.ts); a tool without one has no short links. */
  formats: DesignFormats;
  /** The credited works that are public now, from the catalog. */
  works: (posts: string[]) => Promise<Works>;
  /** Stores a preview at its key, once: a key always holds the same picture. */
  storePreview: (key: string, jpeg: Uint8Array) => Promise<void>;
  removePreview: (key: string) => Promise<void>;
};

/** A signed-in account allowed to make short links, with its limits (access.ts decides both). */
export type ShareAccount = { userId: string; limits: ToolsLimits };

export type ShareFailure = "signed-out" | "invalid" | "limited" | "taken-down" | "unavailable";
export type ShareResult = { ok: true; id: string; path: string } | { ok: false; reason: ShareFailure };

const FIELDS = ["tool", "code", "image"] as const;

/**
 * Makes the short link for a design. The form holds exactly `tool`, `code` (the design's link code) and `image` (the
 * 1200×630 JPEG preview); anything more, such as a title of the sender's own, is refused. The same design and picture
 * shared again is the same link and counts nothing; an account past its limit gets no new link until it eases.
 */
export async function createShare(deps: ShareDeps, account: ShareAccount, form: unknown): Promise<ShareResult> {
  const invalid = { ok: false, reason: "invalid" } as const;
  if (!(form instanceof FormData)) return invalid;
  const keys = [...form.keys()];
  if (keys.length !== FIELDS.length || FIELDS.some((field) => form.getAll(field).length !== 1)) return invalid;
  const tool = form.get("tool");
  const code = form.get("code");
  const image = form.get("image");
  if (!isToolSlug(tool) || typeof code !== "string" || !(image instanceof Blob) || image.size > MAX_SHARE_IMAGE_BYTES) return invalid;
  const format = deps.formats(tool);
  const read = format && designSettings(format, code);
  if (!read) return invalid;
  const { settings, design } = read;

  const now = deps.data.now?.() ?? new Date();
  // The person is waiting with the link half-copied: the credits load while the allowance is checked. The preview is
  // decoded and encoded, the costly part, only for an account still within its limits.
  const allowance = deps.data.read((db) => shareAllowance(db, account.userId, account.limits.shareLinks, now));
  const [allowed, jpeg, works] = await Promise.all([
    allowance,
    allowance.then((ok) => (ok ? image.arrayBuffer().then((bytes) => sharePreviewJpeg(new Uint8Array(bytes))) : null)),
    deps.works([...design.credited]),
  ]);
  if (!allowed) return { ok: false, reason: "limited" };
  if (!jpeg) return invalid;
  const title = fitTitle(design.title(works));
  if (!title) return invalid;
  const id = shareId({ tool, code: settings.code, title, image: jpeg });

  const known = await deps.data.read((db) => findShare(db, id));
  if (known) return liveShare(known) ? { ok: true, id, path: sharePath(tool, id) } : { ok: false, reason: "taken-down" };

  const previewKey = sharePreviewKey(tool, id);
  await deps.storePreview(previewKey, jpeg);
  const outcome = await deps.data.write((tx) => recordShare(tx, { id, tool, settings, title, previewKey, createdBy: account.userId }, account.limits.shareLinks, now));
  if (outcome.kind === "created" || outcome.kind === "existing") return { ok: true, id, path: sharePath(tool, id) };
  // Taken down while this was being made: its id stays a tombstone, so its picture can go at once. (A link refused
  // for the limit in a race keeps its picture: another account may be recording the same link this moment.)
  if (outcome.kind === "taken-down") await deps.removePreview(previewKey);
  return { ok: false, reason: outcome.kind };
}
