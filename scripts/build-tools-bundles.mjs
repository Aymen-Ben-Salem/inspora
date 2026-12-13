// Bundles Moving Backgrounds' standalone scripts from the editor's own modules (ticket 08), into
// public/tools/backgrounds/scripts/ (generated, not committed):
//   runtime.min.js  the renderer that exported HTML and React carry, as the global InsporaBackground (minified)
//   runtime.js      the same, readable, for the prompt's .md file
// and Image Effects' modules, which its Code export links a design's script from (build-effects-modules.mjs), into
// public/tools/effects/scripts/modules.json.
// Run by `npm run build` (prebuild), the guarded Preview build and `npm run dev` (which keeps them up to date).
// `--watch` keeps rebuilding as the sources change.
import { build, context } from "esbuild";
import { watch as watchFiles } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { writeEffectsModules } from "./build-effects-modules.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = (path) => resolve(root, "src/features/tools/backgrounds/standalone", path);
export const BUNDLE_DIR = resolve(root, "public/tools/backgrounds/scripts");

const common = {
  absWorkingDir: root,
  bundle: true,
  platform: "browser",
  target: "es2020",
  tsconfig: resolve(root, "tsconfig.json"),
  // the MIT notice of the shaders' hash functions travels with the code
  legalComments: "inline",
  charset: "utf8",
  logLevel: "warning",
};

/** The two bundles, as esbuild options. */
export const BUNDLES = [
  { ...common, entryPoints: [source("runtime.ts")], outfile: resolve(BUNDLE_DIR, "runtime.min.js"), format: "iife", globalName: "InsporaBackground", minify: true },
  { ...common, entryPoints: [source("runtime.ts")], outfile: resolve(BUNDLE_DIR, "runtime.js"), format: "iife", globalName: "InsporaBackground", minify: false },
];

/** Keeps Image Effects' modules up to date as its source changes; returns a stop function. */
function watchEffectsModules() {
  let timer = null;
  // one build at a time, so a slow one can't land after a newer one and leave the older manifest
  let building = Promise.resolve();
  const rebuild = () => {
    building = building.then(() => writeEffectsModules()).catch((error) => console.error("Image Effects modules:", error.message));
  };
  const watcher = watchFiles(resolve(root, "src/features/tools/effects"), { recursive: true }, (_event, file) => {
    if (!file || !/\.ts$/.test(file) || /\.test\.ts$/.test(file)) return;
    clearTimeout(timer);
    timer = setTimeout(rebuild, 300);
  });
  return () => {
    clearTimeout(timer);
    watcher.close();
  };
}

/** Builds the bundles once, or keeps rebuilding them with `watch`; returns a stop function when watching. */
export async function buildToolsBundles({ watch = false } = {}) {
  await mkdir(BUNDLE_DIR, { recursive: true });
  if (!watch) {
    await Promise.all([...BUNDLES.map((options) => build(options)), writeEffectsModules()]);
    return () => {};
  }
  const contexts = await Promise.all(BUNDLES.map((options) => context(options)));
  await Promise.all([...contexts.map((ctx) => ctx.rebuild()), writeEffectsModules()]);
  await Promise.all(contexts.map((ctx) => ctx.watch()));
  const stopEffects = watchEffectsModules();
  return () => {
    stopEffects();
    return Promise.all(contexts.map((ctx) => ctx.dispose()));
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const watch = process.argv.includes("--watch");
  await buildToolsBundles({ watch });
  if (!watch) console.log("Tools bundles written to public/tools/backgrounds/scripts and public/tools/effects/scripts.");
}
