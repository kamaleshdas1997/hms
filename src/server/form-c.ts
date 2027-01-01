import { and, eq, gt, inArray, lte, notInArray, sql } from "drizzle-orm";
import { recordAudit } from "./audit";
import { assertReady, scopeOf, type Actor } from "./auth";
import { withDb } from "./db";
import { loadBookings } from "./bookings";
import { bookingGuests, bookings, guests, rooms } from "./schema";
import { AppError, ForbiddenError } from "./errors";
import { formCCsv, type FormCRow } from "@/shared/csv";
import { FORM_C_NOTICE, FOREIGN_KEYS, foreignProblem, isForeign } from "@/shared/foreign-guest";
import { rangeProblem } from "@/shared/reports";

// The date columns are plain "YYYY-MM-DD" text.
const day = (d: string) => d;

/**
 * The foreign guests of stays in a period (or one guest's stays) with their Form C details, as a CSV. The details
 * include passports, so it needs the permission to view ID details and internet, and each export is in the audit log.
 * The app does not file Form C: the manager does. A guest with details missing is listed by name, so it can be fixed first.
 */
export async function exportFormC(actor: Actor, input: { guestId?: string; from?: string; to?: string }): Promise<{ csv: string; filename: string; incomplete: string[] }> {
  assertReady(actor);
  const hotel = actor.hotel;
  if (!hotel) throw new AppError("Choose a hotel first.");
  if (!actor.permissions.has("guest.view_id")) throw new ForbiddenError("You do not have permission to export guest ID details.");
  const range = input.guestId ? null : { from: input.from ?? "", to: input.to ?? "" };
  if (range) {
    const problem = rangeProblem(range);
    if (problem) throw new AppError(problem);
  }
  // Four queries however many stays there are: the stays with their nights and guest links, then the guests and the rooms.
  const { stays, guestRows, roomNumber } = await withDb(scopeOf(actor), async (db) => {
    const ofGuest = sql`exists (select 1 from ${bookingGuests} where ${bookingGuests.bookingId} = ${bookings.id} and ${bookingGuests.guestId} = ${input.guestId ?? null})`;
    const found = await loadBookings(db, and(
      notInArray(bookings.status, ["cancelled", "no_show"]),
      range ? and(lte(bookings.checkIn, range.to), gt(bookings.checkOut, range.from)) : ofGuest,
    ));
    const guestIds = [...new Set(found.flatMap((s) => s.guests.map((g) => g.guestId)))];
    const roomIds = [...new Set(found.flatMap((s) => s.nights.map((n) => n.roomId)))];
    const guestRows = guestIds.length ? await db.select().from(guests).where(inArray(guests.id, guestIds)) : [];
    const roomRows = roomIds.length ? await db.select({ id: rooms.id, number: rooms.number }).from(rooms).where(inArray(rooms.id, roomIds)) : [];
    return { stays: found, guestRows: new Map(guestRows.map((g) => [g.id, g])), roomNumber: new Map(roomRows.map((r) => [r.id, r.number])) };
  });
  const rows: FormCRow[] = [];
  const incomplete = new Set<string>();
  for (const stay of stays) {
    const roomNumbers = [...new Set(stay.nights.map((n) => roomNumber.get(n.roomId) ?? "?"))].join(" / ");
    for (const link of stay.guests) {
      const g = guestRows.get(link.guestId);
      if (!g) continue;
      if (input.guestId && g.id !== input.guestId) continue;
      if (!isForeign(g.nationality)) continue;
      if (foreignProblem(g)) incomplete.add(g.name);
      rows.push({
        name: g.name, nationality: g.nationality, phone: g.phone, roomNumbers, checkIn: day(stay.checkIn), checkOut: day(stay.checkOut),
        details: Object.fromEntries(FOREIGN_KEYS.map((k) => [k, g[k]])),
      });
    }
  }
  if (input.guestId && rows.length === 0) throw new AppError("That guest is not a foreign guest with a stay to report.");
  const csv = formCCsv(rows, hotel.name, range, FORM_C_NOTICE);
  await withDb(scopeOf(actor), (db) =>
    recordAudit(db, {
      actorId: actor.userId, hotelId: hotel.id, action: "form_c.export", entityType: "hotel", entityId: hotel.id,
      after: { guestId: input.guestId ?? null, from: range?.from ?? null, to: range?.to ?? null, guests: rows.length },
    }),
  );
  return { csv, filename: input.guestId ? `form-c-guest.csv` : `form-c-${range!.from}-to-${range!.to}.csv`, incomplete: [...incomplete] };
}
