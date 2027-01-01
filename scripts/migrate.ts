// Applies the database migrations: `npm run db:migrate` (add `-- --dry-run` to only list what would be applied).
//   1. drizzle/platform  -> the `hms` schema, once.
//   2. drizzle/hotel     -> the schema of every hotel that has been set up, each one on its own.
// Each file and its record in hms.schema_migrations are written in one transaction, so a file is applied wholly or not at all. One run at a
// time (a lock in the database). A file that was applied and has changed since stops the run: undo a migration with a new one, never by editing it.
import { Client } from "pg";
import { HOTEL_DIR, PLATFORM_DIR, applyMigrations, forHotel, migrationFiles, ownerUrl } from "../src/server/migrations";

/** Runs the job, and ends the process with an error when it fails. */
function runScript(main: () => Promise<void>): void {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}

/** Applies every waiting migration. Returns what was (or, on a dry run, would be) applied, by schema. */
export async function migrate(connectionString: string, { dryRun = false, appVersion = "dev" } = {}): Promise<{ schema: string; applied: string[] }[]> {
  const client = new Client({ connectionString });
  await client.connect();
  const done: { schema: string; applied: string[] }[] = [];
  try {
    await client.query("select pg_advisory_lock(hashtextextended('hms:migrate', 1))");
    await client.query("begin");
    done.push({ schema: "hms", applied: await applyMigrations(client, { schema: "hms", files: migrationFiles(PLATFORM_DIR), appVersion, dryRun }) });
    await client.query(dryRun ? "rollback" : "commit");

    // On a database with no platform yet (a first run, or a dry run that rolled the platform back) there are no hotels to migrate.
    const { rows: [found] } = await client.query<{ there: boolean }>("select to_regclass('hms.hotels') is not null as there");
    const { rows: hotels } = found?.there
      ? await client.query<{ id: string; schema_name: string }>("select id, schema_name from hms.hotels where deleted_at is null and status <> 'provisioning' order by schema_name")
      : { rows: [] };
    const files = migrationFiles(HOTEL_DIR);
    for (const hotel of hotels) {
      await client.query("begin");
      try {
        const applied = await applyMigrations(client, { schema: hotel.schema_name, files, render: (sql) => forHotel(sql, hotel.schema_name, hotel.id), appVersion, dryRun });
        await client.query(dryRun ? "rollback" : "commit");
        done.push({ schema: hotel.schema_name, applied });
      } catch (error) {
        await client.query("rollback");
        throw new Error(`The schema ${hotel.schema_name} could not be migrated: ${error instanceof Error ? error.message : error}`);
      }
    }
    return done;
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally {
    await client.query("select pg_advisory_unlock(hashtextextended('hms:migrate', 1))").catch(() => {});
    await client.end();
  }
}

if (process.argv[1] === import.meta.filename) {
  runScript(async () => {
    const dryRun = process.argv.includes("--dry-run");
    const result = await migrate(ownerUrl(), { dryRun, appVersion: process.env.GITHUB_SHA?.slice(0, 7) ?? "dev" });
    for (const { schema, applied } of result) {
      console.log(applied.length ? `${schema}: ${dryRun ? "would apply" : "applied"} ${applied.join(", ")}` : `${schema}: up to date`);
    }
  });
}
