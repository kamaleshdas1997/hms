import { createHash } from "node:crypto";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { recordAudit } from "./audit";
import { assertReady, scopeOf, type Actor } from "./auth";
import { withDb } from "./db";
import { AppError, ForbiddenError } from "./errors";
import { devices, users } from "./schema";
import type { DeviceProblem } from "@/shared/sync";

/** How long a device may work offline without a sync. Set OFFLINE_ACCESS_DAYS to change it. */
export function offlineAccessDays(): number {
  const days = Number(process.env.OFFLINE_ACCESS_DAYS);
  return Number.isFinite(days) && days >= 1 ? Math.floor(days) : 7;
}

export const hashSecret = (secret: string) => createHash("sha256").update(secret).digest("hex");

/** Why a device was turned away. The device clears its data when it sees "device_removed". */
export class DeviceError extends AppError {
  constructor(
    readonly code: DeviceProblem,
    message: string,
  ) {
    super(message);
  }
}

export interface DeviceInfo {
  id: string;
  name: string;
  registeredAt: Date;
  lastSeenAt: Date;
  removedAt: Date | null;
  userName: string;
  mine: boolean;
}

const cleanName = (name: string) => name.replace(/\s+/g, " ").trim().slice(0, 80) || "Unnamed device";

/**
 * A device is registered at its first online login. Later calls check it is still allowed.
 * The secret is only used the first time, to be stored as a hash.
 */
export async function registerDevice(
  actor: Actor,
  input: { deviceId: string; name: string; secret: string },
  now = new Date(),
): Promise<{ registered: boolean; billSeries: string | null }> {
  assertReady(actor);
  const hotel = actor.hotel;
  if (!hotel) throw new AppError("Choose a hotel first.");
  if (input.secret.length < 16) throw new AppError("That device secret is too short.");
  return withDb(scopeOf(actor), async (db) => {
    await db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${input.deviceId}, 1))`);
    const [found] = await db.select({ hotelId: devices.hotelId, userId: devices.userId, removedAt: devices.removedAt, billSeries: devices.billSeries }).from(devices).where(eq(devices.id, input.deviceId)).limit(1);
    if (found) {
      if (found.hotelId !== hotel.id || found.userId !== actor.userId) throw new ForbiddenError();
      if (found.removedAt) throw new DeviceError("device_removed", "This device was removed by the hotel owner.");
      await db.update(devices).set({ lastSeenAt: now }).where(eq(devices.id, input.deviceId));
      return { registered: false, billSeries: found.billSeries };
    }
    // Its own bill number series, unique in the hotel and never given again.
    const { rows } = await db.execute<{ series: string }>(sql`select hms.allocate_bill_series(${hotel.id}::uuid) as series`);
    const series = rows[0]!.series;
    const made = await db.insert(devices).values({
      id: input.deviceId, hotelId: hotel.id, userId: actor.userId, name: cleanName(input.name),
      secretHash: hashSecret(input.secret), registeredAt: now, lastSeenAt: now, billSeries: series,
    }).onConflictDoNothing(); // an id someone else holds is skipped, and never shown
    if (made.rowCount !== 1) throw new ForbiddenError();
    await recordAudit(db, {
      actorId: actor.userId, hotelId: hotel.id, action: "device.registered", entityType: "device",
      entityId: input.deviceId, after: { name: cleanName(input.name), billSeries: series },
    });
    return { registered: true, billSeries: series };
  });
}

/** For every sync and download: the device must be registered to this person and not removed. */
export async function checkDevice(actor: Actor, deviceId: string, now = new Date()): Promise<void> {
  assertReady(actor);
  if (!actor.hotel) throw new AppError("Choose a hotel first.");
  const hotelId = actor.hotel.id;
  await withDb(scopeOf(actor), async (db) => {
    const [found] = await db.select({ hotelId: devices.hotelId, userId: devices.userId, removedAt: devices.removedAt }).from(devices).where(eq(devices.id, deviceId)).limit(1);
    if (!found || found.hotelId !== hotelId || found.userId !== actor.userId) {
      throw new DeviceError("device_unknown", "This device is not registered. Log in again to register it.");
    }
    if (found.removedAt) throw new DeviceError("device_removed", "This device was removed by the hotel owner.");
    await db.update(devices).set({ lastSeenAt: now }).where(eq(devices.id, deviceId));
  });
}

/** An owner sees every device of the hotel. Anyone else sees their own. */
export async function listDevices(actor: Actor): Promise<DeviceInfo[]> {
  assertReady(actor);
  if (!actor.hotel) return [];
  const rows = await withDb(scopeOf(actor), (db) =>
    db.select({ id: devices.id, name: devices.name, registeredAt: devices.registeredAt, lastSeenAt: devices.lastSeenAt, removedAt: devices.removedAt, userId: devices.userId, userName: users.name })
      .from(devices).innerJoin(users, eq(users.id, devices.userId))
      .orderBy(sql`${devices.removedAt} asc nulls first`, desc(devices.lastSeenAt)),
  );
  return rows.map((r) => ({
    id: r.id, name: r.name, registeredAt: r.registeredAt, lastSeenAt: r.lastSeenAt,
    removedAt: r.removedAt, userName: r.userName, mine: r.userId === actor.userId,
  }));
}

/** Only the hotel's owner removes a device. Its next sync is refused, and it clears its data. */
export async function removeDevice(actor: Actor, deviceId: string): Promise<void> {
  assertReady(actor);
  const hotel = actor.hotel;
  if (!hotel || (hotel.role !== "owner" && !actor.isSuperUser)) throw new ForbiddenError();
  await withDb(scopeOf(actor), async (db) => {
    const [found] = await db.select({ name: devices.name, removedAt: devices.removedAt }).from(devices).where(eq(devices.id, deviceId)).limit(1);
    if (!found) throw new AppError("That device was not found.");
    if (found.removedAt) return;
    await db.update(devices).set({ removedAt: new Date(), removedBy: actor.userId }).where(and(eq(devices.id, deviceId), isNull(devices.removedAt)));
    await recordAudit(db, {
      actorId: actor.userId, hotelId: hotel.id, action: "device.removed", entityType: "device",
      entityId: deviceId, after: { name: found.name },
    });
  });
}
