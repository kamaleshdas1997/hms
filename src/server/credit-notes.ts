import { recordAudit } from "./audit";
import { assertReady, scopeOf, type Actor } from "./auth";
import { withDb, type Db } from "./db";
import { AppError, ForbiddenError } from "./errors";
import { financialYear, MAX_SERIAL } from "@/shared/bill-number";
import type { BillSnapshot } from "@/shared/bills";
import {
  buildCreditNoteSnapshot, creditNoteRequestSchema, CREDIT_NOTE_PREFIX, splitCredit, type CreditNoteRecord, type CreditNoteSnapshot,
} from "@/shared/credit-notes";
import { dayOf } from "@/shared/offline";

function viewer(actor: Actor) {
  assertReady(actor);
  if (!actor.hotel) throw new AppError("Choose a hotel first.");
  return actor.hotel;
}

type Row = {
  id: string; billId: string; number: string; reason: string; basePaise: number; cgstPaise: number; sgstPaise: number; totalPaise: number;
  coversAll: boolean; issuedAt: Date; issuedByName: string; snapshot: unknown;
};
const toRecord = (r: Row, hotelId: string): CreditNoteRecord => ({
  id: r.id, hotelId, updatedAt: r.issuedAt.toISOString(), billId: r.billId, number: r.number, reason: r.reason, basePaise: r.basePaise,
  cgstPaise: r.cgstPaise, sgstPaise: r.sgstPaise, totalPaise: r.totalPaise, coversAll: r.coversAll, issuedAt: r.issuedAt.toISOString(),
  issuedByName: r.issuedByName, snapshot: r.snapshot as CreditNoteSnapshot,
});

/** The hotel's credit notes, newest first. */
export async function listCreditNotes(actor: Actor): Promise<CreditNoteRecord[]> {
  const hotel = viewer(actor);
  const rows = await withDb(scopeOf(actor), (db) => db.creditNote.findMany({ orderBy: [{ issuedAt: "desc" }, { id: "asc" }] }), { retry: true });
  return rows.map((r) => toRecord(r, hotel.id));
}

/**
 * Cancels an issued bill, wholly or in part, without changing it. It needs the credit note permission and the internet,
 * because every credit note takes its number from one series for the whole hotel. When the notes together cover the
 * whole bill, the bill is marked cancelled, which lets the stay have a corrected bill. Sending the same id again
 * returns the note already made.
 */
export async function issueCreditNote(db: Db, actor: Actor, input: unknown, now = new Date()): Promise<CreditNoteRecord> {
  const hotel = viewer(actor);
  if (!actor.permissions.has("bill.credit_note")) throw new ForbiddenError();
  const parsed = creditNoteRequestSchema.safeParse(input);
  if (!parsed.success) throw new AppError(parsed.error.issues[0]?.message ?? "That credit note is not valid.");
  const request = parsed.data;

  const again = await db.creditNote.findUnique({ where: { id: request.id } });
  if (again) {
    if (again.hotelId !== hotel.id) throw new ForbiddenError();
    return toRecord(again, hotel.id);
  }
  // One at a time for this bill, so two people cannot together credit more than the bill.
  await db.$executeRaw`select pg_advisory_xact_lock(hashtextextended(${request.billId}, 3))`;
  const bill = await db.bill.findUnique({ where: { id: request.billId } });
  if (!bill || bill.hotelId !== hotel.id) throw new AppError("That bill does not exist.");
  if (bill.status === "cancelled") throw new AppError("This bill has already been credited in full.");
  if (bill.status !== "issued" || !bill.snapshot || !bill.number || !bill.issuedAt) throw new AppError("Only an issued bill can have a credit note.");
  const snapshot = bill.snapshot as unknown as BillSnapshot;
  const earlier = await db.creditNote.findMany({ where: { billId: bill.id } });

  let split;
  try {
    split = splitCredit({ totalPaise: snapshot.totals.totalPaise, gstPaise: snapshot.totals.gstPaise }, earlier, request.amountPaise);
  } catch (error) {
    throw new AppError((error as Error).message);
  }

  const profile = await db.hotel.findUnique({ where: { id: hotel.id }, select: { timeZone: true } });
  const fy = financialYear(dayOf(now, profile?.timeZone ?? "Asia/Kolkata"));
  // One series for the hotel, in order, restarting each 1 April.
  await db.$executeRaw`select pg_advisory_xact_lock(hashtextextended(${`${hotel.id}:cn:${fy}`}, 4))`;
  const last = await db.creditNote.aggregate({ where: { fy }, _max: { seq: true } });
  const seq = (last._max.seq ?? 0) + 1;
  if (seq > MAX_SERIAL) throw new AppError("This hotel has used all its credit note numbers for the year.");
  const number = `${CREDIT_NOTE_PREFIX}-${fy}-${String(seq).padStart(6, "0")}`;

  const amounts = { basePaise: split.basePaise, cgstPaise: split.cgstPaise, sgstPaise: split.sgstPaise, totalPaise: split.totalPaise };
  const note = buildCreditNoteSnapshot({ number, issuedAt: now.toISOString(), bill: snapshot, reason: request.reason, amounts, coversAll: split.coversAll });
  const made = await db.creditNote.createMany({
    skipDuplicates: true,
    data: {
      id: request.id, hotelId: hotel.id, billId: bill.id, number, fy, seq, reason: request.reason, ...amounts, coversAll: split.coversAll,
      snapshot: note as never, issuedBy: actor.userId, issuedByName: actor.name, issuedAt: now,
    },
  });
  if (made.count !== 1) throw new ForbiddenError();
  await recordAudit(db, {
    actorId: actor.userId, hotelId: hotel.id, action: "bill.credit_note", entityType: "booking", entityId: bill.bookingId,
    after: { creditNoteId: request.id, number, billNumber: bill.number, totalPaise: amounts.totalPaise, gstPaise: amounts.cgstPaise + amounts.sgstPaise, reason: request.reason, coversAll: split.coversAll },
  });
  if (split.coversAll) {
    const changed = await db.bill.updateMany({ where: { id: bill.id, hotelId: hotel.id, status: "issued" }, data: { status: "cancelled", updatedAt: now } });
    if (changed.count !== 1) throw new ForbiddenError();
    await recordAudit(db, {
      actorId: actor.userId, hotelId: hotel.id, action: "bill.cancelled", entityType: "booking", entityId: bill.bookingId,
      after: { billId: bill.id, billNumber: bill.number, creditNoteNumber: number },
    });
  }
  const saved = await db.creditNote.findUniqueOrThrow({ where: { id: request.id } });
  return toRecord(saved, hotel.id);
}
