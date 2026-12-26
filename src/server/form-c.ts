import { recordAudit } from "./audit";
import { assertReady, scopeOf, type Actor } from "./auth";
import { withDb } from "./db";
import { AppError, ForbiddenError } from "./errors";
import { formCCsv, type FormCRow } from "@/shared/csv";
import { FORM_C_NOTICE, FOREIGN_KEYS, foreignProblem, isForeign } from "@/shared/foreign-guest";
import { rangeProblem } from "@/shared/reports";

const day = (d: Date) => d.toISOString().slice(0, 10);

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
  const stays = await withDb(scopeOf(actor), (db) =>
    db.booking.findMany({
      where: {
        status: { notIn: ["cancelled", "no_show"] },
        ...(range ? { checkIn: { lte: new Date(range.to) }, checkOut: { gt: new Date(range.from) } } : { guests: { some: { guestId: input.guestId } } }),
      },
      include: { guests: { include: { guest: true } }, nights: { include: { room: { select: { number: true } } } } },
      orderBy: [{ checkIn: "asc" }, { id: "asc" }],
    }),
  );
  const rows: FormCRow[] = [];
  const incomplete = new Set<string>();
  for (const stay of stays) {
    const rooms = [...new Set(stay.nights.map((n) => n.room.number))].join(" / ");
    for (const link of stay.guests) {
      const g = link.guest;
      if (input.guestId && g.id !== input.guestId) continue;
      if (!isForeign(g.nationality)) continue;
      if (foreignProblem(g)) incomplete.add(g.name);
      rows.push({
        name: g.name, nationality: g.nationality, phone: g.phone, roomNumbers: rooms, checkIn: day(stay.checkIn), checkOut: day(stay.checkOut),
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
