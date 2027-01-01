import { asc, eq, inArray } from "drizzle-orm";
import { recordAudit } from "./audit";
import { assertReady, scopeOf, type Actor } from "./auth";
import { assertNewEntry } from "./conflicts";
import { withDb, type Db } from "./db";
import { AppError, ForbiddenError } from "./errors";
import { HeldForOwner, registerSyncTable } from "./sync";
import { bookingTotals } from "@/shared/bookings";
import { balance, paymentSchema, type PaymentData, type PaymentRecord } from "@/shared/payments";
import type { Day } from "@/shared/offline";
import { loadBookings, toBooking } from "./bookings";
import { bookings, payments } from "./schema";

// The date columns are plain "YYYY-MM-DD" text.
const dayOf = (value: string): Day => value;
const dateOf = (value: Day): string => value;

function viewer(actor: Actor) {
  assertReady(actor);
  if (!actor.hotel) throw new AppError("Choose a hotel first.");
  return actor.hotel;
}

type Row = { id: string; bookingId: string; kind: string; amountPaise: number; method: string; paidOn: string; note: string; reason: string; reversesId: string | null; recordedByName: string; recordedBy: string; createdAt: Date };
const toPayment = (r: Row, hotelId: string): PaymentRecord => ({
  id: r.id, bookingId: r.bookingId, kind: r.kind as PaymentData["kind"], amountPaise: r.amountPaise, method: r.method as PaymentData["method"],
  paidOn: dayOf(r.paidOn), note: r.note, reason: r.reason, reversesId: r.reversesId, recordedByName: r.recordedByName,
  hotelId, updatedAt: r.createdAt.toISOString(), recordedBy: r.recordedBy, createdAt: r.createdAt.toISOString(),
});

/** The entries of the given bookings (all, when none are named), oldest first. */
export async function listPayments(actor: Actor, bookingIds?: string[]): Promise<PaymentRecord[]> {
  const hotel = viewer(actor);
  if (bookingIds && !bookingIds.length) return [];
  const rows = await withDb(scopeOf(actor), (db) =>
    db.select().from(payments).where(bookingIds ? inArray(payments.bookingId, bookingIds) : undefined).orderBy(asc(payments.createdAt), asc(payments.id)),
  );
  return rows.map((r) => toPayment(r, hotel.id));
}

/**
 * Adds one entry to a booking's ledger. Entries are never changed: sending the same id again is told it was already
 * recorded. Two devices adding entries both keep theirs. An overpayment is allowed and flagged in the audit log.
 */
export async function addPaymentEntry(db: Db, actor: Actor, input: unknown, deviceTime?: Date): Promise<void> {
  const hotel = viewer(actor);
  const parsed = paymentSchema.safeParse(input);
  if (!parsed.success) throw new AppError(parsed.error.issues[0]?.message ?? "That payment is not valid.");
  const e = parsed.data;
  if (e.kind === "refund" ? !actor.permissions.has("payment.refund") : !actor.permissions.has("payment.record")) throw new ForbiddenError();
  assertNewEntry((await db.select({ id: payments.id }).from(payments).where(eq(payments.id, e.id)).limit(1))[0] ?? null, "payment entry");

  const [booking] = await loadBookings(db, eq(bookings.id, e.bookingId));
  if (!booking || booking.hotelId !== hotel.id) throw new AppError("That booking does not exist.");
  const before = await db.select().from(payments).where(eq(payments.bookingId, e.bookingId));
  const entries = before.map((r) => toPayment(r, hotel.id));

  if (e.kind === "reversal") {
    const original = entries.find((x) => x.id === e.reversesId);
    if (!original) throw new AppError("The entry to reverse is not on this booking.");
    if (original.kind === "reversal") throw new AppError("A reversal cannot be reversed. Add a new entry instead.");
    if (original.kind === "refund" && !actor.permissions.has("payment.refund")) throw new ForbiddenError();
    if (entries.some((x) => x.reversesId === original.id)) throw new AppError("This entry was already reversed.");
    if (e.amountPaise !== original.amountPaise) throw new AppError("A reversal undoes the whole entry.");
  } else if (e.reversesId) {
    throw new AppError("Only a reversal names an entry.");
  }
  if (e.kind === "refund") {
    const problem = refundProblem(e, entries);
    if (problem) throw new AppError(problem);
  }
  const made = await db.insert(payments).values({
      id: e.id, hotelId: hotel.id, bookingId: e.bookingId, kind: e.kind, amountPaise: e.amountPaise, method: e.method, paidOn: dateOf(e.paidOn),
      note: e.note, reason: e.reason, reversesId: e.reversesId ?? null, recordedBy: actor.userId, recordedByName: actor.name, deviceTime: deviceTime ?? null,
  }).onConflictDoNothing();
  if (made.rowCount !== 1) throw new ForbiddenError();
  await recordAudit(db, {
    actorId: actor.userId, hotelId: hotel.id, action: `payment.${e.kind}`, entityType: "booking", entityId: e.bookingId,
    after: { entryId: e.id, amountPaise: e.amountPaise, method: e.method, reverses: e.reversesId ?? undefined, reason: e.reason || undefined },
  });
  const total = bookingTotals(toBooking(booking).nights).totalPaise;
  const after = balance(total, [...entries, { ...e, reversesId: e.reversesId ?? null }]);
  if (after.status === "overpaid") {
    await recordAudit(db, { actorId: actor.userId, hotelId: hotel.id, action: "payment.overpaid", entityType: "booking", entityId: e.bookingId, after: { advancePaise: after.advancePaise } });
  }
}

/** Refunds cannot total more than the money received. (#36) */
export function refundProblem(entry: Pick<PaymentData, "kind" | "amountPaise" | "reason" | "id">, existing: Pick<PaymentData, "id" | "kind" | "amountPaise" | "reversesId">[]): string | null {
  if (entry.kind !== "refund") return null;
  if (!entry.reason.trim()) return "Give a reason for the refund.";
  const paid = existing.filter((x) => x.kind === "payment").reduce((s, x) => s + x.amountPaise, 0);
  const reversedPayments = existing.filter((x) => x.kind === "reversal").reduce((s, x) => s + (existing.find((o) => o.id === x.reversesId)?.kind === "payment" ? x.amountPaise : 0), 0);
  const refunded = existing.filter((x) => x.kind === "refund" && !existing.some((r) => r.reversesId === x.id)).reduce((s, x) => s + x.amountPaise, 0);
  const available = paid - reversedPayments - refunded;
  if (entry.amountPaise > available) return "Refunds cannot be more than the money paid.";
  return null;
}

registerSyncTable("payments", {
  permission: "payment.record",
  async apply(db, actor, change) {
    if (change.op === "delete") throw new AppError("A payment entry is never removed. Add a reversing entry instead.");
    try {
      await addPaymentEntry(db, actor, { ...(change.record ?? {}), id: change.recordId }, new Date(change.deviceTime));
    } catch (error) {
      // Refunds made on two devices can together be more than was paid: the owner is shown it to settle.
      if (change.record?.kind === "refund" && error instanceof AppError && /more than the money paid/.test(error.message)) {
        throw new HeldForOwner("Refunds on this booking add up to more than the money paid. The owner will review this refund.");
      }
      throw error;
    }
  },
});
