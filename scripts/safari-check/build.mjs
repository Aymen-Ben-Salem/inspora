/*
 * The Safari check: bundles its page and Image Effects' engine worker into a standalone site (no Next.js) for a
 * GitHub Mac to open in Safari, with Chromium's results to compare against.
 *
 *   node scripts/safari-check/build.mjs <esbuild package folder> <site folder>
 */
import { copyFileSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const [esbuildDir, siteDir] = process.argv.slice(2);
if (!esbuildDir || !siteDir) throw new Error("usage: build.mjs <esbuild package folder> <site folder>");
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const loaded = await import(pathToFileURL(join(esbuildDir, "lib", "main.js")).href);
const esbuild = loaded.default ?? loaded;

mkdirSync(siteDir, { recursive: true });
const common = { bundle: true, nodePaths: [join(esbuildDir, "..")], format: "esm", target: "es2022", logLevel: "warning", legalComments: "none", alias: { "@": join(root, "src") } };
await esbuild.build({ ...common, entryPoints: [join(here, "page-entry.mjs")], outfile: join(siteDir, "page.js") });
await esbuild.build({ ...common, entryPoints: [join(root, "src/features/tools/effects/engine/worker.ts")], outfile: join(siteDir, "worker.js") });
copyFileSync(join(here, "page.html"), join(siteDir, "page.html"));

// Chromium's results (engine.test.ts keeps them), served flat as ref-<design>.png
const results = join(root, "src/features/tools/effects/engine/results/safari");
for (const name of readdirSync(results)) if (name.endsWith(".png")) copyFileSync(join(results, name), join(siteDir, `ref-${name}`));
// DM Mono for the text blocks, where the engine asks the media storage for it (the server serves by file name)
copyFileSync(join(root, "public/tools/effects/fonts/dm-mono-400.woff2"), join(siteDir, "dmmono-400.woff2"));
// and the effects' own type (Typewriter, Receipt, Stamp, ASCII, Digital rain, Palette, VHS, Tracker), which asks for
// the files by their own names (engine/helpers/fonts.ts): without them those effects never drew here
for (const weight of [400, 500]) copyFileSync(join(root, `public/tools/effects/fonts/dm-mono-${weight}.woff2`), join(siteDir, `dm-mono-${weight}.woff2`));
// the WebP encoder the export bundles for Safari, which can't make WebP itself: it fetches its wasm beside the worker
const webp = join(esbuildDir, "..", "@jsquash", "webp", "codec", "enc");
for (const name of ["webp_enc.wasm", "webp_enc_simd.wasm"]) copyFileSync(join(webp, name), join(siteDir, name));
console.log(`built the page in ${siteDir}`);
