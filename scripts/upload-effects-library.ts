// Puts Image Effects' library pictures in storage: for each image in src/features/tools/effects/library, its working
// copy (<id>.jpg) and its tile (<id>-t.jpg), under tools/effects/library/. Each is checked to be a JPEG of the size
// the list gives and goes up without its comments and metadata, its picture untouched. A file already stored is left
// alone: the addresses are cached for a year. A dry run unless --apply.
//
//   npm run tools:effects-library -- --target preview --from <folder of library JPEGs> [--apply]
//
// Development and Preview only until the tools launch; production joins with them.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

import { LIBRARY, libraryKey } from "../src/features/tools/effects/library";
import { loadDevelopmentMediaEnvironment } from "./lib/development-environment";
import { loadPreviewEnvironment } from "./lib/preview-environment";

type Target = "development" | "preview";
type Options = { target: Target; from: string; apply: boolean };

function readOptions(args: string[]): Options {
  let target: Target | null = null;
  let from: string | null = null;
  let apply = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--apply") apply = true;
    else if (arg === "--target") {
      const value = args[++i];
      if (value !== "development" && value !== "preview") throw new Error("--target must be development or preview (production joins at the tools' launch).");
      target = value;
    } else if (arg === "--from") from = args[++i] ?? null;
    else throw new Error(`Not an option: ${arg}`);
  }
  if (!target) throw new Error("Choose where with --target development or --target preview.");
  if (!from) throw new Error("Name the folder holding the library's JPEGs with --from.");
  return { target, from, apply };
}

/**
 * A JPEG's size, and its bytes without what only describes it: comments (an encoder's name), EXIF, XMP and IPTC.
 * Dropping those segments leaves the picture's data untouched. A colour profile changes how the picture looks, so a
 * file carrying one is refused rather than stripped.
 */
function cleanJpeg(bytes: Uint8Array) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error("not a JPEG");
  const kept: Uint8Array[] = [bytes.subarray(0, 2)];
  let at = 2;
  let size: { w: number; h: number } | null = null;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) throw new Error("a broken JPEG");
    const marker = bytes[at + 1];
    if (marker === 0xd9 || marker === 0xda) break; // the picture's data starts: no more headers
    const end = at + 2 + ((bytes[at + 2] << 8) | bytes[at + 3]);
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      size = { h: (bytes[at + 5] << 8) | bytes[at + 6], w: (bytes[at + 7] << 8) | bytes[at + 8] };
    }
    if (marker === 0xe2) throw new Error("a JPEG with a colour profile: convert it to sRGB first");
    if (marker !== 0xfe && marker !== 0xe1 && marker !== 0xed) kept.push(bytes.subarray(at, end));
    at = end;
  }
  if (!size) throw new Error("a JPEG without a size");
  kept.push(bytes.subarray(at));
  return { ...size, bytes: Buffer.concat(kept) };
}

async function main() {
  const options = readOptions(process.argv.slice(2));
  const environment = options.target === "preview" ? loadPreviewEnvironment() : loadDevelopmentMediaEnvironment();
  const r2 = new S3Client({
    region: "auto",
    endpoint: `https://${environment.r2AccountId}.r2.cloudflarestorage.com`,
    requestChecksumCalculation: "WHEN_REQUIRED",
    credentials: { accessKeyId: environment.r2AccessKeyId, secretAccessKey: environment.r2SecretAccessKey },
  });
  console.log(`${options.apply ? "Uploading" : "Dry run (add --apply to upload)"}: ${LIBRARY.length} image(s) to ${options.target}.`);
  let uploaded = 0;
  try {
    for (const image of LIBRARY) {
      for (const size of ["full", "tile"] as const) {
        const key = libraryKey(image.id, size);
        const jpeg = cleanJpeg(new Uint8Array(readFileSync(join(options.from, key.split("/").pop()!))));
        const { bytes } = jpeg;
        const long = Math.max(jpeg.w, jpeg.h);
        if (size === "full" && (jpeg.w !== image.w || jpeg.h !== image.h)) throw new Error(`${key} is ${jpeg.w}×${jpeg.h}, the list says ${image.w}×${image.h}.`);
        if (size === "tile" && long !== 480) throw new Error(`${key} is ${jpeg.w}×${jpeg.h}: a tile is 480 px on its long side.`);
        const stored = await r2.send(new HeadObjectCommand({ Bucket: environment.r2BucketName, Key: key })).then(
          (head) => head.ContentLength ?? 0,
          (error: { name?: string }) => {
            if (error.name === "NotFound") return null;
            throw error;
          },
        );
        if (stored !== null) {
          console.log(`  ${key}  already stored${stored === bytes.length ? "" : ` (a different file: ${stored} bytes, not ${bytes.length}; left as it is)`}`);
          continue;
        }
        if (!options.apply) {
          console.log(`  ${key}  would be uploaded (${bytes.length} bytes)`);
          continue;
        }
        await r2.send(new PutObjectCommand({
          Bucket: environment.r2BucketName,
          Key: key,
          Body: bytes,
          ContentType: "image/jpeg",
          CacheControl: "public, max-age=31536000, immutable",
        }));
        uploaded++;
        console.log(`  ${key}  uploaded`);
      }
    }
  } finally {
    r2.destroy();
  }
  if (options.apply) console.log(`Uploaded ${uploaded} file(s). They are served from ${environment.r2PublicBaseUrl}/tools/effects/library/.`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
