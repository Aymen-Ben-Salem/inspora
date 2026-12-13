// Image Effects' standalone modules (ticket 16), into public/tools/effects/scripts/modules.json (generated, not
// committed). The Code export carries only the effects a design uses, so it can't be one prebuilt bundle: each module
// the exported script can need (the standalone core, its text drawing, the 80 effects and everything they import) is
// compiled on its own here, minified, with the specifiers it requires mapped to the modules they resolve to. The
// editor links a design's script from them (src/features/tools/effects/export/link.ts): the core, the text drawing
// when the design has text, the design's effects, and what those require, nothing else. The modules are the editor's
// own source files, so the script draws with the very code the tool draws with.
//
// Licence notices (`/*!` comments) are kept apart, per module, so the script names those of the code it holds.
import { build, transform } from "esbuild";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const effectsDir = resolve(root, "src/features/tools/effects");
export const EFFECTS_SCRIPTS_DIR = resolve(root, "public/tools/effects/scripts");
export const EFFECTS_MODULES_FILE = resolve(EFFECTS_SCRIPTS_DIR, "modules.json");

/** The effects the registry loads, by id, and their module files (read from the registry, the one list of them). */
export async function registryModules() {
  const text = await readFile(resolve(effectsDir, "engine/registry.ts"), "utf8");
  const found = [...text.matchAll(/^\s*(\w+): \(\) => import\("\.\.\/effects\/([\w-]+)"\)/gm)];
  if (!found.length) throw new Error("No effects found in engine/registry.ts");
  return Object.fromEntries(found.map(([, id, file]) => [id, resolve(effectsDir, `effects/${file}.ts`)]));
}

const posix = (path) => path.replace(/\\/g, "/");

/** Every module the standalone script can need, compiled: `{ modules, entries }`, as modules.json holds it. */
export async function buildEffectsModules() {
  const effects = await registryModules();
  const core = resolve(effectsDir, "standalone/core.ts");
  const text = resolve(effectsDir, "standalone/text.ts");
  // a bundle, written nowhere, for its graph: which file each import of each module resolves to
  const graph = await build({
    absWorkingDir: root,
    entryPoints: [core, text, ...Object.values(effects)],
    bundle: true,
    splitting: true,
    format: "esm",
    platform: "browser",
    target: "es2020",
    outdir: resolve(root, ".effects-modules-unused"),
    write: false,
    metafile: true,
    tsconfig: resolve(root, "tsconfig.json"),
    logLevel: "error",
  });
  const inputs = graph.metafile.inputs;
  const paths = Object.keys(inputs).sort();
  for (const path of paths) {
    if (!path.startsWith("src/")) throw new Error(`The standalone script would hold ${path}: only the site's own source may go in it`);
  }
  const idOf = new Map(paths.map((path, i) => [path, i]));
  const tsconfigRaw = { compilerOptions: { target: "es2020", useDefineForClassFields: true } };
  const modules = await Promise.all(
    paths.map(async (path) => {
      const source = await readFile(resolve(root, path), "utf8");
      const out = await transform(source, { loader: "ts", format: "cjs", minify: true, target: "es2020", legalComments: "external", charset: "utf8", sourcefile: path, tsconfigRaw });
      const requires = {};
      for (const imported of inputs[path].imports) {
        if (imported.kind !== "import-statement") throw new Error(`${path} imports ${imported.original} by ${imported.kind}: the standalone script can't`);
        requires[imported.original] = idOf.get(imported.path);
      }
      // every require the compiled code makes must be one of them
      for (const [, spec] of out.code.matchAll(/require\("([^"]+)"\)/g)) {
        if (!(spec in requires)) throw new Error(`${path} requires ${spec}, which its graph doesn't name`);
      }
      return { path: posix(path), code: out.code.trim(), requires, notice: out.legalComments?.trim() || undefined };
    }),
  );
  const entry = (file) => idOf.get(posix(relative(root, file)));
  return {
    modules,
    entries: {
      core: entry(core),
      text: entry(text),
      effects: Object.fromEntries(Object.entries(effects).map(([id, file]) => [id, entry(file)])),
    },
  };
}

/** Writes modules.json. */
export async function writeEffectsModules() {
  await mkdir(EFFECTS_SCRIPTS_DIR, { recursive: true });
  const built = await buildEffectsModules();
  await writeFile(EFFECTS_MODULES_FILE, JSON.stringify(built));
  return built;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const built = await writeEffectsModules();
  console.log(`Image Effects modules written to public/tools/effects/scripts (${built.modules.length} modules).`);
}
