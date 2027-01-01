import { Client } from "pg";
import { schemaNameProblem } from "@/shared/schema-name";
import { AppError } from "./errors";
import { withoutValues } from "./errors";
import { HOTEL_DIR, applyMigrations, forHotel, migrationFiles, ownerUrl } from "./migrations";

/** The advisory lock that makes one hotel at a time: its schema takes locks on the platform tables that every hotel points to. */
export const HOTEL_CREATION_LOCK = 7_301_001;

/**
 * Makes the schema of a hotel and opens the hotel. In ONE transaction, by the login that may create tables (never the app's own
 * `hms_web`): the schema, every hotel migration, their records, and the hotel's status going from `provisioning` to `active`. If any step
 * fails nothing is left half made, the hotel stays as it was, and running this again is safe: a hotel that is already open is left alone.
 */
export async function provisionHotelSchema(hotelId: string, schemaName: string): Promise<void> {
  const problem = schemaNameProblem(schemaName);
  if (problem) throw new AppError(problem);
  const client = new Client({ connectionString: ownerUrl(), connectionTimeoutMillis: 15_000 });
  await client.connect();
  try {
    await client.query("begin");
    // One hotel at a time, so that two tries cannot make the same schema together and no two wait for each other's locks.
    await client.query("select pg_advisory_xact_lock($1)", [HOTEL_CREATION_LOCK]);
    const { rows } = await client.query<{ schema_name: string; status: string }>("select schema_name, status::text from hms.hotels where id = $1", [hotelId]);
    if (!rows[0] || rows[0].schema_name !== schemaName) throw new AppError("This hotel was not found.");
    if (rows[0].status !== "provisioning") {
      await client.query("rollback");
      return; // already open
    }
    await applyMigrations(client, {
      schema: schemaName,
      files: migrationFiles(HOTEL_DIR),
      render: (sql) => forHotel(sql, schemaName, hotelId),
      appVersion: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? "dev",
    });
    await client.query("update hms.hotels set status = 'active' where id = $1 and status = 'provisioning'", [hotelId]);
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => {});
    if (error instanceof AppError) throw error;
    throw new AppError(`The hotel's schema could not be made: ${(withoutValues(error) as Error).message}`);
  } finally {
    await client.end();
  }
}
