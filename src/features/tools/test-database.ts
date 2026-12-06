import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "@/db/schema";
import type { ToolsData, ToolsDb } from "./db";

/**
 * In-process PostgreSQL (PGlite) with the tools' real migration applied: genuine SQL, constraints and advisory locks
 * on one connection, so transactions run one after another. Starting it is slow: one per test file, reset between
 * tests.
 */
export async function createToolsTestDatabase(now: () => Date = () => new Date()) {
  const client = new PGlite();
  const migration = readFileSync(fileURLToPath(new URL("../../../drizzle/0048_tool_designs_and_shares.sql", import.meta.url)), "utf8");
  for (const statement of migration.split("--> statement-breakpoint")) if (statement.trim()) await client.exec(statement);
  const db = drizzle(client, { schema }) as unknown as ToolsDb;
  let queue: Promise<unknown> = Promise.resolve();
  const write: ToolsData["write"] = (work) => {
    const run = queue.then(() => db.transaction((tx) => work(tx as unknown as ToolsDb)));
    queue = run.then(() => undefined, () => undefined);
    return run;
  };
  const data: ToolsData = { read: (work) => work(db), write, now };
  return {
    db,
    data,
    sql: (text: string) => client.query(text),
    reset: () => client.exec("truncate tool_designs, tool_shares"),
    close: () => client.close(),
  };
}
