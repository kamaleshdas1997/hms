import { and, asc, eq, notInArray, sql } from "drizzle-orm";
import {
  canEditManagerPermissions,
  isManagerPermission,
  type Permission,
} from "@/shared/permissions";
import { recordAudit } from "./audit";
import { assertReady, assertWritable, scopeOf, type Actor, type HotelLink } from "./auth";
import { withDb, type Db } from "./db";
import { AppError, ForbiddenError } from "./errors";
import { defaultRolePermissions, rolePermissions } from "./schema";

function requireEditor(actor: Actor): HotelLink {
  assertReady(actor);
  if (!actor.hotel || !canEditManagerPermissions(actor.hotel.role)) throw new ForbiddenError();
  return actor.hotel;
}

async function readManagerPermissions(db: Db, hotelId: string): Promise<Permission[]> {
  const rows = await db.select({ permission: rolePermissions.permission }).from(rolePermissions)
    .where(and(eq(rolePermissions.hotelId, hotelId), eq(rolePermissions.role, "manager")))
    .orderBy(asc(rolePermissions.permission));
  return rows.map((r) => r.permission as Permission);
}

export async function getManagerPermissions(actor: Actor): Promise<Permission[]> {
  const hotel = requireEditor(actor);
  return withDb(scopeOf(actor), (db) => readManagerPermissions(db, hotel.id));
}

/** Applies to every manager of the hotel from their next action. */
export async function setManagerPermissions(actor: Actor, wanted: string[]): Promise<void> {
  assertWritable(actor);
  const hotel = requireEditor(actor);
  if (!wanted.every(isManagerPermission)) {
    throw new AppError("A manager cannot be given that permission.");
  }
  await withDb(scopeOf(actor), (db) =>
    replaceManagerPermissions(db, actor, hotel.id, wanted, "manager_permissions.changed"),
  );
}

export async function resetManagerPermissions(actor: Actor): Promise<void> {
  assertWritable(actor);
  const hotel = requireEditor(actor);
  await withDb(scopeOf(actor), async (db) => {
    const rows = await db.select().from(defaultRolePermissions).where(eq(defaultRolePermissions.role, "manager"));
    const defaults = rows.map((r) => r.permission);
    await replaceManagerPermissions(db, actor, hotel.id, defaults, "manager_permissions.reset");
  });
}

async function replaceManagerPermissions(
  db: Db,
  actor: Actor,
  hotelId: string,
  wanted: string[],
  action: string,
): Promise<void> {
  // One change at a time per hotel, so the log's before and after values are right.
  await db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${hotelId}, 0))`);
  const before = await readManagerPermissions(db, hotelId);
  const mine = and(eq(rolePermissions.hotelId, hotelId), eq(rolePermissions.role, "manager"));
  await db.delete(rolePermissions).where(wanted.length ? and(mine, notInArray(rolePermissions.permission, wanted)) : mine);
  if (wanted.length) await db.insert(rolePermissions).values(wanted.map((permission) => ({ hotelId, role: "manager" as const, permission }))).onConflictDoNothing();
  const after = await readManagerPermissions(db, hotelId);
  if (before.join() === after.join()) return;
  await recordAudit(db, {
    actorId: actor.userId,
    hotelId,
    action,
    entityType: "hotel",
    entityId: hotelId,
    before: { permissions: before },
    after: { permissions: after },
  });
}
