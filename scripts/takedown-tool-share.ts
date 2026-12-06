// Takes short links of the tools down for good: each keeps only a tombstone (so sharing the same design again can't
// bring it back) and its preview picture is deleted. A dry run unless --apply.
//
//   npm run tools:takedown -- --target preview <id or link>... [--apply]
//   npm run tools:takedown -- --target preview --by <user id> [--apply]   every live link one account made
//
// Development and Preview only until the tools launch; production joins with them (Pro launch checklist).
import { DeleteObjectsCommand, S3Client } from "@aws-sdk/client-s3";
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";

import * as schema from "../src/db/schema";
import type { ToolsDb } from "../src/features/tools/db";
import { SHARE_ID } from "../src/features/tools/shares/ids";
import { findShare, liveShare, sharesBy, takeDownShare } from "../src/features/tools/shares/repository";
import { loadDevelopmentMediaEnvironment } from "./lib/development-environment";
import { loadPreviewEnvironment } from "./lib/preview-environment";

type Target = "development" | "preview";
type Options = { target: Target; apply: boolean; ids: string[]; by: string | null };

function readOptions(args: string[]): Options {
  let target: Target | null = null;
  let apply = false;
  let by: string | null = null;
  const ids: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--apply") apply = true;
    else if (arg === "--target" || arg.startsWith("--target=")) {
      const value = arg === "--target" ? args[++i] : arg.slice("--target=".length);
      if (value !== "development" && value !== "preview") throw new Error("--target must be development or preview (production joins at the tools' launch).");
      target = value;
    } else if (arg === "--by") {
      by = args[++i] ?? null;
      if (!by || !/^user_[A-Za-z0-9]+$/.test(by)) throw new Error("--by needs an account id (user_…).");
    } else {
      // An id, or a link holding one: https://…/tools/backgrounds/s/<id>
      const id = SHARE_ID.test(arg) ? arg : /\/s\/([a-z2-7]{16})(?:[/?#]|$)/.exec(arg)?.[1];
      if (!id) throw new Error(`Not a short link or an option: ${arg}`);
      ids.push(id);
    }
  }
  if (!target) throw new Error("Choose where with --target development or --target preview.");
  if (!ids.length && !by) throw new Error("Name the links to take down, or an account with --by.");
  return { target, apply, ids: [...new Set(ids)], by };
}

async function main() {
  const options = readOptions(process.argv.slice(2));
  const environment = options.target === "preview" ? loadPreviewEnvironment() : loadDevelopmentMediaEnvironment();
  const db = drizzle({ client: neon(environment.databaseUrl), schema }) as unknown as ToolsDb;
  const ids = [...options.ids, ...(options.by ? await sharesBy(db, options.by) : [])];
  console.log(`${options.apply ? "Taking down" : "Dry run (add --apply to take down)"}: ${ids.length} link(s) on ${options.target}.`);

  const previews: string[] = [];
  for (const id of new Set(ids)) {
    const row = await findShare(db, id);
    const live = liveShare(row);
    if (!row) console.log(`  ${id}  no such link`);
    else if (!live) console.log(`  ${id}  already taken down`);
    else if (!options.apply) console.log(`  ${id}  would be taken down: “${live.title}” (${live.previewKey})`);
    else {
      const done = await takeDownShare(db, id, new Date());
      if (done) previews.push(done.previewKey);
      console.log(`  ${id}  ${done ? "taken down" : "already taken down"}`);
    }
  }

  if (previews.length) {
    const r2 = new S3Client({
      region: "auto",
      endpoint: `https://${environment.r2AccountId}.r2.cloudflarestorage.com`,
      requestChecksumCalculation: "WHEN_REQUIRED",
      credentials: { accessKeyId: environment.r2AccessKeyId, secretAccessKey: environment.r2SecretAccessKey },
    });
    try {
      const result = await r2.send(new DeleteObjectsCommand({ Bucket: environment.r2BucketName, Delete: { Quiet: true, Objects: previews.map((Key) => ({ Key })) } }));
      if (result.Errors?.length) throw new Error(`R2 kept ${result.Errors.length} preview(s); delete them by hand: ${result.Errors.map((e) => e.Key).join(", ")}`);
      console.log(`Deleted ${previews.length} preview picture(s).`);
    } finally {
      r2.destroy();
    }
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
