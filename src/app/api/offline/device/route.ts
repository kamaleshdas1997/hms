import { z } from "zod";
import { DeviceError, offlineAccessDays, registerDevice } from "@/server/devices";
import { AppError } from "@/server/errors";
import { getActor } from "@/server/request";

export const dynamic = "force-dynamic";

const body = z.object({ deviceId: z.uuid(), name: z.string().max(200), secret: z.string().min(16).max(200) });

/** A device registers at its first online login. It then may work offline for this hotel. */
export async function POST(request: Request) {
  const actor = await getActor();
  if (!actor || actor.mustChangePassword) return Response.json({ error: "Log in first." }, { status: 401 });
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "That is not a device." }, { status: 400 });
  try {
    return Response.json({ ...(await registerDevice(actor, parsed.data)), offlineDays: offlineAccessDays() });
  } catch (error) {
    if (error instanceof DeviceError) return Response.json({ error: error.message, code: error.code }, { status: 403 });
    if (error instanceof AppError) return Response.json({ error: error.message }, { status: 403 });
    throw error;
  }
}
