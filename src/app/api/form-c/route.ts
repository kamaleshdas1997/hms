import { AppError, ServerBusyError, ForbiddenError } from "@/server/errors";
import { exportFormC } from "@/server/form-c";
import { EXPORT_PER_MINUTE, sharedLimit, tooMany } from "@/server/rate-limit";
import { getActor } from "@/server/request";

export const dynamic = "force-dynamic";

/** A CSV of foreign guests' Form C details: `?guestId=…` or `?from=YYYY-MM-DD&to=YYYY-MM-DD`. Needs internet and the permission to view ID details. */
export async function GET(request: Request) {
  const actor = await getActor();
  if (!actor || actor.mustChangePassword) return Response.json({ error: "Log in first." }, { status: 401 });
  const wait = await sharedLimit(["export", actor.userId], EXPORT_PER_MINUTE);
  if (wait !== null) return tooMany(wait);
  const q = new URL(request.url).searchParams;
  try {
    const { csv, filename, incomplete } = await exportFormC(actor, { guestId: q.get("guestId") ?? undefined, from: q.get("from") ?? undefined, to: q.get("to") ?? undefined });
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${filename}"`, "Cache-Control": "no-store",
        // Names are not put in a header: only how many guests still miss details.
        "X-Incomplete-Guests": String(incomplete.length),
      },
    });
  } catch (error) {
    if (error instanceof ForbiddenError) return Response.json({ error: error.message }, { status: 403 });
    if (error instanceof AppError) return Response.json({ error: error.message }, { status: 400 });
    if (error instanceof ServerBusyError) return Response.json({ error: error.message }, { status: 503, headers: { "Retry-After": "5" } });
    throw error;
  }
}
