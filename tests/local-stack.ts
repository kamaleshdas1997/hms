import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { ensureAppLogin } from "../scripts/app-login";

/**
 * Settings for the local Supabase, with a database of its own so that tests never
 * touch the development one. The keys come from the running stack, so tests cannot
 * be pointed at a hosted project by mistake.
 */
export function localEnv(database: string) {
  const status = JSON.parse(
    execFileSync("npx", ["supabase", "status", "-o", "json"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }),
  ) as Record<"DB_URL" | "API_URL" | "PUBLISHABLE_KEY" | "SECRET_KEY", string>;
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
}
