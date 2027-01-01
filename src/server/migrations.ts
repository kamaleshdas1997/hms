import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { ClientBase } from "pg";

/**
 * The migrations are plain SQL files in two folders: `drizzle/platform`, applied once to the `hms` schema, and `drizzle/hotel`, applied once
 * to the schema of every hotel (the whole folder to a new hotel, so that new and old hotels end up the same). Every file that was applied is
 * recorded in `hms.schema_migrations` with its checksum, in the same transaction as the file itself.
 */
export const PLATFORM_DIR = path.join(process.cwd(), "drizzle", "platform");
export const HOTEL_DIR = path.join(process.cwd(), "drizzle", "hotel");

export interface MigrationFile { name: string; sql: string; checksum: string }

/** The migrations of a folder, in the order of their names (0000_…, 0001_…). */
export function migrationFiles(dir: string): MigrationFile[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => {
      const sql = readFileSync(path.join(dir, f), "utf8");
      // Line endings do not count, so a checkout on Windows and one on Linux give the same checksum.
      const checksum = createHash("sha256").update(sql.replace(/\r\n/g, "\n")).digest("hex");
      return { name: f.replace(/\.sql$/, ""), sql, checksum };
    });
}

/** A hotel migration for one hotel: its schema and its id put in where the file has __SCHEMA__ and __HOTEL_ID__. Both were checked before. */
export function forHotel(sql: string, schema: string, hotelId: string): string {
  if (!/^[a-z][a-z0-9_]{2,39}$/.test(schema)) throw new Error("That is not a schema name.");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(hotelId)) throw new Error("That is not a hotel id.");
  return sql.replaceAll("__SCHEMA__", schema).replaceAll("__HOTEL_ID__", hotelId);
}

/** The login that may create schemas and tables: PROVISIONER_URL when it is set, otherwise the migration owner's DIRECT_URL. */
export function ownerUrl(): string {
  const raw = process.env.PROVISIONER_URL || process.env.DIRECT_URL;
  if (!raw) throw new Error("PROVISIONER_URL or DIRECT_URL is not set. See .env.example.");
  const url = new URL(raw);
  url.searchParams.delete("schema");
  return url.href;
}

/** What has been applied to a schema: name to checksum. Empty before the platform's first migration has made the table. */
export async function appliedIn(client: ClientBase, schema: string): Promise<Map<string, string>> {
  const { rows: there } = await client.query<{ t: string | null }>("select to_regclass('hms.schema_migrations')::text as t");
  if (!there[0]?.t) return new Map();
  const { rows } = await client.query<{ name: string; checksum: string }>("select name, checksum from hms.schema_migrations where schema_name = $1", [schema]);
  return new Map(rows.map((r) => [r.name, r.checksum]));
}

export interface ApplyOptions {
  /** `hms` for the platform, or a hotel's schema. */
  schema: string;
  files: MigrationFile[];
  /** Turns a file's text into what is run (for a hotel: the schema and the hotel id put in). */
  render?: (sql: string) => string;
  appVersion?: string;
  /** List what would be applied and change nothing. */
  dryRun?: boolean;
}

/**
 * Applies the files that have not been applied to the schema, each with its record. The caller holds the transaction. A file that was
 * applied and has changed since is an error, never run again: a migration that has been applied is not edited (undo it with a new one).
 */
export async function applyMigrations(client: ClientBase, { schema, files, render = (s) => s, appVersion = "dev", dryRun = false }: ApplyOptions): Promise<string[]> {
  const done = await appliedIn(client, schema);
  const ran: string[] = [];
  for (const file of files) {
    const before = done.get(file.name);
    if (before !== undefined) {
      if (before !== file.checksum) throw new Error(`The migration ${file.name} was applied to ${schema} and has been changed since. Undo it with a new migration instead of editing it.`);
      continue;
    }
    ran.push(file.name);
    if (dryRun) continue;
    await client.query(render(file.sql));
    await client.query("insert into hms.schema_migrations (schema_name, name, checksum, app_version) values ($1, $2, $3, $4)", [schema, file.name, file.checksum, appVersion]);
  }
  return ran;
}
