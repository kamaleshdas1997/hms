import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import { recordAudit, recordAudits, type AuditEntry } from "./audit";
import { assertSuperUser, type Actor } from "./auth";
import { withDb, type Db } from "./db";
import { AppError } from "./errors";
import type { PhotoStore } from "./photo-store";
import { bookingSignatures, hotels, idPhotos, retentionSettings } from "./schema";
import { MAX_RETENTION_DAYS, retentionCutoff } from "@/shared/retention";

/** The retention period in days, or null while it is off. Everyone may read it: devices need it to erase waiting photos. */
export async function getRetentionDays(actor: Actor): Promise<number | null> {
  const [row] = await withDb({ userId: actor.userId, hotelId: actor.hotel?.id }, (db) => db.select().from(retentionSettings).where(eq(retentionSettings.id, true)).limit(1), { retry: true });
  return row?.photoRetentionDays ?? null;
}

export async function setRetentionDays(actor: Actor, days: number | null): Promise<void> {
  assertSuperUser(actor);
  if (days !== null && (!Number.isInteger(days) || days < 1 || days > MAX_RETENTION_DAYS)) {
    throw new AppError(`Choose a whole number of days from 1 to ${MAX_RETENTION_DAYS}, or leave it empty to switch automatic deletion off.`);
  }
  await withDb({ userId: actor.userId }, async (db) => {
    const [before] = await db.select().from(retentionSettings).where(eq(retentionSettings.id, true)).limit(1);
    const done = await db.update(retentionSettings).set({ photoRetentionDays: days, updatedBy: actor.userId, updatedAt: new Date() }).where(eq(retentionSettings.id, true));
    if (done.rowCount !== 1) throw new AppError("The retention period could not be saved.");
    await recordAudit(db, { actorId: actor.userId, action: "retention.set", entityType: "retention", before: { days: before?.photoRetentionDays ?? null }, after: { days } });
  });
}

export interface RetentionRun { erased: number; failed: number; /** ID numbers cleared, and signatures erased, with the photos. */ numbers?: number; signatures?: number; }

/** The reason an erase failed, kept on the record: only the reason, never anything about the guest. */
const reasonOf = (error: unknown) => (error instanceof Error ? error.message : "Unknown error").slice(0, 200);

/**
 * The daily job. Erases photos from storage, then marks them erased in the list. A guest still staying keeps their
 * photos. The period counts from the guest's last checkout, or from when the photo was saved if they never stayed.
 * A failed erase is kept, with the reason, and tried again at the next run. Run as the system, not as a person.
 *
 * Every hotel has its own schema, so the job goes through the hotels one by one: each hotel's work runs in one transaction with
 * that hotel's schema as the search path. The list of hotels is one query; inside a hotel nothing is done row by row.
 */
export async function runPhotoRetention(pool: Pool, store: PhotoStore, now = new Date()): Promise<RetentionRun> {
  const system = drizzle(pool);
  const [setting] = await system.select().from(retentionSettings).where(eq(retentionSettings.id, true)).limit(1);
  const cutoff = retentionCutoff(setting?.photoRetentionDays ?? null, now);
  const run: RetentionRun = { erased: 0, failed: 0, numbers: 0, signatures: 0 };
  if (!cutoff) return { erased: 0, failed: 0 };
  const days = setting?.photoRetentionDays;
  const all = await system.select({ id: hotels.id, schema: hotels.schemaName }).from(hotels).where(and(isNull(hotels.deletedAt), ne(hotels.status, "provisioning")));

  for (const hotel of all) {
    // Found in the hotel's own schema: the search path is only that schema, so a name here can only mean this hotel's table.
    const due = await system.transaction(async (tx) => {
      await tx.execute(sql`select set_config('search_path', ${hotel.schema}, true)`);
      const photos = await tx.execute<{ id: string; guest_id: string; storage_path: string }>(sql`
        select p.id, p.guest_id, p.storage_path
        from id_photos p
        where p.deleted_at is null
          and not exists (
            select 1 from bookings b
            join booking_guests bg on bg.booking_id = b.id and bg.hotel_id = b.hotel_id
            where bg.guest_id = p.guest_id and b.hotel_id = p.hotel_id and b.status in ('booked', 'checked_in'))
          and coalesce((
            select max(b.checked_out_at) from bookings b
            join booking_guests bg on bg.booking_id = b.id and bg.hotel_id = b.hotel_id
            where bg.guest_id = p.guest_id and b.hotel_id = p.hotel_id and b.status = 'checked_out'), p.created_at) < ${cutoff}
        order by p.created_at, p.id`);
      const signatures = await tx.execute<{ id: string; booking_id: string; storage_path: string }>(sql`
        select s.id, s.booking_id, s.storage_path
        from booking_signatures s
        join bookings b on b.id = s.booking_id and b.hotel_id = s.hotel_id
        where s.deleted_at is null and b.status not in ('booked', 'checked_in')
          and coalesce(b.checked_out_at, b.check_out::timestamptz) < ${cutoff}
        order by s.created_at, s.id`);
      return { photos: photos.rows, signatures: signatures.rows };
    });

    // The files are removed from storage first, a few at a time. A file that cannot be removed keeps its record, to be tried again.
    const removed = async (items: { id: string; storage_path: string }[]) => {
      const done: string[] = [];
      const failed: { id: string; reason: string }[] = [];
      for (let i = 0; i < items.length; i += 8) {
        await Promise.all(items.slice(i, i + 8).map(async (item) => {
          try { await store.remove(item.storage_path); done.push(item.id); } catch (error) { failed.push({ id: item.id, reason: reasonOf(error) }); }
        }));
      }
      return { done, failed };
    };
    const photos = await removed(due.photos);
    const signatures = await removed(due.signatures);

    await system.transaction(async (tx) => {
      await tx.execute(sql`select set_config('search_path', ${hotel.schema}, true)`);
      const audit = tx as unknown as Db;
      const entries: AuditEntry[] = [];
      if (photos.done.length) {
        await tx.update(idPhotos).set({ deletedAt: now, eraseError: null }).where(inArray(idPhotos.id, photos.done));
        const guestOf = new Map(due.photos.map((p) => [p.id, p.guest_id]));
        entries.push(...photos.done.map((id) => ({ actorId: null, hotelId: hotel.id, action: "id_photo.erase", entityType: "guest", entityId: guestOf.get(id), after: { fileId: id, retentionDays: days } })));
      }
      for (const reason of new Set(photos.failed.map((f) => f.reason))) {
        const ids = photos.failed.filter((f) => f.reason === reason).map((f) => f.id);
        await tx.update(idPhotos).set({ eraseAttempts: sql`${idPhotos.eraseAttempts} + 1`, eraseError: reason }).where(inArray(idPhotos.id, ids));
        const guestOf = new Map(due.photos.map((p) => [p.id, p.guest_id]));
        entries.push(...ids.map((id) => ({ actorId: null, hotelId: hotel.id, action: "id_photo.erase_failed", entityType: "guest", entityId: guestOf.get(id), after: { fileId: id, reason } })));
      }

      // The ID number goes together with the photos: the same period, counted from the last checkout.
      const numbers = await tx.execute<{ id: string }>(sql`
        update guests g set id_number_enc = '', id_last4 = '', updated_at = now()
        where g.id_number_enc <> ''
          and not exists (
            select 1 from bookings b
            join booking_guests bg on bg.booking_id = b.id and bg.hotel_id = b.hotel_id
            where bg.guest_id = g.id and b.hotel_id = g.hotel_id and b.status in ('booked', 'checked_in'))
          and coalesce((
            select max(b.checked_out_at) from bookings b
            join booking_guests bg on bg.booking_id = b.id and bg.hotel_id = b.hotel_id
            where bg.guest_id = g.id and b.hotel_id = g.hotel_id and b.status = 'checked_out'), g.created_at) < ${cutoff}
        returning g.id`);
      entries.push(...numbers.rows.map((g) => ({ actorId: null, hotelId: hotel.id, action: "guest.id_number_erase", entityType: "guest", entityId: g.id, after: { retentionDays: days } })));

      if (signatures.done.length) {
        await tx.update(bookingSignatures).set({ deletedAt: now, eraseError: null }).where(inArray(bookingSignatures.id, signatures.done));
        const bookingOf = new Map(due.signatures.map((s) => [s.id, s.booking_id]));
        entries.push(...signatures.done.map((id) => ({ actorId: null, hotelId: hotel.id, action: "signature.erase", entityType: "booking", entityId: bookingOf.get(id), after: { fileId: id, retentionDays: days } })));
      }
      for (const reason of new Set(signatures.failed.map((f) => f.reason))) {
        await tx.update(bookingSignatures).set({ eraseAttempts: sql`${bookingSignatures.eraseAttempts} + 1`, eraseError: reason }).where(inArray(bookingSignatures.id, signatures.failed.filter((f) => f.reason === reason).map((f) => f.id)));
      }
      await recordAudits(audit, entries);

      run.erased += photos.done.length;
      run.failed += photos.failed.length + signatures.failed.length;
      run.numbers! += numbers.rows.length;
      run.signatures! += signatures.done.length;
    });
  }
  return run;
}
