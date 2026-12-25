import { recordAudit } from "./audit";
import { assertReady, scopeOf, type Actor } from "./auth";
import { mergeFields, NeedsAttention } from "./conflicts";
import { withDb, type Db } from "./db";
import { AppError, ForbiddenError } from "./errors";
import { registerSyncTable } from "./sync";
import { billSchema, gstChoiceProblem, type BillData, type BillRecord, type BillStatus } from "@/shared/bills";
import type { FieldConflict } from "@/shared/sync";

function viewer(actor: Actor) {
  assertReady(actor);
  if (!actor.hotel) throw new AppError("Choose a hotel first.");
  return actor.hotel;
}

type Row = {
  id: string; bookingId: string; status: string; gstApplied: boolean; gstRemovedReason: string; gstRemovedByName: string;
  gstRemovedAt: Date | null; updatedAt: Date;
};
const toData = (r: Row): BillData => ({ id: r.id, bookingId: r.bookingId, gstApplied: r.gstApplied, gstRemovedReason: r.gstRemovedReason });
const toRecord = (r: Row, hotelId: string): BillRecord => ({
  ...toData(r), hotelId, status: r.status as BillStatus, gstRemovedByName: r.gstRemovedByName,
  gstRemovedAt: r.gstRemovedAt?.toISOString() ?? null, updatedAt: r.updatedAt.toISOString(),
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
export async function saveBill(db: Db, actor: Actor, input: unknown, base?: Record<string, unknown>): Promise<{ conflicts: FieldConflict[] }> {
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
  async apply(db, actor, change) {
    if (change.op === "delete") return void (await voidDraftBill(db, actor, change.recordId));
    return saveBill(db, actor, { ...(change.record ?? {}), id: change.recordId }, change.base);
  },
});
