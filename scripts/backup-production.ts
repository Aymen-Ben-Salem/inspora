/**
 * Production backup into the private inspora-release-backups bucket.
 *
 *   npm run backup:production -- --dry-run   # read-only: shows what a backup would copy
 *   npm run backup:production                # dump database + copy new media, then verify
 *
 * Reads production only (read-only database session, R2 GET/HEAD/LIST). Writes only to the
 * backup bucket under release-backups/:
 *   media/<sha256>                         shared content-addressed media store (dedupes across runs)
 *   production-<stamp>/database/production.dump   pg_dump custom-format archive
 *   production-<stamp>/manifest.json       every production object -> its backup key
 * Media already held by an earlier backup (same bucket/key/ETag, or same bytes) is not copied again.
 * Manifests reference backup keys, so delete a snapshot folder only together with its manifest,
 * and never delete media/ or final-20261101T154024Z/media/ while a kept manifest points at them.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { parse } from "dotenv";

import { loadProductionMediaEnvironment } from "./lib/production-environment";

const BACKUP_BUCKET = "inspora-release-backups";
const ROOT = "release-backups/";
const STORE = ROOT + "media/";
const SOURCE_BUCKETS = ["inspora-media-production", "inspora-submissions-production"];
const PG_BIN = process.env.PG_BIN ?? resolve(".scratch/release-preparation/tools/postgresql18/pgsql/bin");
const CONCURRENCY = 8;

type SourceObject = { bucket: string; key: string; size: number; etag: string };
type ManifestEntry = SourceObject & {
  sha256: string;
  backupKey: string;
  contentType?: string;
  cacheControl?: string;
  contentDisposition?: string;
  metadata?: Record<string, string>;
};

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const mb = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;

function stamp() {
  return new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
}

function backupClient() {
  const path = resolve(".env.phase3-backup.local");
  if (!existsSync(path)) throw new Error("Missing .env.phase3-backup.local (backup bucket credentials).");
  const env = parse(readFileSync(path));
  if (env.R2_BACKUP_BUCKET_NAME !== BACKUP_BUCKET) throw new Error(`R2_BACKUP_BUCKET_NAME must be ${BACKUP_BUCKET}.`);
  return new S3Client({
    region: "auto",
    endpoint: `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: env.R2_BACKUP_ACCESS_KEY_ID, secretAccessKey: env.R2_BACKUP_SECRET_ACCESS_KEY },
    maxAttempts: 4,
  });
}

async function listAll(client: S3Client, bucket: string, prefix?: string) {
  const out: SourceObject[] = [];
  let token: string | undefined;
  do {
    const page = await client.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }));
    for (const o of page.Contents ?? []) {
      if (!o.Key || !o.ETag || o.Size === undefined) throw new Error(`Incomplete listing in ${bucket}.`);
      out.push({ bucket, key: o.Key, size: o.Size, etag: o.ETag });
    }
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
    if (page.IsTruncated && !token) throw new Error(`Incomplete pagination in ${bucket}.`);
  } while (token);
  return out;
}

async function readJson(client: S3Client, key: string) {
  const r = await client.send(new GetObjectCommand({ Bucket: BACKUP_BUCKET, Key: key }));
  return JSON.parse(await r.Body!.transformToString());
}

async function pool<T>(items: T[], work: (item: T, index: number) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        await work(items[i], i);
      }
    }),
  );
}

function run(tool: string, args: string[], env: NodeJS.ProcessEnv) {
  return new Promise<string>((ok, fail) => {
    let out = "";
    const child = spawn(join(PG_BIN, tool), args, { env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (c) => (out += String(c)));
    child.stderr.resume();
    child.once("error", () => fail(new Error(`${tool} could not start (set PG_BIN to a PostgreSQL 17+ bin folder).`)));
    child.once("close", (code) => (code === 0 ? ok(out) : fail(new Error(`${tool} failed with exit code ${code}.`))));
  });
}

function pgEnv(databaseUrl: string): NodeJS.ProcessEnv {
  const u = new URL(databaseUrl);
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith("PG")) delete env[k];
  return {
    ...env,
    PGHOST: u.hostname,
    PGPORT: u.port || "5432",
    PGDATABASE: decodeURIComponent(u.pathname.slice(1)),
    PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password),
    PGSSLMODE: "require",
    PGCONNECT_TIMEOUT: "20",
    PGOPTIONS: "-c default_transaction_read_only=on",
  };
}

/** Earlier backups record bucket/key/ETag -> sha256; reuse those hashes instead of re-downloading. */
async function knownHashes(backup: S3Client, rootObjects: SourceObject[]) {
  const known = new Map<string, { sha256: string; backupKey: string }>();
  const manifests = [
    ROOT + "final-20261102T110308Z/recovery-inventory.json",
    ...rootObjects.filter((o) => /^release-backups\/production-\d{8}T\d{6}Z\/manifest\.json$/.test(o.key)).map((o) => o.key).sort(),
  ];
  for (const key of manifests) {
    if (!rootObjects.some((o) => o.key === key)) continue;
    const json = await readJson(backup, key);
    for (const m of (json.media ?? []) as Array<{ bucket: string; key: string; etag: string; sha256: string; protectedKey?: string; backupKey?: string }>) {
      const backupKey = m.backupKey ?? m.protectedKey;
      if (m.sha256 && backupKey) known.set(`${m.bucket}/${m.key}/${m.etag}`, { sha256: m.sha256, backupKey });
    }
  }
  return known;
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const unknown = process.argv.slice(2).filter((a) => a !== "--dry-run");
  if (unknown.length) throw new Error(`Unknown arguments: ${unknown.join(" ")}`);

  const production = loadProductionMediaEnvironment();
  if (process.env.R2_SUBMISSIONS_BUCKET_NAME !== SOURCE_BUCKETS[1]) throw new Error(`R2_SUBMISSIONS_BUCKET_NAME must be ${SOURCE_BUCKETS[1]}.`);
  const source = new S3Client({
    region: "auto",
    endpoint: `https://${production.r2AccountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: production.r2AccessKeyId, secretAccessKey: production.r2SecretAccessKey },
    maxAttempts: 4,
  });
  const backup = backupClient();
  const label = `production-${stamp()}`;
  const prefix = `${ROOT}${label}/`;

  // 1. What the backup bucket already holds.
  const held = await listAll(backup, BACKUP_BUCKET, ROOT);
  const heldKeys = new Map(held.map((o) => [o.key, o.size]));
  const heldByHash = new Map<string, string>();
  for (const o of held) {
    const m = o.key.match(/^release-backups\/(?:media|final-20261101T154024Z\/media)\/([a-f0-9]{64})$/);
    if (m && !heldByHash.has(m[1])) heldByHash.set(m[1], o.key);
  }
  const known = await knownHashes(backup, held);

  // 2. What production holds now.
  const objects = (await Promise.all(SOURCE_BUCKETS.map((b) => listAll(source, b)))).flat();
  const reusable = objects.filter((o) => {
    const k = known.get(`${o.bucket}/${o.key}/${o.etag}`);
    return k && heldKeys.get(k.backupKey) === o.size;
  });
  const reusableSet = new Set(reusable);
  const toFetch = objects.filter((o) => !reusableSet.has(o));
  const total = objects.reduce((s, o) => s + o.size, 0);
  console.log(
    JSON.stringify({
      label: dryRun ? "(dry run)" : label,
      productionObjects: objects.length,
      productionSize: mb(total),
      alreadyBackedUp: reusable.length,
      toDownloadAndCheck: toFetch.length,
      toDownloadSize: mb(toFetch.reduce((s, o) => s + o.size, 0)),
    }),
  );
  if (dryRun) return;

  // 3. Database: read-only pg_dump, then confirm the archive is readable.
  const work = mkdtempSync(join(tmpdir(), "inspora-backup-"));
  try {
    const dumpFile = join(work, "production.dump");
    const env = pgEnv(production.databaseUrlUnpooled);
    console.log("Dumping production database (read-only)...");
    await run("pg_dump", ["--format=custom", "--no-owner", "--no-privileges", `--file=${dumpFile}`], env);
    const toc = await run("pg_restore", ["--list", dumpFile], env);
    const tables = toc.split(/\r?\n/).filter((l) => / TABLE DATA /.test(l)).length;
    if (tables < 20) throw new Error(`Dump looks incomplete (${tables} tables).`);
    const dumpBytes = readFileSync(dumpFile);
    const database = { key: `${prefix}database/production.dump`, bytes: statSync(dumpFile).size, sha256: sha256(dumpBytes), tables };
    await backup.send(new PutObjectCommand({ Bucket: BACKUP_BUCKET, Key: database.key, Body: dumpBytes, ContentType: "application/octet-stream" }));
    console.log(`Database: ${tables} tables, ${mb(database.bytes)}`);

    // 4. Media: HEAD every object for metadata; download only what is not already held.
    const entries: ManifestEntry[] = new Array(objects.length);
    let copied = 0, copiedBytes = 0, done = 0;
    await pool(objects, async (o, i) => {
      const k = reusableSet.has(o) ? known.get(`${o.bucket}/${o.key}/${o.etag}`)! : undefined;
      let meta, hash: string, backupKey: string;
      if (k) {
        const h = await source.send(new HeadObjectCommand({ Bucket: o.bucket, Key: o.key, IfMatch: o.etag }));
        meta = h;
        hash = k.sha256;
        backupKey = k.backupKey;
      } else {
        const r = await source.send(new GetObjectCommand({ Bucket: o.bucket, Key: o.key, IfMatch: o.etag }));
        const bytes = await r.Body!.transformToByteArray();
        if (bytes.length !== o.size) throw new Error(`Size changed while reading ${o.bucket}/${o.key}.`);
        meta = r;
        hash = sha256(bytes);
        backupKey = heldByHash.get(hash) ?? STORE + hash;
        if (!heldKeys.has(backupKey)) {
          await backup.send(new PutObjectCommand({ Bucket: BACKUP_BUCKET, Key: backupKey, Body: bytes, ContentType: "application/octet-stream" }));
          heldKeys.set(backupKey, bytes.length);
          heldByHash.set(hash, backupKey);
          copied++;
          copiedBytes += bytes.length;
        }
      }
      entries[i] = {
        ...o,
        sha256: hash,
        backupKey,
        contentType: meta.ContentType,
        cacheControl: meta.CacheControl,
        contentDisposition: meta.ContentDisposition,
        metadata: meta.Metadata && Object.keys(meta.Metadata).length ? meta.Metadata : undefined,
      };
      if (++done % 500 === 0) console.log(`Media: ${done}/${objects.length}`);
    });

    // 5. Verify every manifest entry exists in the backup bucket with the right size.
    const after = new Map((await listAll(backup, BACKUP_BUCKET, ROOT)).map((o) => [o.key, o.size]));
    const missing = entries.filter((e) => after.get(e.backupKey) !== e.size);
    if (after.get(database.key) !== database.bytes) throw new Error("Database archive missing from backup bucket after upload.");
    if (missing.length) throw new Error(`${missing.length} media objects missing or wrong size in backup bucket.`);

    const manifest = {
      kind: "inspora-production-backup",
      version: 1,
      at: new Date().toISOString(),
      label,
      database,
      mediaCount: entries.length,
      mediaBytes: entries.reduce((s, e) => s + e.size, 0),
      newlyCopied: { objects: copied, bytes: copiedBytes },
      restoreNotes:
        "Database: pg_restore --no-owner --no-privileges into an empty database. Media: copy each media[].backupKey back to media[].bucket/media[].key with its contentType and cacheControl.",
      media: entries,
    };
    await backup.send(
      new PutObjectCommand({ Bucket: BACKUP_BUCKET, Key: `${prefix}manifest.json`, Body: JSON.stringify(manifest, null, 2), ContentType: "application/json" }),
    );
    console.log(
      JSON.stringify({ done: label, database: `${tables} tables, ${mb(database.bytes)}`, media: `${entries.length} objects, ${mb(manifest.mediaBytes)}`, newlyCopied: `${copied} objects, ${mb(copiedBytes)}`, verified: true }),
    );
  } finally {
    rmSync(work, { recursive: true, force: true });
    source.destroy();
    backup.destroy();
  }
}

main().catch((error) => {
  // Never echo provider errors verbatim; they can include endpoints.
  console.error(error instanceof Error && !/postgres(ql)?:\/\//i.test(error.message) ? error.message : "Backup failed.");
  process.exitCode = 1;
});
