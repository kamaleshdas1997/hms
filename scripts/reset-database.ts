// Wipes the dev database and builds it again: `npm run db:reset` with CONFIRM_WIPE=WIPE. Used by the manual workflow
// `.github/workflows/reset-dev-database.yml`, never by a deploy. It touches the database only: Supabase Auth (the logins) is left as it is.
//   1. Drops every hotel's schema, the `hms` schema, and any table left in `public` (a leftover of older versions).
//   2. Applies all the migrations. The migration 0001_super_admin.sql puts the super user's row back in `hms.users`, with the same fixed id
//      as their login in Supabase Auth (src/shared/super-admin.ts).
//   3. Says whether Supabase Auth has a login with that id, so that the two match.
import { Client } from "pg";
import { ownerUrl } from "../src/server/migrations";
import { SUPER_ADMIN } from "../src/shared/super-admin";
import { migrate } from "./migrate";

/** Runs the job, and ends the process with an error when it fails. */
function runScript(main: () => Promise<void>): void {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}

const ident = (name: string) => `"${name.replace(/"/g, '""')}"`;

runScript(async () => {
  if (process.env.CONFIRM_WIPE !== "WIPE") throw new Error("Nothing was changed. Set CONFIRM_WIPE=WIPE to wipe the database.");

  // 1. The database.
  const db = new Client({ connectionString: ownerUrl() });
  await db.connect();
  try {
    // The old layout has no hotel schemas (its hotels table has no schema_name), and its hotel tables are inside hms: dropped with it.
    const hasHotels = (await db.query("select exists (select 1 from information_schema.columns where table_schema = 'hms' and table_name = 'hotels' and column_name = 'schema_name') as there")).rows[0].there as boolean;
    const hotelSchemas = hasHotels ? (await db.query("select schema_name from hms.hotels")).rows.map((r) => r.schema_name as string) : [];
    await db.query("begin");
    for (const schema of hotelSchemas) await db.query(`drop schema if exists ${ident(schema)} cascade`);
    await db.query("drop schema if exists hms cascade");
    const leftovers = (await db.query("select tablename from pg_tables where schemaname = 'public'")).rows.map((r) => r.tablename as string);
    for (const table of leftovers) await db.query(`drop table if exists public.${ident(table)} cascade`);
    await db.query("commit");
    console.log(`Dropped ${hotelSchemas.length} hotel schema(s), the hms schema and ${leftovers.length} table(s) of public.`);
  } catch (error) {
    await db.query("rollback").catch(() => {});
    throw error;
  } finally {
    await db.end();
  }

  // 2. The tables, and the super user's row.
  for (const { schema, applied } of await migrate(ownerUrl(), { appVersion: process.env.GITHUB_SHA?.slice(0, 7) ?? "reset" })) {
    console.log(`${schema}: applied ${applied.length ? applied.join(", ") : "nothing"}`);
  }

  // 3. Does the login match the row?
  const check = new Client({ connectionString: ownerUrl() });
  await check.connect();
  try {
    const row = await check.query("select 1 from hms.users where id = $1 and email = $2 and is_super_user", [SUPER_ADMIN.id, SUPER_ADMIN.email]);
    if (!row.rows.length) throw new Error("The migrations did not create the super user's row.");
    const login = await check.query("select 1 from auth.users where id = $1 and email = $2", [SUPER_ADMIN.id, SUPER_ADMIN.email]);
    console.log(login.rows.length
      ? `The super user ${SUPER_ADMIN.email} (id ${SUPER_ADMIN.id}) is in hms.users and in Supabase Auth: they match.`
      : `::warning::hms.users has ${SUPER_ADMIN.email} (id ${SUPER_ADMIN.id}), but Supabase Auth has no login with that id. Create it with: npm run user:create-super`);
  } finally {
    await check.end();
  }
});
