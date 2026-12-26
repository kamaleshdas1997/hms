import { withDb } from "@/server/db";

export const dynamic = "force-dynamic";

/** For the smoke check after a deploy: the app is up and can reach the database. Shows no data. */
export async function GET() {
  try {
    await withDb({}, (db) => db.$queryRaw`select 1`);
    return Response.json({ ok: true, release: process.env.BUILD_ID ?? "unknown" }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ ok: false }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
