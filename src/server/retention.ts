import type { PrismaClient } from "@/generated/prisma/client";
import { recordAudit } from "./audit";
import { assertSuperUser, type Actor } from "./auth";
import { withDb } from "./db";
import { AppError } from "./errors";
import type { PhotoStore } from "./photo-store";
import { MAX_RETENTION_DAYS, retentionCutoff } from "@/shared/retention";

/** The retention period in days, or null while it is off. Everyone may read it: devices need it to erase waiting photos. */
export async function getRetentionDays(actor: Actor): Promise<number | null> {
  const row = await withDb({ userId: actor.userId, hotelId: actor.hotel?.id }, (db) => db.retentionSetting.findUnique({ where: { id: true } }), { retry: true });
  return row?.photoRetentionDays ?? null;
}

export async function setRetentionDays(actor: Actor, days: number | null): Promise<void> {
  assertSuperUser(actor);
  if (days !== null && (!Number.isInteger(days) || days < 1 || days > MAX_RETENTION_DAYS)) {
    throw new AppError(`Choose a whole number of days from 1 to ${MAX_RETENTION_DAYS}, or leave it empty to switch automatic deletion off.`);
  }
  await withDb({ userId: actor.userId }, async (db) => {
    const before = await db.retentionSetting.findUnique({ where: { id: true } });
    const done = await db.retentionSetting.updateMany({ where: { id: true }, data: { photoRetentionDays: days, updatedBy: actor.userId, updatedAt: new Date() } });
    if (done.count !== 1) throw new AppError("The retention period could not be saved.");
    await recordAudit(db, { actorId: actor.userId, action: "retention.set", entityType: "retention", before: { days: before?.photoRetentionDays ?? null }, after: { days } });
  });
}

export interface RetentionRun { erased: number; failed: number; /** ID numbers cleared, and signatures erased, with the photos. */ numbers?: number; signatures?: number; }

/**
 * The daily job. Erases photos from storage, then marks them erased in the list. A guest still staying keeps their
 * photos. The period counts from the guest's last checkout, or from when the photo was saved if they never stayed.
 * A failed erase is kept, with the reason, and tried again at the next run. Run as the system, not as a person.
 */
export async function runPhotoRetention(db: PrismaClient, store: PhotoStore, now = new Date()): Promise<RetentionRun> {
  const setting = await db.retentionSetting.findUnique({ where: { id: true } });
  const cutoff = retentionCutoff(setting?.photoRetentionDays ?? null, now);
  if (!cutoff) return { erased: 0, failed: 0 };
  const due = await db.$queryRaw<{ id: string; hotel_id: string; guest_id: string; storage_path: string }[]>`
    select p.id, p.hotel_id, p.guest_id, p.storage_path
    from hms.id_photos p
    where p.deleted_at is null
      and not exists (
        select 1 from hms.bookings b
        join hms.booking_guests bg on bg.booking_id = b.id and bg.hotel_id = b.hotel_id
        where bg.guest_id = p.guest_id and b.hotel_id = p.hotel_id and b.status in ('booked', 'checked_in'))
      and coalesce((
        select max(b.checked_out_at) from hms.bookings b
        join hms.booking_guests bg on bg.booking_id = b.id and bg.hotel_id = b.hotel_id
        where bg.guest_id = p.guest_id and b.hotel_id = p.hotel_id and b.status = 'checked_out'), p.created_at) < ${cutoff}
    order by p.created_at, p.id`;
  const run: RetentionRun = { erased: 0, failed: 0 };
  for (const photo of due) {
    try {
      await store.remove(photo.storage_path);
      await db.$transaction(async (tx) => {
        await tx.idPhoto.update({ where: { id: photo.id }, data: { deletedAt: now, eraseError: null } });
        await recordAudit(tx, { actorId: null, hotelId: photo.hotel_id, action: "id_photo.erase", entityType: "guest", entityId: photo.guest_id, after: { fileId: photo.id, retentionDays: setting?.photoRetentionDays } });
      });
      run.erased += 1;
    } catch (error) {
      run.failed += 1;
      // Only the reason of the failure is kept, never anything about the guest.
      const reason = (error instanceof Error ? error.message : "Unknown error").slice(0, 200);
      await db.idPhoto.update({ where: { id: photo.id }, data: { eraseAttempts: { increment: 1 }, eraseError: reason } });
      await db.$transaction((tx) => recordAudit(tx, { actorId: null, hotelId: photo.hotel_id, action: "id_photo.erase_failed", entityType: "guest", entityId: photo.guest_id, after: { fileId: photo.id, reason } }));
    }
  }

  // The ID number and the signature go together with the photos: the same period, counted from the last checkout.
  const numbers = await db.$queryRaw<{ id: string; hotel_id: string }[]>`
    update hms.guests g set id_number_enc = '', id_last4 = '', updated_at = now()
    where g.id_number_enc <> ''
      and not exists (
        select 1 from hms.bookings b
        join hms.booking_guests bg on bg.booking_id = b.id and bg.hotel_id = b.hotel_id
        where bg.guest_id = g.id and b.hotel_id = g.hotel_id and b.status in ('booked', 'checked_in'))
      and coalesce((
        select max(b.checked_out_at) from hms.bookings b
        join hms.booking_guests bg on bg.booking_id = b.id and bg.hotel_id = b.hotel_id
        where bg.guest_id = g.id and b.hotel_id = g.hotel_id and b.status = 'checked_out'), g.created_at) < ${cutoff}
    returning g.id, g.hotel_id`;
  for (const g of numbers) {
    await db.$transaction((tx) => recordAudit(tx, { actorId: null, hotelId: g.hotel_id, action: "guest.id_number_erase", entityType: "guest", entityId: g.id, after: { retentionDays: setting?.photoRetentionDays } }));
  }
  run.numbers = numbers.length;

  const signatures = await db.$queryRaw<{ id: string; hotel_id: string; booking_id: string; storage_path: string }[]>`
    select s.id, s.hotel_id, s.booking_id, s.storage_path
    from hms.booking_signatures s
    join hms.bookings b on b.id = s.booking_id and b.hotel_id = s.hotel_id
    where s.deleted_at is null and b.status not in ('booked', 'checked_in')
      and coalesce(b.checked_out_at, b.check_out::timestamptz) < ${cutoff}
    order by s.created_at, s.id`;
  run.signatures = 0;
  for (const sig of signatures) {
    try {
      await store.remove(sig.storage_path);
      await db.$transaction(async (tx) => {
        await tx.bookingSignature.update({ where: { id: sig.id }, data: { deletedAt: now, eraseError: null } });
        await recordAudit(tx, { actorId: null, hotelId: sig.hotel_id, action: "signature.erase", entityType: "booking", entityId: sig.booking_id, after: { fileId: sig.id, retentionDays: setting?.photoRetentionDays } });
      });
      run.signatures += 1;
    } catch (error) {
      run.failed += 1;
      const reason = (error instanceof Error ? error.message : "Unknown error").slice(0, 200);
      await db.bookingSignature.update({ where: { id: sig.id }, data: { eraseAttempts: { increment: 1 }, eraseError: reason } });
    }
  }
  return run;
}
