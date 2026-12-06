import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type * as schema from "@/db/schema";

// The tools' tables are read and written through these two doors, so the repositories run the same against Neon on
// the site and an in-process Postgres (PGlite) in tests.

/** A Drizzle Postgres database or transaction over the site's schema. */
export type ToolsDb = PgDatabase<PgQueryResultHKT, typeof schema>;

export type ToolsData = {
  /** One read or single-statement write, outside a transaction. */
  read: <T>(work: (db: ToolsDb) => Promise<T>) => Promise<T>;
  /** Work that must hold a lock or see its own writes: one transaction. */
  write: <T>(work: (tx: ToolsDb) => Promise<T>) => Promise<T>;
  now?: () => Date;
};
