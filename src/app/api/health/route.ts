import { sql } from "drizzle-orm";
import { withDb } from "@/server/db";

export const dynamic = "force-dynamic";

/** For the smoke check after a deploy: the app is up and can reach the database. Shows no data. */
export async function GET() {
  try {
    const started = Date.now();
    await withDb({}, (db) => db.execute(sql`select 1`));
    // How long one small transaction took: a database that is far away or busy shows here before people meet error pages.
    return Response.json({ ok: true, release: process.env.BUILD_ID ?? "unknown", dbMs: Date.now() - started }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ ok: false }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
