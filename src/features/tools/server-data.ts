import "server-only";

import { requireDatabase } from "@/db/client";
import { withWriteTransaction } from "@/db/write-client";
import type { ToolsData } from "./db";

/**
 * The site's database for the tools: reads over Neon's HTTP driver (one request each), transactions over its
 * pooled connection. Both are structurally the Drizzle Postgres database the repositories expect.
 */
export const toolsData: ToolsData = {
  read: (work) => work(requireDatabase() as never),
  write: (work) => withWriteTransaction((tx) => work(tx as never)),
};
