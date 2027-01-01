import { eq, sql } from "drizzle-orm";
import { allowedWhenReadOnly, READ_ONLY_MESSAGE } from "@/shared/access";
import { assertPasswordChanged, scopeOf, type Actor } from "./auth";
import { recordAudit } from "./audit";
import { checkDevice, hashSecret } from "./devices";
import { withDb, type Db } from "./db";
import { NeedsAttention } from "./conflicts";
import { AppError, ForbiddenError } from "./errors";
import { bookings, syncChanges } from "./schema";
import type { Permission } from "@/shared/permissions";
import { CLOCK_WARNING_SECONDS, type Choice, type FieldConflict, type SyncBatch, type SyncChange, type SyncReply, type SyncResult } from "@/shared/sync";

/**
 * How the server takes in a change for one kind of record. Every task that adds a table
 * a device can change registers one here (see docs/sync-rules.md). The handler runs inside
 * the transaction that records the change, as the person who made it. It checks the
 * business rules again, because the device's copy cannot be trusted, and throws an
 * AppError to refuse the change with a reason the person can read.
 */
export interface SyncHandler {
  permission: Permission;
  /** Returns the fields it kept the server's value for, if two people changed the same field. */
  apply(db: Db, actor: Actor, change: SyncChange, context?: { deviceId: string; receivedAt: Date }): Promise<{ conflicts?: FieldConflict[] } | void>;
}

const handlers = new Map<string, SyncHandler>();

export function handlerFor(table: string): SyncHandler | undefined {
  return handlers.get(table);
}

export function registerSyncTable(table: string, handler: SyncHandler): void {
  handlers.set(table, handler);
}

interface Context {
  actor: Actor;
  hotelId: string;
  batch: SyncBatch;
  receivedAt: Date;
  skew: number;
}

/** Takes in a device's waiting changes, in order. Safe to send again: seen ids do nothing. */
export async function applyChanges(actor: Actor, batch: SyncBatch, now = new Date()): Promise<SyncReply> {
  assertPasswordChanged(actor);
  const hotel = actor.hotel;
  if (!hotel) throw new AppError("Choose a hotel first.");
  if (hotel.id !== batch.hotelId) {
    throw new AppError("This device holds another hotel's data. Switch hotel, then try again.");
  }
  const skew = Math.round((now.getTime() - new Date(batch.sentAt).getTime()) / 1000);
  const context: Context = { actor, hotelId: hotel.id, batch, receivedAt: now, skew };
  if (hotel.status !== "active" && !actor.isSuperUser) {
    // The hotel is suspended: its people can no longer act, so what they did offline is held.
    const results = await holdAll(batch, "The hotel was suspended before these changes reached the server.", false);
    return { results, serverTime: now.toISOString(), clockSkewSeconds: skew, accessEnded: true };
  }
  await checkDevice(actor, batch.deviceId, now);
  const results: SyncResult[] = [];
  for (const change of batch.changes) results.push(await applyOne(context, change));
  return { results, serverTime: now.toISOString(), clockSkewSeconds: skew };
}

/** Keeps changes for the owner to review. Nothing is applied. */
export async function holdAll(batch: SyncBatch, reason: string, onlyIfEnded: boolean): Promise<SyncResult[]> {
  const results: SyncResult[] = [];
  for (const change of batch.changes) {
    const [row] = (await withDb({}, (db) =>
      db.execute<{ kept: boolean }>(sql`
        select hms.device_hold_change(${batch.deviceId}::uuid, ${hashSecret(batch.deviceSecret)}, ${change.id}::uuid,
          ${change.table}, ${change.recordId}, ${change.op}, ${JSON.stringify(change.record ?? null)}::jsonb,
          ${change.deviceTime}::timestamptz, ${batch.sentAt}::timestamptz, ${reason}, ${onlyIfEnded}) as kept`),
    )).rows;
    if (!row?.kept) throw new ForbiddenError();
    results.push({ id: change.id, status: "held", reason });
  }
  return results;
}

/** Throw from a handler to keep the change for the owner to review instead of refusing it. */
export class HeldForOwner extends ForbiddenError {}
class AccessLost extends HeldForOwner {}

async function applyOne(context: Context, change: SyncChange): Promise<SyncResult> {
  const scope = scopeOf(context.actor);
  try {
    return await withDb(scope, (db) => record(db, context, change, true));
  } catch (error) {
    if (error instanceof HeldForOwner) {
      // The person lost this permission since the device last connected: hold it for the owner.
      const [held] = await holdAll({ ...context.batch, changes: [change] }, error.message, false);
      return held!;
    }
    // A refused change is saved on its own, so the work it began is rolled back.
    if (!(error instanceof AppError)) throw error;
    const choices = error instanceof NeedsAttention ? error.choices : undefined;
    return withDb(scope, (db) => record(db, context, change, false, error.message, choices));
  }
}

async function record(
  db: Db, context: Context, change: SyncChange, apply: boolean, reason?: string, choices?: Choice[],
): Promise<SyncResult> {
  const { actor, hotelId, batch } = context;
  // One at a time per change id, so a double send cannot apply twice.
  await db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${change.id}, 0))`);
  const [seen] = await db.select().from(syncChanges).where(eq(syncChanges.id, change.id)).limit(1);
  if (seen) {
    if (seen.hotelId !== hotelId || seen.userId !== actor.userId) throw new ForbiddenError();
    return {
      id: change.id,
      status: seen.status as SyncResult["status"],
      reason: seen.reason ?? undefined,
      ...(seen.conflicts ? { conflicts: seen.conflicts as unknown as FieldConflict[] } : {}),
      ...(seen.choices ? { choices: seen.choices as unknown as Choice[] } : {}),
    };
  }
  let conflicts: FieldConflict[] | undefined;
  if (apply) {
    const handler = handlers.get(change.table);
    if (!handler) throw new AppError(`This app cannot sync ${change.table} changes.`);
    // Checked again now: permissions may have changed since the device last connected.
    if (!actor.permissions.has(handler.permission)) {
      throw new AccessLost("You no longer have permission for this. The owner will review the change.");
    }
    if (actor.plan?.state === "readonly" && !actor.isSuperUser) {
      // The plan has ended: only finishing a stay and recording money, bills and room status go through. The rest is kept for the owner, not lost.
      const [stay] = change.table === "bookings" ? await db.select({ status: bookings.status }).from(bookings).where(eq(bookings.id, change.recordId)).limit(1) : [];
      if (!allowedWhenReadOnly(change.table, stay?.status ?? null)) throw new AccessLost(READ_ONLY_MESSAGE);
    }
    conflicts = (await handler.apply(db, actor, change, { deviceId: batch.deviceId, receivedAt: context.receivedAt }))?.conflicts;
  }
  const status = apply ? "applied" : "rejected";
  const saved = await db.insert(syncChanges).values({
      id: change.id,
      hotelId,
      userId: actor.userId,
      deviceId: batch.deviceId,
      tableName: change.table,
      recordId: change.recordId,
      op: change.op,
      payload: change.record as never,
      base: change.base as never,
      resolves: change.resolves,
      conflicts: conflicts?.length ? (conflicts as never) : undefined,
      choices: choices?.length ? (choices as never) : undefined,
      deviceTime: new Date(change.deviceTime),
      sentAt: new Date(batch.sentAt),
      receivedAt: context.receivedAt,
      status,
      reason,
  }).onConflictDoNothing(); // an id that is already used is skipped, never shown
  if (saved.rowCount !== 1) throw new ForbiddenError();
  await recordAudit(db, {
    actorId: actor.userId,
    hotelId,
    action: `sync.${status}`,
    entityType: change.table,
    entityId: change.recordId,
    after: {
      changeId: change.id,
      op: change.op,
      deviceId: batch.deviceId,
      deviceTime: change.deviceTime,
      receivedAt: context.receivedAt.toISOString(),
      clockWrong: Math.abs(context.skew) > CLOCK_WARNING_SECONDS,
      ...(change.resolves ? { resolves: change.resolves } : {}),
      ...(reason ? { reason } : {}),
    },
  });
  if (conflicts?.length) {
    // The server's values stayed. Each is logged with what the other person wanted.
    await recordAudit(db, {
      actorId: actor.userId,
      hotelId,
      action: "sync.conflict",
      entityType: change.table,
      entityId: change.recordId,
      after: {
        changeId: change.id,
        result: "kept the server's value; the person chooses",
        conflicts: conflicts.map((c) => ({ field: c.field, kept: c.serverValue, notKept: c.yourValue })),
      },
    });
  }
  return {
    id: change.id, status, reason,
    ...(conflicts?.length ? { conflicts } : {}),
    ...(choices?.length ? { choices } : {}),
  };
}
