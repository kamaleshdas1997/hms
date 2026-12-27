import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { Client } from "pg";
import { ensureAppLogin } from "../scripts/app-login";

type Status = Record<"DB_URL" | "API_URL" | "PUBLISHABLE_KEY" | "SECRET_KEY" | "MAILPIT_URL", string>;

/** Addresses and keys of the running local Supabase: in Docker (`npm run supabase:start`), or without it (`npm run local:start`). */
function localStatus(): Status {
  const read = (args: string[], env = {}) =>
    JSON.parse(execFileSync("npx", ["supabase", "status", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], env: { ...process.env, ...env } }));
  try {
    return read(["-o", "json"]) as Status;
  } catch (dockerError) {
    try {
      return (read(["--output-format", "json"], { SUPABASE_EXPERIMENTAL_STACK_ENABLED: "1", SUPABASE_STACK: "hms" }) as { env: Status }).env;
    } catch {
      throw dockerError;
    }
  }
}

/**
 * Settings for the local Supabase, with a database of its own so that tests never
 * touch the development one. The keys come from the running stack, so tests cannot
 * be pointed at a hosted project by mistake.
 */
export function localEnv(database: string) {
  const status = localStatus();
  const direct = new URL(status.DB_URL);
  direct.pathname = `/${database}`;
  direct.search = "?schema=hms";
  const app = new URL(direct);
  app.username = "hms_test_web";
  app.password = "test-only";
  app.search = "";
  return {
    DATABASE_URL: app.href,
    DIRECT_URL: direct.href,
    NEXT_PUBLIC_SUPABASE_URL: status.API_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: status.PUBLISHABLE_KEY,
    SUPABASE_SECRET_KEY: status.SECRET_KEY,
    MAILPIT_URL: status.MAILPIT_URL,
    // A fixed key for tests only. Real keys are made with: openssl rand -base64 32
    PHOTO_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
  };
}

export type LocalEnv = ReturnType<typeof localEnv>;

/** Starts from an empty database and applies every migration. */
export async function rebuildDatabase(env: LocalEnv): Promise<void> {
  const target = new URL(env.DIRECT_URL);
  const name = target.pathname.slice(1);
  target.pathname = "/postgres";
  const server = new Client({ connectionString: target.href });
  await server.connect();
  await server.query(`drop database if exists ${name} with (force)`);
  await server.query(`create database ${name}`);
  await server.end();
  execFileSync("npx", ["prisma", "migrate", "deploy"], {
    env: { ...process.env, ...env },
    stdio: ["ignore", "ignore", "inherit"],
  });
  await ensureAppLogin(env.DIRECT_URL, env.DATABASE_URL);
  await installPasswordHook(env);
}

/**
 * Supabase Auth runs the lockout hook in its own database, "postgres", while the tests
 * build a database of their own. So the hook is installed there too. The migration can
 * be run again without harm.
 */
async function installPasswordHook(env: LocalEnv): Promise<void> {
  const migrations = path.join(import.meta.dirname, "../prisma/migrations");
  const folder = readdirSync(migrations).find((name) => name.endsWith("_lockout"));
  if (!folder) throw new Error("The lockout migration is missing.");
  const target = new URL(env.DIRECT_URL);
  target.pathname = "/postgres";
  target.search = "";
  const auth = new Client({ connectionString: target.href });
  await auth.connect();
  try {
    await auth.query(readFileSync(path.join(migrations, folder, "migration.sql"), "utf8"));
  } finally {
    await auth.end();
  }
}
