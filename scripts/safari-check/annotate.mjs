/*
 * THROWAWAY, with Image Effects ticket 03's engine test: prints what run.mjs wrote as GitHub notices (gzip, then
 * base64, in pieces), which anyone can read back from the public API without signing in or downloading artifacts.
 * GitHub keeps at most 10 notices a step, so page 0 prints a summary and pieces 1 to 9, and page 1 the next 9.
 *
 *   node scripts/safari-check/annotate.mjs <out folder> <page>
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const [outDir, pageArg = "0"] = process.argv.slice(2);
const page = Number(pageArg), PIECE = 3500, PER_PAGE = 9;
const read = (name) => { try { return readFileSync(join(outDir, name), "utf8"); } catch { return null; } };
const ids = existsSync(outDir) ? readdirSync(outDir).filter((n) => n.endsWith(".label")).map((n) => n.slice(0, -".label".length)) : [];
const bundle = {
  machine: read("machine.txt"),
  setupErrors: read("setup-errors.txt"),
  devices: Object.fromEntries(ids.map((id) => [id, {
    label: read(`${id}.label`), outcome: read(`${id}.outcome`), report: read(`${id}.md`), errors: read(`${id}.errors`), log: read(`${id}.log`),
  }])),
};
const pieces = gzipSync(JSON.stringify(bundle), { level: 9 }).toString("base64").match(new RegExp(`.{1,${PIECE}}`, "g")) ?? [];
const escape = (text) => text.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");

if (page === 0) {
  const summary = ids.map((id) => `${id}: ${(bundle.devices[id].outcome ?? "no outcome").split(";")[0]}`).join(" | ") || "no browser ran";
  console.log(`::notice title=safari-check summary::${escape(`${summary} (${pieces.length} pieces)`)}`);
}
pieces.slice(page * PER_PAGE, (page + 1) * PER_PAGE).forEach((piece, i) => console.log(`::notice title=safari-check ${page * PER_PAGE + i + 1}/${pieces.length}::${piece}`));
if (page === 1 && pieces.length > 2 * PER_PAGE) console.log(`::warning title=safari-check::${pieces.length - 2 * PER_PAGE} pieces did not fit`);
