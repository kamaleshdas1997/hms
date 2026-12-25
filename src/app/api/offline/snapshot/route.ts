import { getActor } from "@/server/request";
import { buildSnapshot } from "@/server/snapshot";
import { AppError } from "@/server/errors";

export const dynamic = "force-dynamic";

/** A device asks for its hotel's working data after login, and again to refresh it. */
export async function GET() {
  const actor = await getActor();
  if (!actor || actor.mustChangePassword) return Response.json({ error: "Log in first." }, { status: 401 });
  try {
    return Response.json(await buildSnapshot(actor), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof AppError) return Response.json({ error: error.message }, { status: 403 });
    throw error;
  }
}
