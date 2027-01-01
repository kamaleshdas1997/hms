import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import type { Db } from "../src/server/db";
import { env } from "../src/server/env";

/**
 * Runs `work` as the login that owns the tables. Never used by the web app. It gets a Drizzle client (which skips row-level security,
 * and has no hotel's schema as its search path) and the pool under it, for jobs that go through the hotels one by one.
 */
export async function withAdminDb<T>(work: (db: Db, pool: Pool) => Promise<T>): Promise<T> {
  const url = new URL(env("DIRECT_URL"));
  url.searchParams.delete("schema");
  const pool = new Pool({ connectionString: url.href, max: 2 });
  try {
    return await work(drizzle(pool) as unknown as Db, pool);
  } finally {
    await pool.end();
  }
}

export function runScript(main: () => Promise<void>): void {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
