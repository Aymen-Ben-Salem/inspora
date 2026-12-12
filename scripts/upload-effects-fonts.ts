// Image Effects' text fonts (src/features/tools/effects/text/fonts.ts): fetches each family from its official
// sources, checks it, stores it on R2 with its licence beside it, and checks storage against the table.
//
//   npm run tools:effects-fonts -- fetch [--cache <folder>]
//     For each family: its Latin subset from Google Fonts (a variable file, or a file per weight, as the table cuts
//     it), a subset holding only the letters of its name (the font picker's preview), and from google/fonts its
//     METADATA.pb and its licence file. A family the table stores whole (its OFL reserves its name) is instead each
//     original upright file from google/fonts, in WOFF 1.0 with every table checked to read back unchanged, and no
//     name subset. The family's name and licence must match google/fonts, the licence file must be the one its
//     licence names, a reserved name must be stored whole, and Google must serve the cut the table gives. A family that fails stops
//     the run, to be dropped from the table and the user told. Writes text/font-licences.ts (the copyright lines,
//     for the notices) and lists the families whose OFL reserves a font name.
//   npm run tools:effects-fonts -- upload --target development|preview [--cache <folder>] [--apply]
//     Puts the fetched files in storage. A file already stored is left alone: the addresses are cached for a year,
//     so a changed file goes under a new FONT_ROOT. A dry run unless --apply.
//   npm run tools:effects-fonts -- check --target development|preview
//     Lists storage and fails unless every family has every file and its licence file.
//
// Development and Preview only until the tools launch; production joins with them.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { HeadObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

import { FONT_ROOT, FONTS, fontFiles, fontLicenceKey, fontPreviewKey, type TextFont } from "../src/features/tools/effects/text/fonts";
import { loadDevelopmentMediaEnvironment } from "./lib/development-environment";
import { loadPreviewEnvironment } from "./lib/preview-environment";
import { sfntTables, unwoff, woff } from "./lib/woff";

type Target = "development" | "preview";
type Options = { mode: "fetch" | "upload" | "check"; target: Target | null; cache: string; apply: boolean };

// a current desktop Chrome: Google Fonts serves woff2 to it
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const GOOGLE_FONTS = "https://raw.githubusercontent.com/google/fonts/main";
const LICENCE_DIRS = { ofl: "ofl", apache: "apache" } as const;
const LICENCES_MODULE = "src/features/tools/effects/text/font-licences.ts";

function readOptions(args: string[]): Options {
  const [mode, ...rest] = args;
  if (mode !== "fetch" && mode !== "upload" && mode !== "check") throw new Error("Say what to do: fetch, upload or check.");
  const options: Options = { mode, target: null, cache: ".scratch/image-effects/fonts-cache", apply: false };
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === "--apply") options.apply = true;
    else if (arg === "--cache") options.cache = rest[++i] ?? options.cache;
    else if (arg === "--target") {
      const value = rest[++i];
      if (value !== "development" && value !== "preview") throw new Error("--target must be development or preview (production joins at the tools' launch).");
      options.target = value;
    } else throw new Error(`Not an option: ${arg}`);
  }
  if (mode !== "fetch" && !options.target) throw new Error("Choose where with --target development or --target preview.");
  return options;
}

async function fetched(url: string): Promise<Response> {
  const response = await fetch(url, { headers: { "user-agent": UA } });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response;
}
const getText = async (url: string) => (await fetched(url)).text();
const getBytes = async (url: string) => Buffer.from(await (await fetched(url)).arrayBuffer());

const isWoff2 = (bytes: Buffer) => bytes.subarray(0, 4).toString("latin1") === "wOF2";
const css2 = (family: string, axis: string, extra = "") => `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family).replace(/%20/g, "+")}${axis}${extra}`;

/** The @font-face rules of a css2 answer, by their subset comment ("latin"), with weight and file address. */
function faces(css: string) {
  return [...css.matchAll(/(?:\/\* ([\w-]+) \*\/\s*)?@font-face\s*{([^}]*)}/g)].map((m) => ({
    subset: m[1] ?? null,
    weight: m[2].match(/font-weight:\s*([^;]+);/)?.[1].trim() ?? "",
    url: m[2].match(/url\((https:[^)]+)\)/)?.[1] ?? "",
  }));
}

/** METADATA.pb's top-level string field, its escapes undone. */
const field = (metadata: string, name: string) => metadata.match(new RegExp(`^${name}: "((?:[^"\\\\]|\\\\.)*)"`, "m"))?.[1].replace(/\\(.)/g, "$1") ?? null;
/** The first font's copyright line in METADATA.pb (a family's fonts share it). */
const copyright = (metadata: string) => metadata.match(/^\s+copyright: "((?:[^"\\]|\\.)*)"/m)?.[1].replace(/\\(.)/g, "$1") ?? null;

async function fetchFamily(font: TextFont, folder: string) {
  const dir = font.family.toLowerCase().replace(/[^a-z0-9]/g, "");
  const repo = `${GOOGLE_FONTS}/${LICENCE_DIRS[font.licence]}/${dir}`;
  const metadata = await getText(`${repo}/METADATA.pb`).catch(() => {
    throw new Error(`${font.family}: no ${LICENCE_DIRS[font.licence]}/${dir} in google/fonts, so its ${font.licence === "ofl" ? "SIL OFL" : "Apache"} licence isn't confirmed`);
  });
  const name = field(metadata, "name"), licence = field(metadata, "license");
  if (name !== font.family) throw new Error(`${font.family}: google/fonts names it ${name}`);
  if (licence !== { ofl: "OFL", apache: "APACHE2" }[font.licence]) throw new Error(`${font.family}: google/fonts gives its licence as ${licence}`);
  const licenceFile = fontLicenceKey(font).split("/").pop()!;
  const licenceText = await getText(`${repo}/${licenceFile}`);
  if (font.licence === "ofl" ? !/SIL OPEN FONT LICENSE\s+Version 1\.1/i.test(licenceText) : !/Apache License\s+Version 2\.0/i.test(licenceText)) throw new Error(`${font.family}: ${licenceFile} isn't the licence it names`);
  const line = copyright(metadata);
  if (!line) throw new Error(`${font.family}: no copyright line in METADATA.pb`);

  mkdirSync(join(folder, font.id), { recursive: true });
  writeFileSync(join(folder, font.id, licenceFile), licenceText);
  // the copyright lines above the licence say whether a name is reserved (the licence itself defines the words)
  const reserved = /Reserved Font Name/i.test(licenceText.split(/This Font Software is licensed/i)[0]);
  if (reserved && !font.whole) throw new Error(`${font.family}: its OFL reserves its name, so it must be stored whole (whole: true in the table)`);
  if (font.whole) return { ...(await fetchWhole(font, repo, metadata, folder)), copyright: line, reserved };
  // the Latin subset, cut as the table says
  const axis = font.cut === "variable" ? `:wght@${font.weights[0]}..${font.weights[1]}` : `:wght@${font.cut.join(";")}`;
  const latin = faces(await getText(css2(font.family, axis))).filter((f) => f.subset === "latin");
  const files = fontFiles(font);
  if (latin.length !== files.length) throw new Error(`${font.family}: Google serves ${latin.length} Latin file(s), the table cuts ${files.length}`);
  let bytes = 0;
  for (const file of files) {
    const face = latin.find((f) => f.weight === file.weight);
    if (!face) throw new Error(`${font.family}: Google serves no Latin file at weight ${file.weight}`);
    const woff2 = await getBytes(face.url);
    if (!isWoff2(woff2)) throw new Error(`${font.family}: ${face.url} isn't a WOFF2 file`);
    writeFileSync(join(folder, font.id, file.key.split("/").pop()!), woff2);
    bytes += woff2.length;
  }
  // its name, in a subset of those letters alone, at its regular weight (or its lightest, if it has no 400)
  const regular = font.cut === "variable" ? (font.weights[0] <= 400 && font.weights[1] >= 400 ? 400 : font.weights[0]) : font.cut.includes(400) ? 400 : font.cut[0];
  const preview = faces(await getText(css2(font.family, `:wght@${regular}`, `&text=${encodeURIComponent(font.family)}`)));
  if (preview.length !== 1) throw new Error(`${font.family}: Google served ${preview.length} files for its name`);
  const name2 = await getBytes(preview[0].url);
  if (!isWoff2(name2)) throw new Error(`${font.family}: its name subset isn't a WOFF2 file`);
  writeFileSync(join(folder, font.id, "name.woff2"), name2);
  return { bytes, preview: name2.length, copyright: line, reserved };
}

/** METADATA.pb's fonts: each upright or italic file, its weight, and for a variable file its weight axis. */
function metadataFonts(metadata: string) {
  const axis = metadata.match(/axes\s*{\s*tag: "wght"\s*min_value: ([\d.]+)\s*max_value: ([\d.]+)/);
  return {
    fonts: [...metadata.matchAll(/^fonts\s*{([^}]*)}/gm)].map((m) => ({
      style: m[1].match(/style: "(\w+)"/)?.[1] ?? "",
      weight: Number(m[1].match(/weight: (\d+)/)?.[1]),
      filename: m[1].match(/filename: "([^"]+)"/)?.[1] ?? "",
    })),
    wght: axis ? ([Number(axis[1]), Number(axis[2])] as const) : null,
  };
}

/**
 * A family stored whole: each upright file from google/fonts as it is, in WOFF 1.0. Every table is read back and must
 * match the original byte for byte, so the stored font is the original font (OFL FAQ 2.2.1). Its regular file shows its
 * name in the picker, so it has no name subset.
 */
async function fetchWhole(font: TextFont, repo: string, metadata: string, folder: string) {
  const { fonts, wght } = metadataFonts(metadata);
  const upright = fonts.filter((f) => f.style === "normal");
  const variable = upright.find((f) => f.filename.includes("["));
  const spans = wght?.[0] === font.weights[0] && wght[1] === font.weights[1];
  let bytes = 0;
  for (const file of fontFiles(font)) {
    const source = font.cut === "variable" ? (spans ? variable : null) : upright.find((f) => f.weight === Number(file.weight) && f !== variable);
    if (!source) throw new Error(`${font.family}: google/fonts has no upright file for ${file.weight} (axis ${wght?.join("–") ?? "none"})`);
    const original = await getBytes(`${repo}/${source.filename}`);
    const stored = woff(original);
    if (!isDeepStrictEqual(unwoff(stored), sfntTables(original))) throw new Error(`${font.family}: ${source.filename} doesn't read back as it was`);
    writeFileSync(join(folder, font.id, file.key.split("/").pop()!), stored);
    bytes += stored.length;
  }
  return { bytes, preview: 0 };
}

async function fetchAll(options: Options) {
  const results = new Map<string, Awaited<ReturnType<typeof fetchFamily>>>();
  const failed: string[] = [];
  for (let i = 0; i < FONTS.length; i += 6) {
    await Promise.all(
      FONTS.slice(i, i + 6).map((font) =>
        fetchFamily(font, options.cache).then(
          (result) => void results.set(font.id, result),
          (error: unknown) => void failed.push(error instanceof Error ? error.message : String(error)),
        ),
      ),
    );
  }
  if (failed.length) throw new Error(`These families failed; drop them from the table and tell the user:\n  ${failed.join("\n  ")}`);
  const rows = FONTS.map((font) => `  ${font.id}: ${JSON.stringify(results.get(font.id)!.copyright)},`);
  writeFileSync(
    LICENCES_MODULE,
    `// Written by scripts/upload-effects-fonts.ts (fetch) from google/fonts' METADATA.pb: run it again rather than edit.\n\n` +
      `/** Each text font's copyright line, by id, for the notices that name the fonts and their licences (ticket 16). */\n` +
      `export const FONT_LICENCES: Readonly<Record<string, string>> = {\n${rows.join("\n")}\n};\n`,
  );
  const all = [...results.values()];
  const kb = (n: number) => `${Math.round(n / 1024)} KB`;
  console.log(`Fetched ${results.size} families into ${options.cache}: ${kb(all.reduce((s, r) => s + r.bytes, 0))} of fonts, ${kb(all.reduce((s, r) => s + r.preview, 0))} of name previews (largest ${kb(Math.max(...all.map((r) => r.preview)))}).`);
  console.log(`Largest families: ${FONTS.map((f) => [f.family, results.get(f.id)!.bytes] as const).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([f, b]) => `${f} ${kb(b)}`).join(", ")}.`);
  const reserved = FONTS.filter((f) => results.get(f.id)!.reserved).map((f) => f.family);
  console.log(reserved.length ? `OFL with a Reserved Font Name: ${reserved.join(", ")}.` : "No family's OFL reserves a font name.");
  console.log(`Wrote ${LICENCES_MODULE}.`);
}

function client(target: Target) {
  const environment = target === "preview" ? loadPreviewEnvironment() : loadDevelopmentMediaEnvironment();
  const r2 = new S3Client({
    region: "auto",
    endpoint: `https://${environment.r2AccountId}.r2.cloudflarestorage.com`,
    requestChecksumCalculation: "WHEN_REQUIRED",
    credentials: { accessKeyId: environment.r2AccessKeyId, secretAccessKey: environment.r2SecretAccessKey },
  });
  return { r2, environment };
}

/** Every key a family has in storage. */
const keysOf = (font: TextFont) => [...new Set([...fontFiles(font).map((f) => f.key), fontPreviewKey(font), fontLicenceKey(font)])];

async function upload(options: Options) {
  const { r2, environment } = client(options.target!);
  console.log(`${options.apply ? "Uploading" : "Dry run (add --apply to upload)"}: ${FONTS.length} families to ${options.target}.`);
  let uploaded = 0;
  try {
    for (const font of FONTS) {
      for (const key of keysOf(font)) {
        const body = readFileSync(join(options.cache, font.id, key.split("/").pop()!));
        const stored = await r2.send(new HeadObjectCommand({ Bucket: environment.r2BucketName, Key: key })).then(
          (head) => head.ContentLength ?? 0,
          (error: { name?: string }) => {
            if (error.name === "NotFound") return null;
            throw error;
          },
        );
        if (stored !== null) {
          if (stored !== body.length) console.log(`  ${key}  already stored, a different file (${stored} bytes, not ${body.length}): left as it is`);
          continue;
        }
        if (!options.apply) {
          console.log(`  ${key}  would be uploaded (${body.length} bytes)`);
          continue;
        }
        await r2.send(new PutObjectCommand({
          Bucket: environment.r2BucketName,
          Key: key,
          Body: body,
          ContentType: key.endsWith(".woff2") ? "font/woff2" : key.endsWith(".woff") ? "font/woff" : "text/plain; charset=utf-8",
          CacheControl: "public, max-age=31536000, immutable",
        }));
        uploaded++;
      }
    }
  } finally {
    r2.destroy();
  }
  if (options.apply) console.log(`Uploaded ${uploaded} file(s). They are served from ${environment.r2PublicBaseUrl}/${FONT_ROOT}/.`);
}

async function check(options: Options) {
  const { r2, environment } = client(options.target!);
  const stored = new Map<string, number>();
  try {
    let token: string | undefined;
    do {
      const page = await r2.send(new ListObjectsV2Command({ Bucket: environment.r2BucketName, Prefix: `${FONT_ROOT}/`, ContinuationToken: token }));
      for (const item of page.Contents ?? []) if (item.Key) stored.set(item.Key, item.Size ?? 0);
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
  } finally {
    r2.destroy();
  }
  const missing = FONTS.flatMap((font) => keysOf(font).filter((key) => !stored.get(key)));
  const licences = FONTS.filter((font) => stored.get(fontLicenceKey(font))).length;
  const expected = new Set(FONTS.flatMap(keysOf));
  const extra = [...stored.keys()].filter((key) => !expected.has(key));
  console.log(`${options.target}: ${licences} of ${FONTS.length} families have their licence file; ${stored.size} files stored.`);
  if (extra.length) console.log(`Not in the table (left alone): ${extra.join(", ")}`);
  if (missing.length) {
    console.error(`Missing or empty:\n  ${missing.join("\n  ")}`);
    process.exitCode = 1;
  } else console.log("Every family has every file and its licence.");
}

async function main() {
  const options = readOptions(process.argv.slice(2));
  if (options.mode === "fetch") return fetchAll(options);
  if (options.mode === "upload") return upload(options);
  return check(options);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
