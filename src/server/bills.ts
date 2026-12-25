import { recordAudit } from "./audit";
import { assertReady, scopeOf, type Actor } from "./auth";
import { mergeFields, NeedsAttention } from "./conflicts";
import { withDb, type Db } from "./db";
import { AppError, ForbiddenError } from "./errors";
import { registerSyncTable } from "./sync";
import { toBooking } from "./bookings";
import { formatBillNumber, financialYear, CLOCK_TOLERANCE_MINUTES } from "@/shared/bill-number";
import { billSchema, billTotals, chargesGst, gstChoiceProblem, type BillData, type BillRecord, type BillSnapshot, type BillStatus, type BillTotalsLine } from "@/shared/bills";
import { dayOf } from "@/shared/offline";
import type { FieldConflict } from "@/shared/sync";

function viewer(actor: Actor) {
  assertReady(actor);
  if (!actor.hotel) throw new AppError("Choose a hotel first.");
  return actor.hotel;
}

type Row = {
  id: string; bookingId: string; status: string; gstApplied: boolean; gstRemovedReason: string; gstRemovedByName: string;
  gstRemovedAt: Date | null; updatedAt: Date;
  number: string | null; series: string | null; fy: string | null; seq: number | null; issuedAt: Date | null; issuedByName: string;
  snapshot: unknown; gstCheck: string | null; gstDifference: unknown; issueNote: string;
};
const toData = (r: Row): BillData => ({ id: r.id, bookingId: r.bookingId, gstApplied: r.gstApplied, gstRemovedReason: r.gstRemovedReason });
const toRecord = (r: Row, hotelId: string): BillRecord => ({
  ...toData(r), hotelId, status: r.status as BillStatus, gstRemovedByName: r.gstRemovedByName,
  gstRemovedAt: r.gstRemovedAt?.toISOString() ?? null, updatedAt: r.updatedAt.toISOString(),
  number: r.number, series: r.series, fy: r.fy, seq: r.seq, issuedAt: r.issuedAt?.toISOString() ?? null, issuedByName: r.issuedByName,
  snapshot: (r.snapshot as BillSnapshot | null) ?? null, gstCheck: r.gstCheck as BillRecord["gstCheck"],
  gstDifference: (r.gstDifference as BillRecord["gstDifference"]) ?? null, issueNote: r.issueNote,
});

/** The hotel's bills, newest first. A voided bill is kept: it is history. */
export async function listBills(actor: Actor, bookingIds?: string[]): Promise<BillRecord[]> {
  const hotel = viewer(actor);
  const rows = await withDb(scopeOf(actor), (db) =>
    db.bill.findMany({ where: bookingIds ? { bookingId: { in: bookingIds } } : {}, orderBy: [{ createdAt: "desc" }, { id: "asc" }] }),
  );
  return rows.map((r) => toRecord(r, hotel.id));
}

/**
 * Starts a bill, or changes the GST choice of a draft, field by field. Taking GST off needs the permission and a
 * reason; who, when and why are kept on the bill and in the audit log. A stay has one active bill: a second one made
 * on another device is flagged for the person instead of being kept.
 */
export async function saveBill(
  db: Db, actor: Actor, input: unknown, base?: Record<string, unknown>, context?: SyncContext,
): Promise<{ conflicts: FieldConflict[] }> {
  const hotel = viewer(actor);
  if (!actor.permissions.has("bill.create")) throw new ForbiddenError();
  const parsed = billSchema.safeParse(input);
  if (!parsed.success) throw new AppError(parsed.error.issues[0]?.message ?? "That bill is not valid.");
  const mine = parsed.data;

  const profile = await db.hotel.findUnique({ where: { id: hotel.id }, select: { gstRegistered: true } });
  const registered = profile?.gstRegistered ?? false;
  // A hotel that is not GST registered has no GST choice at all.
  if (!registered) Object.assign(mine, { gstApplied: true, gstRemovedReason: "" });
  const canRemove = actor.permissions.has("bill.remove_gst");

  const booking = await db.booking.findUnique({ where: { id: mine.bookingId }, select: { id: true, hotelId: true } });
  if (!booking || booking.hotelId !== hotel.id) throw new AppError("That booking does not exist.");

  const existing = await db.bill.findUnique({ where: { id: mine.id } });
  if (existing && existing.hotelId !== hotel.id) throw new ForbiddenError();

  if (mine.issue) {
    if (!existing) throw new AppError("Prepare the bill before issuing it.");
    return issueBill(db, actor, existing, mine, registered, context);
  }

  if (!existing) {
    const other = await db.bill.findFirst({ where: { bookingId: mine.bookingId, status: { in: ["draft", "issued"] } } });
    if (other) {
      throw new NeedsAttention("This stay already has a bill, made on another device. A stay can have only one active bill, so this one was not kept.", [{ label: "Dismiss" }]);
    }
    const problem = gstChoiceProblem(registered, mine, canRemove);
    if (problem) throw canRemove ? new AppError(problem) : new ForbiddenError(problem);
    const removed = registered && !mine.gstApplied;
    const made = await db.bill.createMany({
      skipDuplicates: true, // an id another hotel holds is skipped, never shown
      data: {
        id: mine.id, hotelId: hotel.id, bookingId: mine.bookingId, gstApplied: mine.gstApplied, gstRemovedReason: removed ? mine.gstRemovedReason : "",
        gstRemovedBy: removed ? actor.userId : null, gstRemovedByName: removed ? actor.name : "", gstRemovedAt: removed ? new Date() : null, createdBy: actor.userId,
      },
    });
    if (made.count !== 1) throw new ForbiddenError();
    await recordAudit(db, { actorId: actor.userId, hotelId: hotel.id, action: "bill.create", entityType: "booking", entityId: mine.bookingId, after: { billId: mine.id, gstApplied: mine.gstApplied } });
    if (removed) await recordAudit(db, { actorId: actor.userId, hotelId: hotel.id, action: "bill.gst_removed", entityType: "booking", entityId: mine.bookingId, after: { billId: mine.id, reason: mine.gstRemovedReason } });
    return { conflicts: [] };
  }

  if (existing.status !== "draft") throw new AppError("An issued bill cannot be changed.");
  const { apply, conflicts } = mergeFields(base, toData(existing), mine);
  if (!Object.keys(apply).length) return { conflicts };
  const final = { ...toData(existing), ...apply } as BillData;
  const wasRemoved = registered && !existing.gstApplied;
  const nowRemoved = registered && !final.gstApplied;
  // Any change to the removal, including a new reason, needs the permission.
  if (nowRemoved && !canRemove) throw new ForbiddenError("You do not have permission to take GST off a bill.");
  const problem = gstChoiceProblem(registered, final, canRemove);
  if (problem) throw new AppError(problem);

  const changed = await db.bill.updateMany({
    where: { id: mine.id, hotelId: hotel.id, status: "draft" },
    data: {
      gstApplied: final.gstApplied,
      gstRemovedReason: nowRemoved ? final.gstRemovedReason : "",
      // Who and when are kept from the moment GST was taken off; a change of reason by someone else takes it over.
      ...(nowRemoved && (!wasRemoved || "gstRemovedReason" in apply) ? { gstRemovedBy: actor.userId, gstRemovedByName: actor.name, gstRemovedAt: new Date() } : {}),
      ...(!nowRemoved ? { gstRemovedBy: null, gstRemovedByName: "", gstRemovedAt: null } : {}),
      updatedAt: new Date(),
    },
  });
  if (changed.count !== 1) throw new ForbiddenError();
  const action = nowRemoved ? "bill.gst_removed" : wasRemoved ? "bill.gst_restored" : "bill.update";
  await recordAudit(db, {
    actorId: actor.userId, hotelId: hotel.id, action, entityType: "booking", entityId: existing.bookingId,
    before: { billId: existing.id, gstApplied: existing.gstApplied }, after: { billId: existing.id, gstApplied: final.gstApplied, reason: nowRemoved ? final.gstRemovedReason : undefined },
  });
  return { conflicts };
}

type SyncContext = { deviceId: string; receivedAt: Date };

const same = (a: BillTotalsLine, b: BillTotalsLine) =>
  a.basePaise === b.basePaise && a.gstPaise === b.gstPaise && a.cgstPaise === b.cgstPaise && a.sgstPaise === b.sgstPaise && a.totalPaise === b.totalPaise;

/**
 * Takes in a bill a device issued, possibly offline. The bill is final from then on: the server does not change it. It
 * checks that the number really belongs to that device's own series and the bill's financial year, that the number was
 * not used before, and that its own GST calculation agrees. A difference is flagged, to be put right with a credit note.
 */
async function issueBill(
  db: Db, actor: Actor, existing: { id: string; hotelId: string; bookingId: string; status: string; gstApplied: boolean; number: string | null },
  mine: BillData, registered: boolean, context?: SyncContext,
): Promise<{ conflicts: FieldConflict[] }> {
  const hotel = viewer(actor);
  const issue = mine.issue!;
  if (existing.status === "issued") {
    if (existing.number === issue.number) return { conflicts: [] }; // sent again: nothing to do
    throw new AppError("This bill was already issued with another number.");
  }
  if (existing.status !== "draft") throw new AppError("This bill was thrown away, so it cannot be issued.");

  // The number must come from the series this very device was given, and agree with its own parts.
  const device = context ? await db.device.findUnique({ where: { id: context.deviceId }, select: { billSeries: true } }) : null;
  if (!device?.billSeries || device.billSeries !== issue.series) throw new AppError("This bill number is not from this device's own series, so it was not accepted.");
  let expected: string;
  try { expected = formatBillNumber(issue.series, issue.fy, issue.seq); } catch (error) { throw new AppError((error as Error).message); }
  if (expected !== issue.number) throw new AppError("The bill number does not match its series, year and serial.");
  const profile = await db.hotel.findUnique({ where: { id: hotel.id }, select: { timeZone: true } });
  const billDay = dayOf(new Date(issue.issuedAt), profile?.timeZone ?? "Asia/Kolkata");
  if (financialYear(billDay) !== issue.fy) throw new AppError(`The bill dated ${billDay} belongs to financial year ${financialYear(billDay)}, not ${issue.fy}.`);
  if ((issue.snapshot as { number?: string }).number !== issue.number) throw new AppError("The bill does not show the number it was issued with.");
  if (await db.bill.findFirst({ where: { number: issue.number }, select: { id: true } })) {
    throw new AppError(`Bill number ${issue.number} has already been used, and a number is never used twice.`);
  }

  // A device clock ahead of the server's puts the bill in the wrong year and out of order: flagged, not refused, because the guest has the bill.
  const ahead = context ? (new Date(issue.issuedAt).getTime() - context.receivedAt.getTime()) / 60_000 : 0;
  const issueNote = ahead > CLOCK_TOLERANCE_MINUTES ? `The device clock was ${Math.round(ahead)} minutes ahead of the server when this bill was received. Check the bill date.` : "";

  // The server works out the GST again from the booking.
  const booking = await db.booking.findUnique({ where: { id: existing.bookingId }, include: { nights: true, guests: true } });
  if (!booking || booking.hotelId !== hotel.id) throw new AppError("That booking does not exist.");
  const stay = toBooking(booking);
  const charge = chargesGst(registered, { gstApplied: existing.gstApplied });
  const t = billTotals(stay, charge);
  const expectedTotals: BillTotalsLine = { basePaise: t.basePaise, gstPaise: t.gstPaise, cgstPaise: t.cgstPaise, sgstPaise: t.sgstPaise, totalPaise: t.totalPaise };
  const issued = (issue.snapshot as { totals?: BillTotalsLine }).totals;
  const agrees = !!issued && same(issued, expectedTotals);

  const changed = await db.bill.updateMany({
    where: { id: existing.id, hotelId: hotel.id, status: "draft" },
    data: {
      status: "issued", number: issue.number, series: issue.series, fy: issue.fy, seq: issue.seq, issuedAt: new Date(issue.issuedAt),
      issuedBy: actor.userId, issuedByName: actor.name, issuedOnDevice: context?.deviceId ?? null, snapshot: issue.snapshot as never,
      gstCheck: agrees ? "ok" : "differs", gstDifference: agrees ? undefined : ({ issued: issued ?? null, expected: expectedTotals } as never), issueNote, updatedAt: new Date(),
    },
  });
  if (changed.count !== 1) throw new ForbiddenError();
  await recordAudit(db, {
    actorId: actor.userId, hotelId: hotel.id, action: "bill.issue", entityType: "booking", entityId: existing.bookingId,
    after: { billId: existing.id, number: issue.number, issuedAt: issue.issuedAt, totalPaise: issued?.totalPaise },
  });
  if (!agrees) {
    await recordAudit(db, {
      actorId: actor.userId, hotelId: hotel.id, action: "bill.gst_differs", entityType: "booking", entityId: existing.bookingId,
      after: { billId: existing.id, number: issue.number, issuedGstPaise: issued?.gstPaise, expectedGstPaise: expectedTotals.gstPaise, issuedTotalPaise: issued?.totalPaise, expectedTotalPaise: expectedTotals.totalPaise },
    });
  }
  if (issueNote) await recordAudit(db, { actorId: actor.userId, hotelId: hotel.id, action: "bill.clock_warning", entityType: "booking", entityId: existing.bookingId, after: { billId: existing.id, number: issue.number, note: issueNote } });
  return { conflicts: [] };
}

/** Throws away a draft, which lets the stay have a new bill. An issued bill is cancelled with a credit note instead. */
export async function voidDraftBill(db: Db, actor: Actor, id: string): Promise<void> {
  const hotel = viewer(actor);
  if (!actor.permissions.has("bill.create")) throw new ForbiddenError();
  const existing = await db.bill.findUnique({ where: { id } });
  if (!existing || existing.hotelId !== hotel.id) throw new ForbiddenError();
  if (existing.status === "void") return;
  if (existing.status !== "draft") throw new AppError("An issued bill cannot be thrown away. Cancel it with a credit note.");
  await db.bill.updateMany({ where: { id, hotelId: hotel.id, status: "draft" }, data: { status: "void", updatedAt: new Date() } });
  await recordAudit(db, { actorId: actor.userId, hotelId: hotel.id, action: "bill.void", entityType: "booking", entityId: existing.bookingId, after: { billId: id } });
}

registerSyncTable("bills", {
  permission: "bill.create",
  async apply(db, actor, change, context) {
    if (change.op === "delete") return void (await voidDraftBill(db, actor, change.recordId));
    return saveBill(db, actor, { ...(change.record ?? {}), id: change.recordId }, change.base, context);
  },
});
