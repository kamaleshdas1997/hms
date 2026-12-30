import { scopeOf } from "@/server/auth";
import { issueCreditNote } from "@/server/credit-notes";
import { withDb } from "@/server/db";
import { AppError, ServerBusyError, ForbiddenError } from "@/server/errors";
import { getActor } from "@/server/request";

export const dynamic = "force-dynamic";

/**
 * Issues a credit note. Needs the internet and the credit note permission, because every credit note takes its number
 * from one series for the whole hotel. The same id sent again returns the note already made.
 */
export async function POST(request: Request) {
  const actor = await getActor();
  if (!actor || actor.mustChangePassword) return Response.json({ error: "Log in first." }, { status: 401 });
  const body = await request.json().catch(() => null);
  try {
    const note = await withDb(scopeOf(actor), (db) => issueCreditNote(db, actor, body));
    return Response.json({ note }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof ForbiddenError) return Response.json({ error: "You do not have permission to issue credit notes." }, { status: 403 });
    if (error instanceof AppError) return Response.json({ error: error.message }, { status: 400 });
    if (error instanceof ServerBusyError) return Response.json({ error: error.message }, { status: 503, headers: { "Retry-After": "5" } });
    throw error;
  }
}
