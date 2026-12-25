import { DeviceError, offlineAccessDays } from "@/server/devices";
import { checkDevice } from "@/server/devices";
import { AppError } from "@/server/errors";
import { getActor } from "@/server/request";
import { buildSnapshot } from "@/server/snapshot";

export const dynamic = "force-dynamic";

/** A device asks for its hotel's working data after login, and again to refresh it. */
export async function GET(request: Request) {
  const actor = await getActor();
  if (!actor || actor.mustChangePassword) return Response.json({ error: "Log in first." }, { status: 401 });
  try {
    const deviceId = request.headers.get("x-device-id") ?? "";
    if (!/^[0-9a-f-]{36}$/i.test(deviceId)) throw new DeviceError("device_unknown", "This device is not registered.");
    await checkDevice(actor, deviceId);
    const snapshot = { ...(await buildSnapshot(actor, new Date(), deviceId)), offlineDays: offlineAccessDays() };
    return Response.json(snapshot, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof DeviceError) return Response.json({ error: error.message, code: error.code }, { status: 403 });
    if (error instanceof AppError) return Response.json({ error: error.message }, { status: 403 });
    throw error;
  }
}
