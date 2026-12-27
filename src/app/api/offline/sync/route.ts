import "@/server/sync-handlers";
import { DeviceError } from "@/server/devices";
import { AppError, ForbiddenError } from "@/server/errors";
import { SYNC_PER_MINUTE, sharedLimit, tooMany } from "@/server/rate-limit";
import { getActor } from "@/server/request";
import { applyChanges, holdAll } from "@/server/sync";
import { syncBatchSchema } from "@/shared/sync";

export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };

/** A device sends the changes it made while offline. The server checks each one again. */
export async function POST(request: Request) {
  const parsed = syncBatchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "That is not a list of changes." }, { status: 400 });
  const actor = await getActor();
  try {
    if (!actor || actor.mustChangePassword) {
      // Not logged in. If the person has lost access for good, what they did is kept for the
      // owner to review. Otherwise they only need to log in again.
      const results = await holdAll(parsed.data, "The person lost access before these changes reached the server.", true);
      return Response.json({ results, serverTime: new Date().toISOString(), clockSkewSeconds: 0, accessEnded: true }, { headers: NO_STORE });
    }
    // One person's one device: its changes wait on the device until the time is up.
    const wait = await sharedLimit(["sync", actor.userId, parsed.data.deviceId], SYNC_PER_MINUTE);
    if (wait !== null) return tooMany(wait);
    return Response.json(await applyChanges(actor, parsed.data), { headers: NO_STORE });
  } catch (error) {
    if (error instanceof DeviceError) return Response.json({ error: error.message, code: error.code }, { status: 403 });
    if (!actor && error instanceof ForbiddenError) return Response.json({ error: "Log in again to sync." }, { status: 401 });
    if (error instanceof AppError) return Response.json({ error: error.message }, { status: 409 });
    throw error;
  }
}
