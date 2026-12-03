/**
 * Rebuild the development database and media from a small, fresh sample of live public works.
 *
 *   npm run dev:reset-samples                      # read-only: shows the sample and what would change
 *   npm run dev:reset-samples -- --apply           # wipe dev, migrate from scratch, copy the sample
 *   ... --posts 12 --websites 7 --logos 6 --include-post <slug>,<slug>
 *
 * Reads production in a read-only transaction and copies only public catalog rows: published
 * designs, websites and logos, their creators, aliases, categories, media and editorial notes.
 * Accounts, ownership, submissions, saves, sponsors, subscribers, analytics and Pro data are never
 * copied; owner/admin user IDs on copied rows are cleared. Media links are rewritten to the dev
 * bucket and the referenced files are copied there.
 *
 * --apply destroys all development data: the dev database schema is dropped and rebuilt from the
 * migrations, the dev media bucket is emptied except system/, and the dev submissions bucket is
 * emptied. Dev accounts are recreated on the next sign-in.
 */
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { Pool, type PoolClient } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import { migrate } from "drizzle-orm/neon-serverless/migrator";

import { loadDevelopmentMediaEnvironment } from "./lib/development-environment";
import { loadProductionMediaEnvironment } from "./lib/production-environment";

type Row = Record<string, unknown>;
type Options = { apply: boolean; posts: number; websites: number; logos: number; includePosts: string[] };

const KEEP_DEV_PREFIXES = ["system/"];
const CONCURRENCY = 8;

function parseOptions(args = process.argv.slice(2)): Options {
  const options: Options = { apply: false, posts: 12, websites: 7, logos: 6, includePosts: [] };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--apply") options.apply = true;
    else if (["--posts", "--websites", "--logos"].includes(arg)) {
      const n = Number(args[++i]);
      if (!Number.isInteger(n) || n < 0 || n > 100) throw new Error(`${arg} needs a number from 0 to 100.`);
      options[arg.slice(2) as "posts" | "websites" | "logos"] = n;
    } else if (arg === "--include-post") {
      const slugs = (args[++i] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
      if (!slugs.length || slugs.some((s) => !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s))) throw new Error("--include-post needs comma-separated slugs.");
      options.includePosts.push(...slugs);
    } else throw new Error(`Unknown argument: ${arg}`);
  }
  return options;
}

const s3 = (env: { r2AccountId: string; r2AccessKeyId: string; r2SecretAccessKey: string }) =>
  new S3Client({
    region: "auto",
    endpoint: `https://${env.r2AccountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: env.r2AccessKeyId, secretAccessKey: env.r2SecretAccessKey },
    maxAttempts: 4,
  });

async function listKeys(client: S3Client, bucket: string) {
  const out: { key: string; size: number }[] = [];
  let token: string | undefined;
  do {
    const page = await client.send(new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: token }));
    for (const o of page.Contents ?? []) out.push({ key: o.Key!, size: o.Size ?? 0 });
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return out;
}

async function deleteKeys(client: S3Client, bucket: string, keys: string[]) {
  for (let i = 0; i < keys.length; i += 1000) {
    const r = await client.send(
      new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: keys.slice(i, i + 1000).map((Key) => ({ Key })), Quiet: true } }),
    );
    if (r.Errors?.length) throw new Error(`${r.Errors.length} deletes failed in ${bucket}.`);
  }
}

async function pool<T>(items: T[], work: (item: T) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
      while (next < items.length) await work(items[next++]);
    }),
  );
}

const rows = async (db: PoolClient, sql: string, params: unknown[] = []) =>
  (await db.query(`select row_to_json(t) as r from (${sql}) t`, params)).rows.map((x) => x.r as Row);

/** Read the sample from production inside one read-only snapshot. */
async function readSample(db: PoolClient, o: Options) {
  await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  try {
    const recent = (table: string, n: number) =>
      rows(db, `select * from ${table} where status = 'published' order by published_at desc, id desc limit $1`, [n]);
    const posts = await recent("posts", o.posts);
    if (o.includePosts.length) {
      const extra = await rows(db, `select * from posts where status = 'published' and slug = any($1)`, [o.includePosts]);
      const missing = o.includePosts.filter((s) => !extra.some((p) => p.slug === s));
      if (missing.length) throw new Error(`Not found as published posts: ${missing.join(", ")}`);
      for (const p of extra) if (!posts.some((x) => x.id === p.id)) posts.push(p);
    }
    const websites = await recent("websites", o.websites);
    const logos = await recent("logos", o.logos);
    const ids = (list: Row[]) => list.map((r) => r.id as string);
    const creatorIds = [...new Set([...posts, ...websites, ...logos].map((r) => r.creator_id as string))];
    const workIds = [...ids(posts), ...ids(websites), ...ids(logos)];
    const sample = {
      design_categories: await rows(db, `select * from design_categories`),
      creators: await rows(db, `select * from creators where id = any($1)`, [creatorIds]),
      creator_username_aliases: await rows(db, `select * from creator_username_aliases where creator_id = any($1)`, [creatorIds]),
      posts,
      post_media: await rows(db, `select * from post_media where post_id = any($1)`, [ids(posts)]),
      logos,
      logo_media: await rows(db, `select * from logo_media where logo_id = any($1)`, [ids(logos)]),
      websites,
      website_media: await rows(db, `select * from website_media where website_id = any($1)`, [ids(websites)]),
      website_sections: await rows(db, `select * from website_sections where website_id = any($1)`, [ids(websites)]),
      work_editorial_notes: await rows(db, `select * from work_editorial_notes where work_id = any($1)`, [workIds]),
    };
    await db.query("COMMIT");
    return sample;
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
}
type Sample = Awaited<ReturnType<typeof readSample>>;

/** Clear account/admin identities; development never receives live user IDs. */
function sanitize(sample: Sample) {
  for (const c of sample.creators) Object.assign(c, { owner_user_id: null, x_provider_id: null });
  for (const table of ["posts", "logos", "websites"] as const)
    for (const r of sample[table]) Object.assign(r, { created_by: null, updated_by: null });
  for (const n of sample.work_editorial_notes) n.reviewed_by = "development-sample";
  return sample;
}

/** Every production media key the sample references, from storage-key columns and media URLs. */
function mediaKeys(sample: Sample, productionBase: string) {
  const keys = new Set<string>();
  const prefix = productionBase + "/";
  const visit = (value: unknown, column?: string) => {
    if (typeof value === "string") {
      if (value.startsWith(prefix)) keys.add(decodeURIComponent(new URL(value).pathname.slice(1)));
      else if (column && /storage_key$/.test(column) && value) keys.add(value);
    } else if (Array.isArray(value)) value.forEach((v) => visit(v));
    else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) visit(v, k);
  };
  for (const list of Object.values(sample)) for (const row of list) visit(row);
  for (const key of keys) if (!key || key.includes("..") || key.startsWith("/")) throw new Error(`Unsafe media key: ${key}`);
  return [...keys].sort();
}

async function main() {
  const o = parseOptions();
  const dev = loadDevelopmentMediaEnvironment();
  const prod = loadProductionMediaEnvironment();
  if (dev.dataEnvironment !== "development" || dev.r2BucketName !== "inspora-media-dev" || dev.r2SubmissionsBucketName !== "inspora-submissions-dev")
    throw new Error("Destination is not the development environment.");
  const host = (url: string) => new URL(url).hostname.replace("-pooler.", ".");
  if (host(dev.databaseUrlUnpooled) === host(prod.databaseUrlUnpooled) || dev.r2PublicBaseUrl === prod.r2PublicBaseUrl)
    throw new Error("Development and production resolve to the same resources.");

  const prodPool = new Pool({ connectionString: prod.databaseUrlUnpooled });
  const prodDb = await prodPool.connect();
  let sample: Sample;
  try {
    sample = sanitize(await readSample(prodDb, o));
  } finally {
    prodDb.release();
    await prodPool.end();
  }
  const keys = mediaKeys(sample, prod.r2PublicBaseUrl);
  const prodS3 = s3(prod);
  const devS3 = s3(dev);
  const sizes = new Map<string, number>();
  await pool(keys, async (key) => {
    const h = await prodS3.send(new HeadObjectCommand({ Bucket: prod.r2BucketName, Key: key }));
    sizes.set(key, h.ContentLength ?? 0);
  });
  const devMedia = await listKeys(devS3, dev.r2BucketName);
  const devPrivate = await listKeys(devS3, dev.r2SubmissionsBucketName);
  const removeMedia = devMedia.filter((x) => !KEEP_DEV_PREFIXES.some((p) => x.key.startsWith(p)));
  const mb = (n: number) => `${(n / 1e6).toFixed(1)} MB`;
  console.log(
    JSON.stringify(
      {
        mode: o.apply ? "apply" : "dry-run",
        sample: Object.fromEntries(Object.entries(sample).map(([t, r]) => [t, r.length])),
        works: {
          posts: sample.posts.map((p) => p.slug),
          websites: sample.websites.map((w) => w.slug),
          logos: sample.logos.map((l) => l.slug),
        },
        mediaToCopy: `${keys.length} files, ${mb([...sizes.values()].reduce((a, b) => a + b, 0))}`,
        devMediaToDelete: `${removeMedia.length} files, ${mb(removeMedia.reduce((a, b) => a + b.size, 0))} (keeping ${KEEP_DEV_PREFIXES.join(", ")})`,
        devPrivateUploadsToDelete: `${devPrivate.length} files`,
        devDatabase: "drop and rebuild from migrations",
      },
      null,
      2,
    ),
  );
  if (!o.apply) {
    prodS3.destroy();
    devS3.destroy();
    return;
  }

  // 1. Development database: drop everything, rebuild from the migrations, insert the sample.
  const devPool = new Pool({ connectionString: dev.databaseUrlUnpooled });
  try {
    const db = await devPool.connect();
    try {
      await db.query(
        "DROP SCHEMA IF EXISTS drizzle CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public AUTHORIZATION pg_database_owner; GRANT USAGE ON SCHEMA public TO PUBLIC;",
      );
    } finally {
      db.release();
    }
    console.log("Dev database cleared; applying migrations...");
    await migrate(drizzle({ client: devPool }), { migrationsFolder: "drizzle" });

    const json = (value: unknown) => JSON.stringify(value).split(prod.r2PublicBaseUrl + "/").join(dev.r2PublicBaseUrl + "/");
    const ins = await devPool.connect();
    try {
      await ins.query("BEGIN");
      // Migrations seed starter categories; the live taxonomy replaces them.
      await ins.query("DELETE FROM design_categories");
      for (const [table, list] of Object.entries(sample)) {
        if (!list.length) continue;
        const columns = (
          await ins.query(`select column_name from information_schema.columns where table_schema = 'public' and table_name = $1 and is_generated = 'NEVER'`, [table])
        ).rows.map((r) => r.column_name as string);
        const shared = columns.filter((c) => c in list[0]).map((c) => `"${c}"`).join(", ");
        await ins.query(`INSERT INTO "${table}" (${shared}) SELECT ${shared} FROM json_populate_recordset(null::"${table}", $1::json)`, [json(list)]);
      }
      await ins.query("COMMIT");
    } catch (error) {
      await ins.query("ROLLBACK");
      throw error;
    } finally {
      ins.release();
    }
    console.log("Dev database rebuilt with the sample.");
  } finally {
    await devPool.end();
  }

  // 2. Development media: remove old files, copy the sample's files.
  await deleteKeys(devS3, dev.r2BucketName, removeMedia.map((x) => x.key));
  await deleteKeys(devS3, dev.r2SubmissionsBucketName, devPrivate.map((x) => x.key));
  await pool(keys, async (key) => {
    const r = await prodS3.send(new GetObjectCommand({ Bucket: prod.r2BucketName, Key: key }));
    const body = await r.Body!.transformToByteArray();
    await devS3.send(
      new PutObjectCommand({ Bucket: dev.r2BucketName, Key: key, Body: body, ContentType: r.ContentType, CacheControl: r.CacheControl }),
    );
  });
  const after = new Map((await listKeys(devS3, dev.r2BucketName)).map((x) => [x.key, x.size]));
  const bad = keys.filter((k) => after.get(k) !== sizes.get(k));
  if (bad.length) throw new Error(`${bad.length} sample files missing or wrong size in the dev bucket.`);
  console.log(`Done: dev media holds ${after.size} files (${keys.length} sample files verified).`);
  prodS3.destroy();
  devS3.destroy();
}

main().catch((error) => {
  console.error(error instanceof Error && !/postgres(ql)?:\/\//i.test(error.message) ? error.message : "Dev reset failed.");
  process.exitCode = 1;
});
