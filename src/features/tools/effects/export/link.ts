// Links the script the Code export carries (ticket 16) from the modules scripts/build-effects-modules.mjs compiles
// (public/tools/effects/scripts/modules.json): the standalone core, the text drawing when the design has text, the
// design's effects, and every module those require, nothing else. Each module is the editor's own source file,
// compiled alone, so the script draws with the code the tool draws with. The licence notices of the modules it holds
// come first, so they travel with the script wherever it is pasted.
//
// The script defines one global, InsporaEffects, with render, apply and applyAll (standalone/core.ts), and touches
// the page only when one of them is called.

export type ModuleEntry = {
  /** The source file, from the repository's root. */
  readonly path: string;
  /** Compiled to CommonJS and minified. */
  readonly code: string;
  /** Each specifier its code requires, and the module it resolves to. */
  readonly requires: Readonly<Record<string, number>>;
  /** Its licence notices (`/*!` comments), if any. */
  readonly notice?: string;
};

export type ModuleManifest = {
  readonly modules: readonly ModuleEntry[];
  readonly entries: { readonly core: number; readonly text: number; readonly effects: Readonly<Record<string, number>> };
};

export type LinkNeeds = {
  /** The design's effects, by id. */
  readonly effects: readonly string[];
  /** Whether the design has text blocks. */
  readonly text: boolean;
};

export type Linked = {
  readonly script: string;
  /** The files it holds, in the order they appear. */
  readonly paths: readonly string[];
  /** Whether one of its effects sets type in the effects' own font (DM Mono), which the script then has to carry. */
  readonly mono: boolean;
  /** Whether it holds code under the Apache License 2.0 (Heat glow's), whose text the code then carries in full. */
  readonly apache: boolean;
};

/** The module the effects' own font is loaded by: an effect that requires it sets type. */
const MONO_MODULE = "src/features/tools/effects/engine/helpers/fonts.ts";

/** A module's path as the script names it, from the tool's own folder. */
const shortPath = (path: string) => path.replace(/^src\/features\/tools\/effects\//, "");

/** Every module `from` needs, itself first, then what it requires, depth first in the order they are required. */
function closure(manifest: ModuleManifest, from: number, into: number[], seen: Set<number>) {
  if (seen.has(from)) return;
  seen.add(from);
  into.push(from);
  for (const id of Object.values(manifest.modules[from].requires)) closure(manifest, id, into, seen);
}

export function linkScript(manifest: ModuleManifest, needs: LinkNeeds): Linked {
  const order: number[] = [], seen = new Set<number>();
  closure(manifest, manifest.entries.core, order, seen);
  if (needs.text) closure(manifest, manifest.entries.text, order, seen);
  const effects = [...new Set(needs.effects)].sort();
  for (const id of effects) {
    const entry = Object.hasOwn(manifest.entries.effects, id) ? manifest.entries.effects[id] : undefined;
    if (entry === undefined) throw new Error(`No module for the effect ${id}`);
    closure(manifest, entry, order, seen);
  }
  // whether an effect (not the core, which only hands the font over) reaches the font's module
  const mono = effects.some((id) => {
    const own: number[] = [];
    closure(manifest, manifest.entries.effects[id], own, new Set());
    return own.some((m) => manifest.modules[m].path === MONO_MODULE);
  });
  const local = new Map(order.map((id, i) => [id, i]));
  const modules = order.map((id) => {
    const entry = manifest.modules[id];
    const requires = Object.fromEntries(Object.entries(entry.requires).map(([spec, to]) => [spec, local.get(to)]));
    return `/* ${shortPath(entry.path)} */\n[function (require, module, exports) {\n${entry.code}\n}, ${JSON.stringify(requires)}]`;
  });
  const notices = order.map((id) => manifest.modules[id].notice).filter((notice): notice is string => Boolean(notice));
  const effectsList = effects.map((id) => `${JSON.stringify(id)}: load(${local.get(manifest.entries.effects[id])}).default`).join(", ");
  const script = `${notices.join("\n\n")}
var InsporaEffects = (function () {
"use strict";
var modules = [
${modules.join(",\n")}
];
var loaded = [];
function load(id) {
  if (loaded[id]) return loaded[id].exports;
  var module = (loaded[id] = { exports: {} }), entry = modules[id];
  entry[0].call(module.exports, function (spec) { return load(entry[1][spec]); }, module, module.exports);
  return module.exports;
}
return load(0).standalone({ effects: { ${effectsList} }, text: ${needs.text ? `load(${local.get(manifest.entries.text)}).text` : "null"} });
})();
`;
  return { script, paths: order.map((id) => manifest.modules[id].path), mono, apache: notices.some((notice) => /Apache License/.test(notice)) };
}
