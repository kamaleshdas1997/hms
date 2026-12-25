import { assertReady, type Actor } from "./auth";
import { AppError } from "./errors";
import type { Snapshot } from "@/shared/offline";

/**
 * The selected hotel's working data for a device. Later tasks add their tables here (rooms,
 * bookings, prices, GST brackets) and must keep to the window: this is what is kept offline.
 */
export async function buildSnapshot(actor: Actor, now = new Date()): Promise<Snapshot> {
  assertReady(actor);
  const hotel = actor.hotel;
  if (!hotel) throw new AppError("Choose a hotel first.");
  // Bookings will be limited to keepWindow(now, hotel.timeZone) when they exist.
  return {
    takenAt: now.toISOString(),
    hotel: { id: hotel.id, name: hotel.name, timeZone: hotel.timeZone },
    user: { id: actor.userId, name: actor.name, role: actor.isSuperUser ? "super" : hotel.role },
    permissions: [...actor.permissions].sort(),
    rooms: [],
    bookings: [],
    prices: [],
    gstBrackets: [],
    settings: [{ key: "timeZone", value: hotel.timeZone }],
  };
}
