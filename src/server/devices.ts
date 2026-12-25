import { createHash } from "node:crypto";
import { recordAudit } from "./audit";
import { assertReady, scopeOf, type Actor } from "./auth";
import { withDb } from "./db";
import { AppError, ForbiddenError } from "./errors";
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
    await db.$executeRaw`select pg_advisory_xact_lock(hashtextextended(${input.deviceId}, 1))`;
    const found = await db.device.findUnique({ where: { id: input.deviceId }, select: { hotelId: true, userId: true, removedAt: true, billSeries: true } });
    if (found) {
      if (found.hotelId !== hotel.id || found.userId !== actor.userId) throw new ForbiddenError();
      if (found.removedAt) throw new DeviceError("device_removed", "This device was removed by the hotel owner.");
      await db.device.updateMany({ where: { id: input.deviceId }, data: { lastSeenAt: now } });
      return { registered: false, billSeries: found.billSeries };
    }
    // Its own bill number series, unique in the hotel and never given again.
    const [allocated] = await db.$queryRaw<{ series: string }[]>`select hms.allocate_bill_series(${hotel.id}::uuid) as series`;
    const series = allocated!.series;
    const made = await db.device.createMany({
      skipDuplicates: true, // an id someone else holds is skipped, and never shown
      data: {
        id: input.deviceId, hotelId: hotel.id, userId: actor.userId, name: cleanName(input.name),
        secretHash: hashSecret(input.secret), registeredAt: now, lastSeenAt: now, billSeries: series,
      },
    });
    if (made.count !== 1) throw new ForbiddenError();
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
    const found = await db.device.findUnique({ where: { id: deviceId }, select: { hotelId: true, userId: true, removedAt: true } });
    if (!found || found.hotelId !== hotelId || found.userId !== actor.userId) {
      throw new DeviceError("device_unknown", "This device is not registered. Log in again to register it.");
    }
    if (found.removedAt) throw new DeviceError("device_removed", "This device was removed by the hotel owner.");
    await db.device.updateMany({ where: { id: deviceId }, data: { lastSeenAt: now } });
  });
}

/** An owner sees every device of the hotel. Anyone else sees their own. */
export async function listDevices(actor: Actor): Promise<DeviceInfo[]> {
  assertReady(actor);
  if (!actor.hotel) return [];
  const rows = await withDb(scopeOf(actor), (db) =>
    db.device.findMany({
      select: { id: true, name: true, registeredAt: true, lastSeenAt: true, removedAt: true, userId: true, user: { select: { name: true } } },
      orderBy: [{ removedAt: { sort: "asc", nulls: "first" } }, { lastSeenAt: "desc" }],
    }),
  );
  return rows.map((r) => ({
    id: r.id, name: r.name, registeredAt: r.registeredAt, lastSeenAt: r.lastSeenAt,
    removedAt: r.removedAt, userName: r.user.name, mine: r.userId === actor.userId,
  }));
}

/** Only the hotel's owner removes a device. Its next sync is refused, and it clears its data. */
export async function removeDevice(actor: Actor, deviceId: string): Promise<void> {
  assertReady(actor);
  const hotel = actor.hotel;
  if (!hotel || (hotel.role !== "owner" && !actor.isSuperUser)) throw new ForbiddenError();
  await withDb(scopeOf(actor), async (db) => {
    const found = await db.device.findUnique({ where: { id: deviceId }, select: { name: true, removedAt: true } });
    if (!found) throw new AppError("That device was not found.");
    if (found.removedAt) return;
    await db.device.updateMany({ where: { id: deviceId, removedAt: null }, data: { removedAt: new Date(), removedBy: actor.userId } });
    await recordAudit(db, {
      actorId: actor.userId, hotelId: hotel.id, action: "device.removed", entityType: "device",
      entityId: deviceId, after: { name: found.name },
    });
  });
}
