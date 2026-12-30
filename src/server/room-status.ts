import { recordAudit } from "./audit";
import { assertReady, scopeOf, type Actor } from "./auth";
import { withDb, type Db } from "./db";
import { AppError, ForbiddenError } from "./errors";
import { registerSyncTable } from "./sync";
import type { Day } from "@/shared/offline";
import { roomStatusSchema, type RoomStatusData, type RoomStatusRecord } from "@/shared/room-status";

const dayOf = (value: Date): Day => value.toISOString().slice(0, 10);
const dateOf = (value: Day) => new Date(`${value}T00:00:00Z`);

function viewer(actor: Actor) {
  assertReady(actor);
  if (!actor.hotel) throw new AppError("Choose a hotel first.");
  return actor.hotel;
}

/** The status of every room that has one. A room with none is clean. */
export async function listRoomStatuses(actor: Actor): Promise<RoomStatusRecord[]> {
  const hotel = viewer(actor);
  const rows = await withDb(scopeOf(actor), (db) => db.roomStatus.findMany(), { retry: true });
  return rows.map((r) => ({
    id: r.roomId, status: r.status as RoomStatusData["status"], note: r.note,
    repairFrom: r.repairFrom ? dayOf(r.repairFrom) : null, repairTo: r.repairTo ? dayOf(r.repairTo) : null,
    changedAt: r.changedAt.toISOString(), hotelId: hotel.id, updatedAt: r.changedAt.toISOString(),
  }));
}

/**
 * Sets a room's state. Two changes in any order end the same way: the one made later (by the clock of the device that
 * made it) stays, and an older one that arrives after it is ignored.
 */
export async function setRoomStatus(db: Db, actor: Actor, input: unknown): Promise<{ applied: boolean }> {
  const hotel = viewer(actor);
  if (!actor.permissions.has("room.status") && !actor.permissions.has("booking.edit")) throw new ForbiddenError();
  const parsed = roomStatusSchema.safeParse(input);
  if (!parsed.success) throw new AppError(parsed.error.issues[0]?.message ?? "That room status is not valid.");
  const s = parsed.data;
  const room = await db.room.findUnique({ where: { id: s.id }, select: { id: true, hotelId: true } });
  if (!room || room.hotelId !== hotel.id) throw new AppError("That room does not exist in this hotel.");
  const when = new Date(s.changedAt);
  const current = await db.roomStatus.findUnique({ where: { roomId: s.id } });
  if (current && current.changedAt >= when) return { applied: false };
  const data = { status: s.status, note: s.note, repairFrom: s.repairFrom ? dateOf(s.repairFrom) : null, repairTo: s.repairTo ? dateOf(s.repairTo) : null, changedAt: when, changedBy: actor.userId };
  if (current) {
    // Only if still older: a change that landed meanwhile wins.
    const changed = await db.roomStatus.updateMany({ where: { roomId: s.id, hotelId: hotel.id, changedAt: { lt: when } }, data });
    if (changed.count !== 1) return { applied: false };
  } else {
    const made = await db.roomStatus.createMany({ skipDuplicates: true, data: { roomId: s.id, hotelId: hotel.id, ...data } });
    if (made.count !== 1) return { applied: false };
  }
  await recordAudit(db, {
    actorId: actor.userId, hotelId: hotel.id, action: "room.status", entityType: "room", entityId: s.id,
    before: current ? { status: current.status } : undefined, after: { status: s.status, note: s.note || undefined, repairFrom: s.repairFrom ?? undefined, repairTo: s.repairTo ?? undefined },
  });
  return { applied: true };
}

/** A guest has left: the room turns dirty, unless it is under repair or already marked since. */
export async function markDirtyAfterCheckout(db: Db, actor: Actor, roomId: string, now = new Date()): Promise<void> {
  const current = await db.roomStatus.findUnique({ where: { roomId } });
  if (current?.status === "repair" && current.repairTo && current.repairTo > now) return;
  await setRoomStatus(db, actor, { id: roomId, status: "dirty", note: "Guest checked out", changedAt: now.toISOString() });
}

registerSyncTable("roomStatus", {
  permission: "room.status",
  async apply(db, actor, change) {
    if (change.op === "delete") throw new AppError("A room always has a status. Mark it clean instead.");
    await setRoomStatus(db, actor, { ...(change.record ?? {}), id: change.recordId });
  },
});
