import "server-only";

import { createHash, randomUUID } from "node:crypto";

import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

import type { MediaUploadKind } from "@/features/admin/media-upload";
import type { ManagedMediaAsset } from "@/storage/types";
import { createR2Client } from "./r2-client";
import { prepareCreatorAvatar } from "@/features/creators/avatar-processing";
import { CreatorAvatarError, MAX_CREATOR_AVATAR_BYTES } from "@/features/creators/avatar-policy";
import {
  assertDataOperationEnvironment,
  runtimeDataEnvironmentFromValues,
} from "../../scripts/lib/environment-fingerprint";

const CACHE_CONTROL = "public, max-age=31536000, immutable";
const UPLOAD_EXPIRES_SECONDS = 10 * 60;
const PREFIXES: Record<MediaUploadKind, string> = {
  "post-media": "posts",
  "logo-media": "logos",
  "website-recording": "websites",
  "website-poster": "websites",
  "website-favicon": "websites",
  "creator-avatar": "creators",
  "sponsor-media": "sponsors",
  "sponsor-icon": "sponsors",
  "sponsor-wordmark": "sponsors",
};
const EXTENSIONS: Record<string, string> = {
  "image/avif": "avif",
  "image/gif": "gif",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
};

type R2Configuration = {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  publicBaseUrl: string;
};

export class R2StorageConfigurationError extends Error {
  constructor() {
    super("Cloudflare R2 media storage is not configured.");
    this.name = "R2StorageConfigurationError";
  }
}

function requireConfiguration(): R2Configuration {
  const accountId = process.env.R2_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  const bucket = process.env.R2_BUCKET_NAME;
  const publicBaseUrl = process.env.R2_PUBLIC_BASE_URL?.replace(/\/+$/, "");

  if (!accountId || !accessKeyId || !secretAccessKey || !bucket || !publicBaseUrl) {
    throw new R2StorageConfigurationError();
  }

  try {
    const url = new URL(publicBaseUrl);
    if (url.protocol !== "https:" || url.search || url.hash) throw new Error();
  } catch {
    throw new R2StorageConfigurationError();
  }

  assertDataOperationEnvironment(runtimeDataEnvironmentFromValues(process.env));

  return { accountId, accessKeyId, secretAccessKey, bucket, publicBaseUrl };
}

function createClient(configuration: R2Configuration) {
  return createR2Client(configuration);
}

export async function assertR2StorageKeysExist(keys: string[]) {
  if (keys.length === 0) return;
  const configuration = requireConfiguration();
  const client = createClient(configuration);
  try {
    for (const key of [...new Set(keys)]) {
      await client.send(new HeadObjectCommand({ Bucket: configuration.bucket, Key: key }));
    }
  } finally { client.destroy(); }
}

function encodeStorageKey(storageKey: string) {
  return storageKey.split("/").map(encodeURIComponent).join("/");
}

export function isStorageKeyForKind(storageKey: string, kind: MediaUploadKind) {
  return new RegExp(`^${PREFIXES[kind]}/[0-9a-f-]{36}\\.[a-z0-9]+$`, "i").test(
    storageKey,
  );
}

export function getR2PublicUrl(storageKey: string) {
  const configuration = requireConfiguration();
  return `${configuration.publicBaseUrl}/${encodeStorageKey(storageKey)}`;
}

export async function createR2PresignedUpload(input: {
  kind: MediaUploadKind;
  contentType: string;
}) {
  const configuration = requireConfiguration();
  const extension = EXTENSIONS[input.contentType];
  if (!extension) throw new Error("Unsupported upload content type.");

  const storageKey = `${PREFIXES[input.kind]}/${randomUUID()}.${extension}`;
  const command = new PutObjectCommand({
    Bucket: configuration.bucket,
    Key: storageKey,
    ContentType: input.contentType,
    CacheControl: CACHE_CONTROL,
  });
  const uploadUrl = await getSignedUrl(createClient(configuration), command, {
    expiresIn: UPLOAD_EXPIRES_SECONDS,
  });

  return {
    provider: "r2" as const,
    uploadUrl,
    method: "PUT" as const,
    headers: {
      "Content-Type": input.contentType,
      "Cache-Control": CACHE_CONTROL,
    },
    storageKey,
  };
}

export async function verifyR2Upload(input: {
  kind: MediaUploadKind;
  storageKey: string;
  contentType: string;
  size: number;
}) {
  if (!isStorageKeyForKind(input.storageKey, input.kind)) {
    throw new Error("The uploaded object key is invalid.");
  }

  const configuration = requireConfiguration();
  const response = await createClient(configuration).send(
    new HeadObjectCommand({ Bucket: configuration.bucket, Key: input.storageKey }),
  );
  const actualType = response.ContentType?.split(";", 1)[0]?.toLowerCase();

  if (actualType !== input.contentType.toLowerCase() || response.ContentLength !== input.size) {
    await deleteR2StorageKeys([input.storageKey]);
    throw new Error("The uploaded object did not match the signed file.");
  }
}

export async function createR2PresignedDownload(input: {
  storageKey: string;
  fileName: string;
  contentType?: string | null;
}) {
  const configuration = requireConfiguration();
  const command = new GetObjectCommand({
    Bucket: configuration.bucket,
    Key: input.storageKey,
    ResponseContentDisposition: `attachment; filename="${input.fileName}"`,
    ResponseContentType: input.contentType ?? undefined,
  });
  return getSignedUrl(createClient(configuration), command, { expiresIn: 5 * 60 });
}

export async function getR2MediaAsset(storageKey: string) {
  const configuration = requireConfiguration();
  const response = await createClient(configuration).send(
    new GetObjectCommand({ Bucket: configuration.bucket, Key: storageKey }),
  );

  if (!response.Body) throw new Error("R2 returned an empty media object.");

  return {
    bytes: await response.Body.transformToByteArray(),
    contentType: response.ContentType,
  };
}

/**
 * Stores public bytes the server made at a content-addressed key, once: a key that already holds an object keeps it
 * (R2 refuses the write), since the same key always means the same bytes.
 */
export async function putR2PublicObjectOnce(input: { storageKey: string; bytes: Uint8Array; contentType: string }) {
  const configuration = requireConfiguration();
  const client = createClient(configuration);
  try {
    await client.send(
      new PutObjectCommand({
        Bucket: configuration.bucket,
        Key: input.storageKey,
        Body: input.bytes,
        ContentType: input.contentType,
        CacheControl: CACHE_CONTROL,
        IfNoneMatch: "*",
      }),
      { abortSignal: AbortSignal.timeout(10000) },
    );
  } catch (error) {
    if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode !== 412) throw error;
  } finally {
    client.destroy();
  }
}

export async function deleteR2StorageKeys(storageKeys: string[]) {
  const keys = [...new Set(storageKeys.filter(Boolean))];
  if (keys.length === 0) return;

  const configuration = requireConfiguration();
  const result = await createClient(configuration).send(
    new DeleteObjectsCommand({
      Bucket: configuration.bucket,
      Delete: { Quiet: true, Objects: keys.map((Key) => ({ Key })) },
    }),
  );
  if (result.Errors?.length) {
    throw new Error(`R2 failed to delete ${result.Errors.length} object(s).`);
  }
}

export async function deleteR2MediaAssets(assets: ManagedMediaAsset[]) {
  const keys = assets
    .filter((asset) => asset.storageProvider === "r2")
    .flatMap((asset) => [
      asset.storageKey,
      ...(asset.variantStorageKeys ?? []),
      ...(asset.videoPreviewStorageKey ? [asset.videoPreviewStorageKey] : []),
      ...(asset.posterStorageKey ? [asset.posterStorageKey] : []),
    ]);
  await deleteR2StorageKeys(keys);
}

// Owner uploads are staged separately: public avatar keys are never accepted
// as upload inputs, and a still-valid PUT URL cannot overwrite a saved avatar.
function avatarUploadPrefix(userId: string) {
  return `creators/uploads/${createHash("sha256").update(userId).digest("hex")}/`;
}

export function isOwnedAvatarUpload(userId: string, storageKey: string) {
  if (!userId || typeof storageKey !== "string") return false;
  const prefix = avatarUploadPrefix(userId);
  return storageKey.startsWith(prefix) &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$/.test(storageKey.slice(prefix.length));
}

export async function createOwnedAvatarUpload(userId: string, size: number) {
  if (!userId) throw new Error("An authenticated owner is required.");
  const configuration = requireConfiguration();
  const storageKey = `${avatarUploadPrefix(userId)}${randomUUID()}.webp`;
  const uploadUrl = await getSignedUrl(createClient(configuration), new PutObjectCommand({
    Bucket: configuration.bucket,
    Key: storageKey,
    ContentType: "image/webp",
    ContentLength: size,
    CacheControl: "private, no-store",
  }), { expiresIn: UPLOAD_EXPIRES_SECONDS });
  return {
    provider: "r2" as const,
    uploadUrl,
    method: "PUT" as const,
    headers: { "Content-Type": "image/webp", "Cache-Control": "private, no-store" },
    storageKey,
  };
}

export async function freezeOwnedAvatarUpload(userId: string, input: { storageKey: string; size: number }) {
  if (!isOwnedAvatarUpload(userId, input.storageKey)) throw new Error("The uploaded photo does not belong to you.");
  const configuration = requireConfiguration();
  const client = createClient(configuration);
  const staged = await client.send(new HeadObjectCommand({ Bucket: configuration.bucket, Key: input.storageKey }), { abortSignal: AbortSignal.timeout(10000) }).finally(() => client.destroy());
  if (staged.ContentType?.split(";", 1)[0]?.toLowerCase() !== "image/webp" || staged.ContentLength !== input.size || !staged.ETag) {
    // Verification is read-only. Only the explicit owned staging discard path deletes uploads.
    throw new Error("The uploaded object did not match the signed file.");
  }
  // Read the version we verified, then publish only the decoded, quality-checked
  // bytes. A late PUT to the staging key cannot change the saved photo.
  return storeCreatorAvatar(await readCreatorAvatarObject(input.storageKey, staged.ETag));
}

async function readCreatorAvatarObject(storageKey: string, etag?: string) {
  const configuration = requireConfiguration();
  const client = createClient(configuration);
  try {
    const object = await client.send(new GetObjectCommand({ Bucket: configuration.bucket, Key: storageKey, IfMatch: etag }), { abortSignal: AbortSignal.timeout(10000) });
    if (!object.Body || (object.ContentLength ?? 0) > MAX_CREATOR_AVATAR_BYTES) throw new CreatorAvatarError("Choose a photo up to 10 MB.");
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of object.Body as AsyncIterable<Uint8Array>) {
      size += chunk.byteLength;
      if (size > MAX_CREATOR_AVATAR_BYTES) throw new CreatorAvatarError("Choose a photo up to 10 MB.");
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  } finally { client.destroy(); }
}

export async function storeCreatorAvatar(source: Uint8Array) {
  const bytes = await prepareCreatorAvatar(source);
  const configuration = requireConfiguration();
  const client = createClient(configuration);
  const storageKey = `creators/${randomUUID()}.webp`;
  try {
    await client.send(new PutObjectCommand({ Bucket: configuration.bucket, Key: storageKey, Body: bytes, ContentType: "image/webp", CacheControl: CACHE_CONTROL }), { abortSignal: AbortSignal.timeout(10000) });
    return { storageKey, url: getR2PublicUrl(storageKey) };
  } finally { client.destroy(); }
}

export async function freezeAdminCreatorAvatar(storageKey: string) {
  if (!isStorageKeyForKind(storageKey, "creator-avatar")) throw new CreatorAvatarError("The uploaded photo key is invalid.");
  return storeCreatorAvatar(await readCreatorAvatarObject(storageKey));
}

export async function discardOwnedAvatarUpload(userId: string, storageKey: string) {
  if (!isOwnedAvatarUpload(userId, storageKey)) return;
  await deleteR2StorageKeys([storageKey]);
}
