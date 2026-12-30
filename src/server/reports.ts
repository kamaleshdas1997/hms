import { recordAudit } from "./audit";
import { assertReady, scopeOf, type Actor } from "./auth";
import { readTogether, withDb } from "./db";
import { AppError, ForbiddenError } from "./errors";
import { toBooking } from "./bookings";
import { listRoomTypes, listRooms } from "./rooms";
import { listRoomStatuses } from "./room-status";
import { assertHistoryAllowed } from "./limits";
import type { PaymentRecord } from "@/shared/payments";
import { repairBlocks } from "@/shared/room-status";
import { buildReport, limitReport, rangeProblem, type LimitedReport, type Range, type ReportData } from "@/shared/reports";
import { type BookingRecord } from "@/shared/bookings";
import { profitPaise, summariseExpenses, type ExpenseSummary } from "@/shared/expenses";

const dateOf = (day: string) => new Date(`${day}T00:00:00Z`);
const dayOf = (value: Date) => value.toISOString().slice(0, 10);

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
      db.device.findMany({ where: { removedAt: null, lastSeenAt: { lt: cutoff } }, select: { name: true, lastSeenAt: true, user: { select: { name: true } } }, orderBy: { lastSeenAt: "asc" } }),
    ),
    spent: await withDb(scopeOf(actor), (db) =>
      db.expense.findMany({ where: { hiddenAt: null, spentOn: { gte: from, lte: to } }, select: { categoryId: true, amountPaise: true, category: { select: { name: true } } } }),
    ),
  }), { timeoutMs: 30_000 });
  const expenses = summariseExpenses(spent.map((e) => ({ categoryId: e.categoryId, categoryName: e.category.name, amountPaise: e.amountPaise, hidden: false })));
  await withDb(scopeOf(actor), (db) =>
    recordAudit(db, { actorId: actor.userId, hotelId: hotel.id, action: "report.view", entityType: "hotel", entityId: hotel.id, after: { from: range.from, to: range.to } }),
  );
  return {
    ...report, madeAt: now.toISOString(), expenses, profitPaise: profitPaise(report.netIncomePaise, expenses.totalPaise),
    staleDevices: devices.map((d) => ({ name: d.name, userName: d.user.name, lastSeenAt: d.lastSeenAt.toISOString() })),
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
      const bookings = await db.booking.findMany({
        where: { OR: [{ nights: { some: { night: { gte: from, lte: to } } } }, { checkIn: { gte: from, lte: to } }, { checkOut: { gte: from, lte: to } }] },
        include: { nights: true, guests: true },
      });
      const ids = bookings.map((b) => b.id);
      const first = await db.payment.findMany({ where: { OR: [{ bookingId: { in: ids } }, { paidOn: { gte: from, lte: to } }] } });
      // A reversal needs the entry it undoes, which may be of another day or booking.
      const have = new Set(first.map((p) => p.id));
      const missing = first.flatMap((p) => (p.reversesId && !have.has(p.reversesId) ? [p.reversesId] : []));
      const originals = missing.length ? await db.payment.findMany({ where: { id: { in: missing } } }) : [];
      return { bookings, payments: [...first, ...originals] };
    }, { timeoutMs: 30_000 }),
    listRooms(actor), listRoomTypes(actor), listRoomStatuses(actor),
  ]);
  const unseen = rows.payments.map((p) => p.bookingId).filter((id) => !rows.bookings.some((b) => b.id === id));
  const named = unseen.length
    ? await withDb(scopeOf(actor), (db) => db.booking.findMany({ where: { id: { in: [...new Set(unseen)] } }, select: { id: true, guestName: true } }), { retry: true })
    : [];
  const report = buildReport({
    range,
    bookings: rows.bookings.map((b) => ({ ...(toBooking(b) as unknown as BookingRecord) })),
    payments: rows.payments.map((p) => ({
      id: p.id, bookingId: p.bookingId, kind: p.kind as PaymentRecord["kind"], amountPaise: p.amountPaise, method: p.method as PaymentRecord["method"],
      paidOn: dayOf(p.paidOn), reversesId: p.reversesId,
    })),
    rooms, roomTypes: types, blocks: repairBlocks(statuses), names: Object.fromEntries(named.map((n) => [n.id, n.guestName])),
  });
  return report;
}
