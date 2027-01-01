import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { recordAudit } from "./audit";
import { assertReady, assertWritable, scopeOf, type Actor } from "./auth";
import { withDb } from "./db";
import { AppError, ForbiddenError } from "./errors";
import { syncChanges, users } from "./schema";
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
    db.select({ id: syncChanges.id, tableName: syncChanges.tableName, recordId: syncChanges.recordId, op: syncChanges.op, payload: syncChanges.payload, reason: syncChanges.reason, deviceTime: syncChanges.deviceTime, receivedAt: syncChanges.receivedAt, review: syncChanges.review, userName: users.name })
      .from(syncChanges).innerJoin(users, eq(users.id, syncChanges.userId))
      .where(eq(syncChanges.status, "held")).orderBy(asc(syncChanges.receivedAt)),
  );
  return rows.map((r) => ({
    id: r.id, table: r.tableName, recordId: r.recordId, op: r.op, record: r.payload,
    reason: r.reason ?? "", userName: r.userName, deviceTime: r.deviceTime, receivedAt: r.receivedAt, review: r.review,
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
    await db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${changeId}, 2))`);
    const [row] = await db.select().from(syncChanges).where(and(eq(syncChanges.id, changeId), eq(syncChanges.status, "held"))).limit(1);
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
    await db.update(syncChanges).set({ review: decision, reviewedBy: actor.userId, reviewedAt: new Date() }).where(and(eq(syncChanges.id, changeId), isNull(syncChanges.review)));
    await recordAudit(db, {
      actorId: actor.userId, hotelId: hotel.id, action: `sync.${decision}`, entityType: row.tableName,
      entityId: row.recordId, after: { changeId, madeBy: row.userId, deviceId: row.deviceId, deviceTime: row.deviceTime.toISOString() },
    });
  });
}
