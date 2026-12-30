import { getDataVersion } from "@/server/data-version";
import { DeviceError, checkDevice } from "@/server/devices";
import { AppError } from "@/server/errors";
import { getActor } from "@/server/request";

export const dynamic = "force-dynamic";

/**
 * A device asks "has anything changed?" before it downloads its snapshot. The answer is one number, the hotel's data
 * version, so that the snapshot is only built when it is not the number the device has.
 */
export async function GET(request: Request) {
  const actor = await getActor();
  if (!actor || actor.mustChangePassword) return Response.json({ error: "Log in first." }, { status: 401 });
  try {
    const deviceId = request.headers.get("x-device-id") ?? "";
    if (!/^[0-9a-f-]{36}$/i.test(deviceId)) throw new DeviceError("device_unknown", "This device is not registered.");
    await checkDevice(actor, deviceId);
    return Response.json({ version: await getDataVersion(actor) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof DeviceError) return Response.json({ error: error.message, code: error.code }, { status: 403 });
    if (error instanceof AppError) return Response.json({ error: error.message }, { status: 403 });
    throw error;
  }
}
