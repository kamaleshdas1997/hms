// Wipes the dev database: `npm run db:reset` with CONFIRM_WIPE=WIPE. Used by the manual workflow `.github/workflows/reset-dev-database.yml`,
// never by a deploy. It only wipes and creates nothing, and it touches the database only: Supabase Auth (the logins) is left as it is.
// It drops every schema that is not Supabase's own (`hms`, every hotel's schema, and any other), and any table left in `public`.
// `hms` and the super user's row come back when `npm run db:migrate` runs (the deploy of develop does it when drizzle/ changes).
import { Client } from "pg";
import { ownerUrl } from "../src/server/migrations";

/** Runs the job, and ends the process with an error when it fails. */
function runScript(main: () => Promise<void>): void {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}

/** Supabase's own schemas and `public`: never dropped. */
const KEEP = ["public", "information_schema", "auth", "storage", "extensions", "graphql", "graphql_public", "realtime", "vault", "pgsodium", "pgsodium_masks", "net", "cron", "supabase_functions", "supabase_migrations", "pgbouncer", "_realtime", "_analytics"];

const ident = (name: string) => `"${name.replace(/"/g, '""')}"`;

runScript(async () => {
  if (process.env.CONFIRM_WIPE !== "WIPE") throw new Error("Nothing was changed. Set CONFIRM_WIPE=WIPE to wipe the database.");

  // 1. The database.
  const db = new Client({ connectionString: ownerUrl() });
  await db.connect();
  try {
    // Every schema that is not Supabase's own or an extension's: `hms`, the hotel schemas (also ones no hotel row points to any more), and
    // anything else made by hand or by an older version. Supabase's own (auth, storage, extensions, realtime, vault, ...) and `public` stay.
    const schemas = (await db.query(`
      select n.nspname from pg_namespace n
      where n.nspname !~ '^pg_' and n.nspname <> all ($1::text[])
        and not exists (select 1 from pg_depend d where d.objid = n.oid and d.deptype = 'e')
      order by 1`, [KEEP])).rows.map((r) => r.nspname as string);
    await db.query("begin");
    for (const schema of schemas) await db.query(`drop schema if exists ${ident(schema)} cascade`);
    const leftovers = (await db.query("select tablename from pg_tables where schemaname = 'public'")).rows.map((r) => r.tablename as string);
    for (const table of leftovers) await db.query(`drop table if exists public.${ident(table)} cascade`);
    await db.query("commit");
    console.log(`Dropped ${schemas.length} schema(s): ${schemas.join(", ") || "none"}, and ${leftovers.length} table(s) of public.`);
  } catch (error) {
    await db.query("rollback").catch(() => {});
    throw error;
  } finally {
    await db.end();
  }
  console.log("The database is empty. Nothing was created: the next `npm run db:migrate` (the deploy of develop) builds hms and the super user's row.");
});
