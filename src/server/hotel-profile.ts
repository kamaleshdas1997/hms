import { eq } from "drizzle-orm";
import { recordAudit } from "./audit";
import { assertReady, assertWritable, scopeOf, type Actor } from "./auth";
import { withDb } from "./db";
import { AppError, ForbiddenError } from "./errors";
import { hotels } from "./schema";
import { hotelProfileSchema, type HotelProfile } from "@/shared/hotel-profile";

const COLUMNS = {
  name: hotels.name, address: hotels.address, state: hotels.state, gstin: hotels.gstin, website: hotels.website, contactEmail: hotels.contactEmail, currency: hotels.currency,
  timeZone: hotels.timeZone, checkInTime: hotels.checkInTime, checkOutTime: hotels.checkOutTime, gstRegistered: hotels.gstRegistered, pricesIncludeGst: hotels.pricesIncludeGst,
};

export type StoredProfile = {
  [K in keyof HotelProfile]: K extends "gstRegistered" | "pricesIncludeGst" | "name" | "currency" | "timeZone" | "checkInTime" | "checkOutTime"
    ? HotelProfile[K]
    : string | null;
};

/** Anyone who works in the hotel can read its details. */
export async function getProfile(actor: Actor): Promise<StoredProfile> {
  assertReady(actor);
  if (!actor.hotel) throw new AppError("Choose a hotel first.");
  const hotelId = actor.hotel.id;
  const [row] = await withDb(scopeOf(actor), (db) => db.select(COLUMNS).from(hotels).where(eq(hotels.id, hotelId)).limit(1), { retry: true });
  if (!row) throw new AppError("This hotel was not found.");
  return row;
}

/** Needs the hotel details permission. The owner has it, and can give it to managers. */
export async function updateProfile(actor: Actor, input: unknown): Promise<void> {
  assertWritable(actor);
  const hotel = actor.hotel;
  if (!hotel || !actor.permissions.has("hotel.edit")) throw new ForbiddenError();
  const parsed = hotelProfileSchema.safeParse(input);
  if (!parsed.success) throw new AppError(parsed.error.issues[0]!.message);
  const next = parsed.data;
  await withDb(scopeOf(actor), async (db) => {
    const [before] = await db.select(COLUMNS).from(hotels).where(eq(hotels.id, hotel.id)).limit(1);
    if (!before) throw new AppError("This hotel was not found.");
    // A hotel that is not GST registered keeps no GSTIN to be mistaken for one.
    const data = {
      ...next, address: next.address ?? null, state: next.state ?? null, gstin: next.gstRegistered ? next.gstin! : (next.gstin ?? null),
      website: next.website ?? null, contactEmail: next.contactEmail ?? null,
    };
    const { rowCount } = await db.update(hotels).set(data).where(eq(hotels.id, hotel.id));
    if (rowCount !== 1) throw new ForbiddenError();
    const changed = (Object.keys(COLUMNS) as (keyof typeof COLUMNS)[]).filter((key) => before[key] !== data[key]);
    if (!changed.length) return;
    await recordAudit(db, {
      actorId: actor.userId, hotelId: hotel.id, action: "hotel.updated", entityType: "hotel", entityId: hotel.id,
      before: Object.fromEntries(changed.map((k) => [k, before[k]])),
      after: Object.fromEntries(changed.map((k) => [k, data[k]])),
    });
  });
}
