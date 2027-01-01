import { and, eq, gte, inArray, lt } from "drizzle-orm";
import { recordAudit } from "./audit";
import { assertReady, scopeOf, type Actor } from "./auth";
import { withDb } from "./db";
import { assertHistoryAllowed } from "./limits";
import { AppError, ForbiddenError } from "./errors";
import { bills as billsTable, creditNotes as creditNotesTable, devices as devicesTable } from "./schema";
import type { BillSnapshot } from "@/shared/bills";
import { buildGstSummary, type GstSummary, type SummaryBill } from "@/shared/gst-summary";
import { addDays } from "@/shared/bookings";
import { rangeProblem, type Range } from "@/shared/reports";

const dateOf = (day: string) => new Date(`${day}T00:00:00Z`); // for the bills' timestamps, which are exact moments

/**
 * The GST summary for a period, from the bills and credit notes as they were issued (never from the booking as it is
 * now). Owner only, like the other reports.
 */
export async function getGstSummary(actor: Actor, range: Range): Promise<GstSummary & { madeAt: string }> {
  assertReady(actor);
  const hotel = actor.hotel;
  if (!hotel) throw new AppError("Choose a hotel first.");
  if (!actor.permissions.has("report.view")) throw new ForbiddenError();
  const problem = rangeProblem(range);
  if (problem) throw new AppError(problem);
  await assertHistoryAllowed(actor, range);
  // A day more at each end, because the hotel's day is not the server's: the engine keeps only the days in the period.
  const from = dateOf(addDays(range.from, -1));
  const to = new Date(dateOf(addDays(range.to, 1)).getTime() + 86_400_000);

  const rows = await withDb(scopeOf(actor), async (db) => {
    const bills = await db.select().from(billsTable).where(and(inArray(billsTable.status, ["issued", "cancelled"]), gte(billsTable.issuedAt, from), lt(billsTable.issuedAt, to)));
    const joined = await db.select({ note: creditNotesTable, billNumber: billsTable.number, billSnapshot: billsTable.snapshot }).from(creditNotesTable)
      .innerJoin(billsTable, eq(billsTable.id, creditNotesTable.billId)).where(and(gte(creditNotesTable.issuedAt, from), lt(creditNotesTable.issuedAt, to)));
    const notes = joined.map((j) => ({ ...j.note, bill: { number: j.billNumber, snapshot: j.billSnapshot } }));
    const years = [...new Set(bills.map((b) => b.fy).filter((f): f is string => !!f))];
    const known = years.length ? await db.select({ series: billsTable.series, fy: billsTable.fy, seq: billsTable.seq }).from(billsTable).where(and(inArray(billsTable.fy, years), inArray(billsTable.status, ["issued", "cancelled"]))) : [];
    const devices = await db.select({ id: devicesTable.id, name: devicesTable.name }).from(devicesTable);
    await recordAudit(db, { actorId: actor.userId, hotelId: hotel.id, action: "report.view", entityType: "hotel", entityId: hotel.id, after: { gst: true, from: range.from, to: range.to } });
    return { bills, notes, known, devices };
  }, { timeoutMs: 30_000 });

  const deviceName = new Map(rows.devices.map((d) => [d.id, d.name]));
  const bills: SummaryBill[] = rows.bills.flatMap((b) => {
    const snap = b.snapshot as unknown as BillSnapshot | null;
    if (!snap || !b.number || !b.series || !b.fy || b.seq === null || !b.issuedAt) return [];
    return [{
      id: b.id, number: b.number, series: b.series, fy: b.fy, seq: b.seq, issuedAt: b.issuedAt.toISOString(), issuedByName: b.issuedByName,
      deviceName: b.issuedOnDevice ? deviceName.get(b.issuedOnDevice) ?? "" : "", status: b.status,
      gstCharged: snap.gstCharged, gstRemoval: snap.gstRemoval, guestName: snap.guest.name, lines: snap.lines,
      basePaise: snap.totals.basePaise, gstPaise: snap.totals.gstPaise, totalPaise: snap.totals.totalPaise,
    }];
  });
  const creditNotes = rows.notes.map((n) => ({
    id: n.id, number: n.number, issuedAt: n.issuedAt.toISOString(), reason: n.reason, billNumber: n.bill.number ?? "",
    billLines: (n.bill.snapshot as unknown as BillSnapshot | null)?.lines ?? [],
    basePaise: n.basePaise, cgstPaise: n.cgstPaise, sgstPaise: n.sgstPaise, totalPaise: n.totalPaise,
  }));
  const summary = buildGstSummary({
    range, timeZone: hotel.timeZone, bills, creditNotes,
    knownSeqs: rows.known.flatMap((k) => (k.series && k.fy && k.seq !== null ? [{ series: k.series, fy: k.fy, seq: k.seq }] : [])),
  });
  return { ...summary, madeAt: new Date().toISOString() };
}
