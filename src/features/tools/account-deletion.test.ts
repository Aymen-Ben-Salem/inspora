import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { forgetToolsAccount } from "./account-deletion";
import type { ToolsDb } from "./db";
import { createToolsTestDatabase } from "./test-database";

let db: Awaited<ReturnType<typeof createToolsTestDatabase>>;
beforeAll(async () => {
  db = await createToolsTestDatabase();
}, 60_000);
afterAll(async () => db?.close());

describe("deleting an account", () => {
  it("removes its saved designs, of every tool, and keeps its short links working without its id", async () => {
    await db.sql(`insert into tool_designs (user_id, tool, name, settings) values ('user_ana', 'backgrounds', 'Folio', '{"v":1,"code":"x"}'), ('user_ana', 'backgrounds', 'Silk', '{"v":1,"code":"y"}'), ('user_ana', 'effects', 'Halftone', '{"v":1,"code":"z"}'), ('user_ben', 'backgrounds', 'Folio', '{"v":1,"code":"x"}')`);
    await db.sql(`insert into tool_shares (id, tool, settings, title, preview_key, created_by) values ('abcdefghijklmnop', 'backgrounds', '{"v":1,"code":"x"}', 'Folio', 'tools/backgrounds/shares/abcdefghijklmnop.jpg', 'user_ana'), ('bbcdefghijklmnop', 'backgrounds', '{"v":1,"code":"y"}', 'Silk', 'tools/backgrounds/shares/bbcdefghijklmnop.jpg', 'user_ben')`);
    expect(await db.data.write((tx) => forgetToolsAccount(tx, "user_ana"))).toEqual({ designs: 3, shares: 1 });
    expect((await db.sql("select user_id from tool_designs")).rows).toEqual([{ user_id: "user_ben" }]);
    expect((await db.sql("select id, created_by, title from tool_shares order by id")).rows).toEqual([
      { id: "abcdefghijklmnop", created_by: null, title: "Folio" },
      { id: "bbcdefghijklmnop", created_by: "user_ben", title: "Silk" },
    ]);
  });

  // Starting a database of its own takes under a second alone, but several times that while other work shares the
  // machine (a typecheck, other suites running), so the time limit leaves room for it.
  it("does nothing where the tools' tables don't exist (production until the tools launch)", async () => {
    const bare = new PGlite();
    try {
      const tx = drizzle(bare, { schema }) as unknown as ToolsDb;
      expect(await forgetToolsAccount(tx, "user_ana")).toEqual({ designs: 0, shares: 0 });
    } finally {
      await bare.close();
    }
  }, 30_000);
});
