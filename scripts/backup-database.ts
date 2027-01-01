// Copies the app's tables to private storage before migrations change them: `npm run db:backup`. The deploy runs it and stops if
// it fails. It does nothing when no migration is waiting. This is a quick way back from a bad migration, not the daily backup
// (#19): it lives in the same Supabase project. Never save it as a GitHub artifact, because this repository is public.
import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { env } from "../src/server/env";
import { runScript } from "./admin-db";

const BUCKET = "db-backups";
/** The copies hold guest details, so they are not kept for long. */
export const KEEP_DAYS = 14;

export interface BackupStore {
  put(name: string, bytes: Uint8Array): Promise<void>;
  list(): Promise<string[]>;
  remove(names: string[]): Promise<void>;
}

/**
 * Migrations that this database has not finished: the platform's that `hms.schema_migrations` does not list for `hms`, and the hotel's
 * that some hotel's schema lacks. Whether the app's schema exists at all is `empty`.
 */
export async function waitingMigrations(connectionString: string, folder = "drizzle/platform", hotelFolder = "drizzle/hotel"): Promise<{ waiting: string[]; empty: boolean }> {
  const names = (dir: string) => readdirSync(dir).filter((f) => f.endsWith(".sql")).map((f) => f.replace(/\.sql$/, "")).sort();
  const all = names(folder);
  const db = new Client({ connectionString });
  await db.connect();
  try {
    const { rows: [found] } = await db.query<{ there: boolean }>("select to_regclass('hms.schema_migrations') is not null as there");
    if (!found!.there) return { waiting: all, empty: true };
    const { rows } = await db.query<{ name: string }>("select name from hms.schema_migrations where schema_name = 'hms'");
    const done = new Set(rows.map((r) => r.name));
    const waiting = all.filter((name) => !done.has(name));
    // A hotel migration is waiting while some hotel that is set up has not had it.
    const { rows: [hotels] } = await db.query<{ n: number }>("select count(*)::int as n from hms.hotels where deleted_at is null and status <> 'provisioning'");
    const { rows: applied } = await db.query<{ name: string; n: number }>("select name, count(*)::int as n from hms.schema_migrations where schema_name <> 'hms' group by name");
    const byName = new Map(applied.map((r) => [r.name, r.n]));
    if (existsSync(hotelFolder)) waiting.push(...names(hotelFolder).filter((name) => (byName.get(name) ?? 0) < (hotels?.n ?? 0)).map((name) => `hotel/${name}`));
    return { waiting, empty: false };
  } finally {
    await db.end();
  }
}

export const backupName = (now: Date) => `hms-${now.toISOString().replace(/[:.]/g, "-")}.dump`;

/** The copies past their time. The newest always stays. */
export function expiredBackups(names: string[], now: Date): string[] {
  const oldest = backupName(new Date(now.getTime() - KEEP_DAYS * 86_400_000));
  return names.filter((n) => /^hms-.*\.dump$/.test(n)).sort().slice(0, -1).filter((n) => n < oldest);
}

/** Runs pg_dump of the same version as the server, in a container, because it refuses a newer server. */
export async function dump(connectionString: string): Promise<Uint8Array> {
  const db = new Client({ connectionString });
  await db.connect();
  const { rows: [row] } = await db.query<{ v: string }>("select current_setting('server_version_num') as v");
  await db.end();
  const url = new URL(connectionString);
  const folder = await mkdtemp(path.join(tmpdir(), "hms-backup-"));
  const file = path.join(folder, "hms.dump");
  try {
    await promisify(execFile)("docker", [
      "run", "--rm", "--network", "host", "-v", `${folder}:/out`,
      "-e", "PGHOST", "-e", "PGPORT", "-e", "PGUSER", "-e", "PGPASSWORD", "-e", "PGDATABASE",
      `postgres:${Math.floor(Number(row!.v) / 10_000)}`, "pg_dump", "--schema=hms", "--format=custom", "--no-owner", "--file=/out/hms.dump",
    ], {
      env: {
        ...process.env, PGHOST: url.hostname, PGPORT: url.port || "5432", PGUSER: decodeURIComponent(url.username),
        PGPASSWORD: decodeURIComponent(url.password), PGDATABASE: url.pathname.slice(1),
      },
    });
    if ((await stat(file)).size === 0) throw new Error("The backup is empty.");
    return readFileSync(file);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

export async function backUp(connectionString: string, store: BackupStore, now = new Date(), take = dump, folder?: string): Promise<string> {
  const { waiting, empty } = await waitingMigrations(connectionString, folder);
  if (!waiting.length) return "No migration is waiting, so no backup is needed.";
  if (empty) return "The database is new, so there is nothing to back up.";
  const name = backupName(now);
  const bytes = await take(connectionString);
  await store.put(name, bytes);
  const old = expiredBackups(await store.list(), now);
  if (old.length) await store.remove(old);
  return `Saved ${name} (${Math.ceil(bytes.length / 1024)} KB) before ${waiting.length} migration(s). Erased ${old.length} old backup(s).`;
}

async function supabaseStore(): Promise<BackupStore> {
  const storage = createClient(env("NEXT_SUPABASE_URL"), env("SUPABASE_SECRET_KEY"), { auth: { persistSession: false } }).storage;
  const { data: found } = await storage.getBucket(BUCKET);
  if (found?.public) throw new Error(`The bucket ${BUCKET} is public. Make it private in the Supabase dashboard first.`);
  if (!found) {
    const { error } = await storage.createBucket(BUCKET, { public: false });
    if (error) throw new Error(`The backup bucket could not be made: ${error.message}`);
  }
  const bucket = storage.from(BUCKET);
  return {
    async put(name, bytes) {
      const { error } = await bucket.upload(name, bytes, { contentType: "application/octet-stream", upsert: false });
      if (error) throw new Error(`The backup could not be stored: ${error.message}`);
    },
    async list() {
      const { data, error } = await bucket.list("", { limit: 1000 });
      if (error) throw new Error(`The backups could not be listed: ${error.message}`);
      return data.map((f) => f.name);
    },
    async remove(names) {
      const { error } = await bucket.remove(names);
      if (error) throw new Error(`Old backups could not be erased: ${error.message}`);
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runScript(async () => console.log(await backUp(env("DIRECT_URL"), await supabaseStore())));
}
