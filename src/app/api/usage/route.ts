import { AppError } from "@/server/errors";
import { getUsage } from "@/server/limits";
import { getActor } from "@/server/request";

export const dynamic = "force-dynamic";

/** What the hotel's plan allows and how much of it is used. */
export async function GET() {
  const actor = await getActor();
  if (!actor || actor.mustChangePassword) return Response.json({ error: "Log in first." }, { status: 401 });
  try {
    return Response.json(await getUsage(actor), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof AppError) return Response.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
