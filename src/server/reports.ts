import { and, asc, eq, gte, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import { recordAudit } from "./audit";
import { assertReady, scopeOf, type Actor } from "./auth";
import { readTogether, withDb } from "./db";
import { AppError, ForbiddenError } from "./errors";
import { loadBookings, toBooking } from "./bookings";
import { bookingNights, bookings, devices as devicesTable, expenseCategories, expenses as expensesTable, payments, users } from "./schema";
import { listRoomTypes, listRooms } from "./rooms";
import { listRoomStatuses } from "./room-status";
import { assertHistoryAllowed } from "./limits";
import type { PaymentRecord } from "@/shared/payments";
import { repairBlocks } from "@/shared/room-status";
import { buildReport, limitReport, rangeProblem, type LimitedReport, type Range, type ReportData } from "@/shared/reports";
import { type BookingRecord } from "@/shared/bookings";
import { profitPaise, summariseExpenses, type ExpenseSummary } from "@/shared/expenses";

// The date columns are plain "YYYY-MM-DD" text.
const dateOf = (day: string) => day;

/** A device that has not been in touch for this long is pointed out, because its changes are not in the figures yet. */
export const STALE_DEVICE_HOURS = 24;

export interface ReportReply extends ReportData {
  /** When the figures were worked out. Only what devices had already sent is in them. */
  madeAt: string;
  /** What the hotel spent in the period (hidden expenses left out), and what is left of the net income after it. */
  expenses: ExpenseSummary;
  profitPaise: number;
  /** Devices of the hotel that have not synced recently: what they hold is not in these figures. */
  staleDevices: { name: string; userName: string; lastSeenAt: string }[];
}

/**
 * The owner's figures for a period, worked out here from the server's own data (see docs/reports.md). Only people with
 * the report permission, which is the owner's alone, can ask; everyone else is refused, whatever their screen shows.
 */
export async function getReport(actor: Actor, range: Range, now = new Date()): Promise<ReportReply> {
  assertReady(actor);
  const hotel = actor.hotel;
  if (!hotel) throw new AppError("Choose a hotel first.");
  if (!actor.permissions.has("report.view")) throw new ForbiddenError();
  const from = dateOf(range.from);
  const to = dateOf(range.to);
  const cutoff = new Date(now.getTime() - STALE_DEVICE_HOURS * 3_600_000);
  // Everything the report reads, in one transaction. The audit entry below is written after it, so a second try never writes twice.
  const { report, devices, spent } = await readTogether(scopeOf(actor), async () => ({
    report: await baseReport(actor, range),
    devices: await withDb(scopeOf(actor), (db) =>
      db.select({ name: devicesTable.name, lastSeenAt: devicesTable.lastSeenAt, userName: users.name }).from(devicesTable).innerJoin(users, eq(users.id, devicesTable.userId))
        .where(and(isNull(devicesTable.removedAt), lt(devicesTable.lastSeenAt, cutoff))).orderBy(asc(devicesTable.lastSeenAt)),
    ),
    spent: await withDb(scopeOf(actor), (db) =>
      db.select({ categoryId: expensesTable.categoryId, amountPaise: expensesTable.amountPaise, categoryName: expenseCategories.name }).from(expensesTable)
        .innerJoin(expenseCategories, eq(expenseCategories.id, expensesTable.categoryId))
        .where(and(isNull(expensesTable.hiddenAt), gte(expensesTable.spentOn, from), lte(expensesTable.spentOn, to))),
    ),
  }), { timeoutMs: 30_000 });
  const expenses = summariseExpenses(spent.map((e) => ({ categoryId: e.categoryId, categoryName: e.categoryName, amountPaise: e.amountPaise, hidden: false })));
  await withDb(scopeOf(actor), (db) =>
    recordAudit(db, { actorId: actor.userId, hotelId: hotel.id, action: "report.view", entityType: "hotel", entityId: hotel.id, after: { from: range.from, to: range.to } }),
  );
  return {
    ...report, madeAt: now.toISOString(), expenses, profitPaise: profitPaise(report.netIncomePaise, expenses.totalPaise),
    staleDevices: devices.map((d) => ({ name: d.name, userName: d.userName, lastSeenAt: d.lastSeenAt.toISOString() })),
  };
}

/**
 * The manager's report: occupancy, what was collected and what is owed. Anyone who works in the hotel may ask. It is cut down
 * here, on the server, from the same figures, so no revenue, income, GST or profit reaches a manager's device.
 */
export async function getLimitedReport(actor: Actor, range: Range, now = new Date()): Promise<LimitedReport & { madeAt: string }> {
  assertReady(actor);
  const hotel = actor.hotel;
  if (!hotel) throw new AppError("Choose a hotel first.");
  const report = await readTogether(scopeOf(actor), () => baseReport(actor, range), { timeoutMs: 30_000 });
  await withDb(scopeOf(actor), (db) =>
    recordAudit(db, { actorId: actor.userId, hotelId: hotel.id, action: "report.view_basic", entityType: "hotel", entityId: hotel.id, after: { from: range.from, to: range.to } }),
  );
  return { ...limitReport(report), madeAt: now.toISOString() };
}

/** The figures of a period, with no permission check: the callers above decide who sees what. */
async function baseReport(actor: Actor, range: Range): Promise<ReportData> {
  const problem = rangeProblem(range);
  if (problem) throw new AppError(problem);
  await assertHistoryAllowed(actor, range);
  const from = dateOf(range.from);
  const to = dateOf(range.to);

  const [rows, rooms, types, statuses] = await Promise.all([
    withDb(scopeOf(actor), async (db) => {
      // Stays with a night in the period, and stays whose extra charges fall in it.
      const inRange = (column: typeof bookings.checkIn | typeof bookings.checkOut) => and(gte(column, from), lte(column, to));
      const withNight = sql`exists (select 1 from ${bookingNights} where ${bookingNights.bookingId} = ${bookings.id} and ${bookingNights.night} >= ${from} and ${bookingNights.night} <= ${to})`;
      const touching = or(withNight, inRange(bookings.checkIn), inRange(bookings.checkOut));
      const found = await loadBookings(db, touching);
      // The payments of those bookings are found in the database too, not by sending it thousands of ids.
      const first = await db.select().from(payments).where(or(inArray(payments.bookingId, db.select({ id: bookings.id }).from(bookings).where(touching)), and(gte(payments.paidOn, from), lte(payments.paidOn, to))));
      // A reversal needs the entry it undoes, which may be of another day or booking.
      const have = new Set(first.map((p) => p.id));
      const missing = first.flatMap((p) => (p.reversesId && !have.has(p.reversesId) ? [p.reversesId] : []));
      const originals = missing.length ? await db.select().from(payments).where(inArray(payments.id, missing)) : [];
      return { bookings: found, payments: [...first, ...originals] };
    }, { timeoutMs: 30_000 }),
    listRooms(actor), listRoomTypes(actor), listRoomStatuses(actor),
  ]);
  const seen = new Set(rows.bookings.map((b) => b.id));
  const unseen = rows.payments.map((p) => p.bookingId).filter((id) => !seen.has(id));
  const named = unseen.length
    ? await withDb(scopeOf(actor), (db) => db.select({ id: bookings.id, guestName: bookings.guestName }).from(bookings).where(inArray(bookings.id, [...new Set(unseen)])), { retry: true })
    : [];
  const report = buildReport({
    range,
    bookings: rows.bookings.map((b) => ({ ...(toBooking(b) as unknown as BookingRecord) })),
    payments: rows.payments.map((p) => ({
      id: p.id, bookingId: p.bookingId, kind: p.kind as PaymentRecord["kind"], amountPaise: p.amountPaise, method: p.method as PaymentRecord["method"],
      paidOn: p.paidOn, reversesId: p.reversesId,
    })),
    rooms, roomTypes: types, blocks: repairBlocks(statuses), names: Object.fromEntries(named.map((n) => [n.id, n.guestName])),
  });
  return report;
}
