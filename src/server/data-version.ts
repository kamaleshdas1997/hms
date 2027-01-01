import { eq } from "drizzle-orm";
import { assertReady, scopeOf, type Actor } from "./auth";
import { withDb } from "./db";
import { AppError } from "./errors";
import { hotelDataVersions } from "./schema";

/**
 * The number that goes up whenever something changes in the hotel that a device keeps a copy of (see the data_versions
 * migration). 0 for a hotel where nothing has changed since the number was introduced. One small read.
 */
export async function getDataVersion(actor: Actor): Promise<number> {
  assertReady(actor);
  const hotel = actor.hotel;
  if (!hotel) throw new AppError("Choose a hotel first.");
  const [row] = await withDb(scopeOf(actor), (db) => db.select({ version: hotelDataVersions.version }).from(hotelDataVersions).where(eq(hotelDataVersions.hotelId, hotel.id)).limit(1), { retry: true });
  return Number(row?.version ?? 0);
}
