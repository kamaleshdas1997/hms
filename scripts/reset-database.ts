// Wipes the dev database completely and builds it again: `npm run db:reset` with CONFIRM_WIPE=WIPE. Used by the manual workflow
// `.github/workflows/reset-dev-database.yml`, never by a deploy.
//   1. Drops every hotel's schema, the `hms` schema, and any table left in `public` (a leftover of older versions).
//   2. Deletes every login in Supabase Auth.
//   3. Applies all the migrations: the platform's (no hotel exists yet, so no hotel schema).
//   4. Creates the super user's login in Supabase Auth with the fixed id of src/shared/super-admin.ts (admin@hms.com), which is the id of the
//      row that the migration 0001_super_admin.sql put in `hms.users`. A login cannot be made by SQL, so this step does it; the first
//      password comes from SUPER_ADMIN_PASSWORD.
// It never prints the password, because the logs of a public repository are public. The super user must change it at the first login.
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { env } from "../src/server/env";
import { ownerUrl } from "../src/server/migrations";
import { SUPER_ADMIN } from "../src/shared/super-admin";
import { migrate } from "./migrate";

const PASSWORD_RULE = "Use at least 10 characters, with a letter and a number.";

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
  const password = env("SUPER_ADMIN_PASSWORD");
  if (password.length < 10 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) throw new Error(`SUPER_ADMIN_PASSWORD is too weak. ${PASSWORD_RULE}`);

  const auth = createClient(env("NEXT_SUPABASE_URL"), env("SUPABASE_SECRET_KEY"), { auth: { persistSession: false, autoRefreshToken: false } }).auth.admin;

  // 1. The database.
  const db = new Client({ connectionString: ownerUrl() });
  await db.connect();
  try {
    const hasHotels = (await db.query("select to_regclass('hms.hotels') is not null as there")).rows[0].there as boolean;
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

  // 2. The logins.
  let removed = 0;
  for (;;) {
    const { data, error } = await auth.listUsers({ page: 1, perPage: 200 });
    if (error) throw error;
    if (!data.users.length) break;
    for (const user of data.users) {
      const done = await auth.deleteUser(user.id);
      if (done.error) throw done.error;
      removed += 1;
    }
  }
  console.log(`Deleted ${removed} login(s) in Supabase Auth.`);

  // 3. The tables.
  for (const { schema, applied } of await migrate(ownerUrl(), { appVersion: process.env.GITHUB_SHA?.slice(0, 7) ?? "reset" })) {
    console.log(`${schema}: applied ${applied.length ? applied.join(", ") : "nothing"}`);
  }

  // 4. The super user: the row came with the migration, and the login is made with the same id.
  const check = new Client({ connectionString: ownerUrl() });
  await check.connect();
  try {
    const { rows } = await check.query("select 1 from hms.users where id = $1 and email = $2 and is_super_user", [SUPER_ADMIN.id, SUPER_ADMIN.email]);
    if (!rows.length) throw new Error("The migrations did not create the super user's row.");
  } finally {
    await check.end();
  }
  const made = await auth.createUser({ id: SUPER_ADMIN.id, email: SUPER_ADMIN.email, password, email_confirm: true });
  if (made.error) throw made.error;
  console.log(`The super user (${SUPER_ADMIN.email}, id ${SUPER_ADMIN.id}) has a login that matches its row. They must choose a new password at the first login.`);
});
