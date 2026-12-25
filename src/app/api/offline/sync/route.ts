import { AppError } from "@/server/errors";
import { getActor } from "@/server/request";
import { applyChanges } from "@/server/sync";
import { syncBatchSchema } from "@/shared/sync";

export const dynamic = "force-dynamic";

/** A device sends the changes it made while offline. The server checks each one again. */
export async function POST(request: Request) {
  const actor = await getActor();
  if (!actor || actor.mustChangePassword) return Response.json({ error: "Log in again to sync." }, { status: 401 });
  const parsed = syncBatchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "That is not a list of changes." }, { status: 400 });
  try {
    return Response.json(await applyChanges(actor, parsed.data), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof AppError) return Response.json({ error: error.message }, { status: 409 });
    throw error;
  }
}
