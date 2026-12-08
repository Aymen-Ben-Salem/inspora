/*
 * THROWAWAY, with Image Effects ticket 03's engine test: bundles the engine test into a standalone page (no Next.js)
 * for a GitHub Mac to open in Safari.
 *
 *   node scripts/safari-check/build.mjs <esbuild package folder> <site folder>
 */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const [esbuildDir, siteDir] = process.argv.slice(2);
if (!esbuildDir || !siteDir) throw new Error("usage: build.mjs <esbuild package folder> <site folder>");
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const loaded = await import(pathToFileURL(join(esbuildDir, "lib", "main.js")).href);
const esbuild = loaded.default ?? loaded;

mkdirSync(siteDir, { recursive: true });
const common = { bundle: true, format: "esm", target: "es2022", logLevel: "warning", legalComments: "none" };
await esbuild.build({ ...common, entryPoints: [join(here, "page-entry.mjs")], outfile: join(siteDir, "page.js") });
await esbuild.build({ ...common, entryPoints: [join(root, "src/features/tools/effects/engine-test/worker.ts")], outfile: join(siteDir, "worker.js") });
await esbuild.build({ ...common, entryPoints: [join(here, "present-entry.mjs")], outfile: join(siteDir, "present.js") });
await esbuild.build({ ...common, entryPoints: [join(here, "present-worker.mjs")], outfile: join(siteDir, "present-worker.js") });

// the bench starts its worker from new URL("./worker.ts", import.meta.url): point it at the bundled one
const page = join(siteDir, "page.js");
const code = readFileSync(page, "utf8");
if (!code.includes('"./worker.ts"')) throw new Error("the bench no longer starts ./worker.ts: update build.mjs");
writeFileSync(page, code.replaceAll('"./worker.ts"', '"./worker.js"'));

copyFileSync(join(here, "page.html"), join(siteDir, "page.html"));
copyFileSync(join(here, "present.html"), join(siteDir, "present.html"));
copyFileSync(join(root, "src/assets/fonts/inter.woff2"), join(siteDir, "inter.woff2"));
console.log(`built the page in ${siteDir}`);
