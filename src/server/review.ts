import { recordAudit } from "./audit";
import { assertReady, assertWritable, scopeOf, type Actor } from "./auth";
import { withDb } from "./db";
import { AppError, ForbiddenError } from "./errors";
import { handlerFor } from "./sync";
import type { SyncChange } from "@/shared/sync";

export interface HeldChange {
  id: string;
  table: string;
  recordId: string;
  op: string;
  record: unknown;
  reason: string;
  userName: string;
  deviceTime: Date;
  receivedAt: Date;
  review: string | null;
}

function assertOwner(actor: Actor) {
  assertReady(actor);
  if (!actor.hotel || (actor.hotel.role !== "owner" && !actor.isSuperUser)) throw new ForbiddenError();
}

/** Changes made offline by someone who lost access. They wait here until the owner decides. */
export async function listHeld(actor: Actor): Promise<HeldChange[]> {
  assertOwner(actor);
  const rows = await withDb(scopeOf(actor), (db) =>
    db.syncChange.findMany({
      where: { status: "held" },
      orderBy: { receivedAt: "asc" },
      select: { id: true, tableName: true, recordId: true, op: true, payload: true, reason: true, deviceTime: true, receivedAt: true, review: true, user: { select: { name: true } } },
    }),
  );
  return rows.map((r) => ({
    id: r.id, table: r.tableName, recordId: r.recordId, op: r.op, record: r.payload,
    reason: r.reason ?? "", userName: r.user.name, deviceTime: r.deviceTime, receivedAt: r.receivedAt, review: r.review,
  }));
}

/**
 * The owner approves a held change, which is then applied as the owner (and logged with who made
 * it), or discards it. The change is checked against the rules again when approved.
 */
export async function reviewHeld(actor: Actor, changeId: string, decision: "approved" | "discarded"): Promise<void> {
  assertWritable(actor);
  assertOwner(actor);
  const hotel = actor.hotel!;
  await withDb(scopeOf(actor), async (db) => {
    await db.$executeRaw`select pg_advisory_xact_lock(hashtextextended(${changeId}, 2))`;
    const row = await db.syncChange.findFirst({ where: { id: changeId, status: "held" } });
    if (!row) throw new AppError("That change was not found.");
    if (row.review) throw new AppError(`That change was already ${row.review}.`);
    if (decision === "approved") {
      const handler = handlerFor(row.tableName);
      if (!handler) throw new AppError(`This app cannot apply ${row.tableName} changes.`);
      const change: SyncChange = {
        id: row.id, table: row.tableName, recordId: row.recordId, op: row.op as "put" | "delete",
        ...(row.payload ? { record: row.payload as Record<string, unknown> } : {}),
        deviceTime: row.deviceTime.toISOString(),
      };
      await handler.apply(db, actor, change);
    }
    await db.syncChange.updateMany({
      where: { id: changeId, review: null },
      data: { review: decision, reviewedBy: actor.userId, reviewedAt: new Date() },
    });
    await recordAudit(db, {
      actorId: actor.userId, hotelId: hotel.id, action: `sync.${decision}`, entityType: row.tableName,
      entityId: row.recordId, after: { changeId, madeBy: row.userId, deviceId: row.deviceId, deviceTime: row.deviceTime.toISOString() },
    });
  });
}
