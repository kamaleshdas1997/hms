import { AppError, ForbiddenError, ServerBusyError } from "@/server/errors";
import { revealIdNumber } from "@/server/guests";
import { getActor } from "@/server/request";

export const dynamic = "force-dynamic";

/** The full ID number of a guest, for someone with the permission to view ID photos. Every look is in the audit log, and nothing is cached. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const actor = await getActor();
  if (!actor || actor.mustChangePassword) return Response.json({ error: "Log in first." }, { status: 401 });
  const { id } = await params;
  try {
    return Response.json(await revealIdNumber(actor, id), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof ForbiddenError) return Response.json({ error: error.message }, { status: 403 });
    if (error instanceof AppError) return Response.json({ error: error.message }, { status: 400 });
    if (error instanceof ServerBusyError) return Response.json({ error: error.message }, { status: 503, headers: { "Retry-After": "5" } });
    throw error;
  }
}
