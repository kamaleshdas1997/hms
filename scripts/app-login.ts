import { Client, escapeIdentifier, escapeLiteral } from "pg";
import { env } from "../src/server/env";
import { runScript } from "./admin-db";

/** Creates the web app's login from DATABASE_URL, or updates its password. */
export async function ensureAppLogin(directUrl: string, databaseUrl: string): Promise<string> {
  const url = new URL(databaseUrl);
  // Supabase's pooler wants "login.project-ref". The database knows only "login".
  const user = decodeURIComponent(url.username).split(".")[0];
  const password = decodeURIComponent(url.password);
  if (!user || !password) throw new Error("DATABASE_URL needs a user name and a password.");

  const db = new Client({ connectionString: directUrl });
  await db.connect();
  try {
    const { rows } = await db.query(
      `select rolsuper or rolbypassrls or rolname = current_user as unsafe
       from pg_roles where rolname = $1`,
      [user],
    );
    if (rows[0]?.unsafe) {
      throw new Error(
        `DATABASE_URL uses "${user}", which can skip row-level security. Use a separate login.`,
      );
    }
    const role = escapeIdentifier(user);
    await db.query(
      `${rows[0] ? "alter" : "create"} role ${role} login password ${escapeLiteral(password)}`,
    );
    await db.query(`grant hms_app to ${role}`);
    return user;
  } finally {
    await db.end();
  }
}

if (process.argv[1] === import.meta.filename) {
  runScript(async () => {
    const user = await ensureAppLogin(env("DIRECT_URL"), env("DATABASE_URL"));
    console.log(`The web app can now log in to the database as "${user}".`);
  });
}
