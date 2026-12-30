import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Actor } from "@/server/auth";
import { withDb } from "@/server/db";
import { listGuests, saveGuest } from "@/server/guests";
import { storeIdPhoto } from "@/server/id-photos";
import { memoryPhotoStore, setPhotoStore, type PhotoStore } from "@/server/photo-store";
import { getRetentionDays, runPhotoRetention, setRetentionDays } from "@/server/retention";
import { expiredWaitingPhotos } from "@/shared/retention";
import { PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { admin, createHotel, createSuperUser, type TestHotel } from "./helpers";

const store = memoryPhotoStore();
let superUser: Actor;
let hotel: TestHotel;
let owner: Actor;
let system: PrismaClient;
const NOW = new Date("2027-06-01T00:00:00Z");

beforeAll(async () => {
  setPhotoStore(store);
  superUser = await createSuperUser();
  hotel = await createHotel(superUser, "Retention Hotel");
  owner = await hotel.owner();
  const url = new URL(process.env.DIRECT_URL ?? process.env.DATABASE_URL!);
  url.searchParams.delete("schema");
  system = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.toString() }) });
});
beforeEach(async () => { await admin.query("update hms.retention_settings set photo_retention_days = null"); });

const picture = () => sharp({ create: { width: 8, height: 8, channels: 3, background: "#369" } }).jpeg().toBuffer();
/** A guest with one photo saved on `savedOn`, and one booking in `status` that ended on `checkedOut`. */
async function guestWithPhoto(opts: { status?: string; checkedOut?: string; savedOn?: string }) {
  const guest = randomUUID();
  const photo = randomUUID();
  await withDb({ userId: owner.userId, hotelId: hotel.id }, async (db) => {
    await saveGuest(db, owner, { id: guest, name: "Retention Guest", phone: "1" });
    await storeIdPhoto(db, owner, { id: photo, guestId: guest, bytes: await picture(), consent: true });
  });
  if (opts.savedOn) await admin.query("update hms.id_photos set created_at = $2 where id = $1", [photo, opts.savedOn]);
  if (opts.status) {
    const booking = randomUUID();
    await admin.query(
      "insert into hms.bookings (id, hotel_id, status, guest_name, guest_phone, check_in, check_out, checked_out_at) values ($1, $2, $3, 'x', '1', '2027-01-01', '2027-01-02', $4)",
      [booking, hotel.id, opts.status, opts.checkedOut ?? null],
    );
    await admin.query("insert into hms.booking_guests (booking_id, guest_id, hotel_id, is_main) values ($1, $2, $3, true)", [booking, guest, hotel.id]);
  }
  const path = (await admin.query("select storage_path from hms.id_photos where id = $1", [photo])).rows[0].storage_path as string;
  return { guest, photo, path };
}
const erasedAt = async (id: string) => (await admin.query("select deleted_at from hms.id_photos where id = $1", [id])).rows[0].deleted_at as Date | null;

describe("the retention period", () => {
  it("starts off, is changed only by the super user, and each change is in the audit log", async () => {
    expect(await getRetentionDays(owner)).toBeNull();
    await expect(setRetentionDays(owner, 30)).rejects.toThrow();
    await setRetentionDays(superUser, 90);
    expect(await getRetentionDays(owner)).toBe(90);
    await expect(setRetentionDays(superUser, 0)).rejects.toThrow("whole number");
    await setRetentionDays(superUser, null);
    expect(await getRetentionDays(owner)).toBeNull();
    const log = (await admin.query("select after from hms.audit_log where action = 'retention.set' and actor_user_id = $1 order by created_at", [superUser.userId])).rows;
    expect(log.map((r) => r.after.days)).toEqual([90, null]);
  });
});

describe("the daily job", () => {
  it("erases nothing while no period is set", async () => {
    const a = await guestWithPhoto({ status: "checked_out", checkedOut: "2020-01-01T00:00:00Z" });
    expect(await runPhotoRetention(system, store, NOW)).toEqual({ erased: 0, failed: 0 });
    expect(store.files.has(a.path)).toBe(true);
  });

  it("erases photos from storage once the period since checkout has passed, and keeps the guest and booking", async () => {
    await admin.query("update hms.retention_settings set photo_retention_days = 30");
    const old = await guestWithPhoto({ status: "checked_out", checkedOut: "2027-04-01T00:00:00Z" });
    const recent = await guestWithPhoto({ status: "checked_out", checkedOut: "2027-05-20T00:00:00Z" });
    const staying = await guestWithPhoto({ status: "checked_in", savedOn: "2020-01-01T00:00:00Z" });
    const neverStayed = await guestWithPhoto({ savedOn: "2027-01-01T00:00:00Z" });
    const run = await runPhotoRetention(system, store, NOW);
    expect(run.failed).toBe(0);
    expect(run.erased).toBeGreaterThanOrEqual(2);
    expect(store.files.has(old.path)).toBe(false);
    expect(store.files.has(neverStayed.path)).toBe(false);
    expect(store.files.has(recent.path)).toBe(true);
    expect(store.files.has(staying.path)).toBe(true);
    expect(await erasedAt(old.photo)).not.toBeNull();
    expect(await erasedAt(recent.photo)).toBeNull();
    const guest = (await listGuests(owner)).find((g) => g.id === old.guest)!;
    expect(guest).toMatchObject({ name: "Retention Guest", idPhotos: 0, idPhotosErased: 1 });
    expect((await admin.query("select count(*)::int as n from hms.booking_guests where guest_id = $1", [old.guest])).rows[0].n).toBe(1);
    const log = (await admin.query("select actor_user_id, hotel_id from hms.audit_log where action = 'id_photo.erase' and entity_id = $1", [old.guest])).rows;
    expect(log).toEqual([{ actor_user_id: null, hotel_id: hotel.id }]);
    // A second run has nothing left to do.
    expect((await runPhotoRetention(system, store, NOW)).erased).toBe(0);
  });

  it("keeps a photo whose erase failed, reports it, and tries again at the next run", async () => {
    await admin.query("update hms.retention_settings set photo_retention_days = 30");
    const a = await guestWithPhoto({ status: "checked_out", checkedOut: "2027-01-01T00:00:00Z" });
    const broken: PhotoStore = { ...store, remove: async () => { throw new Error("storage is down"); } };
    const first = await runPhotoRetention(system, broken, NOW);
    expect(first.failed).toBeGreaterThanOrEqual(1);
    expect(await erasedAt(a.photo)).toBeNull();
    const row = (await admin.query("select erase_attempts, erase_error from hms.id_photos where id = $1", [a.photo])).rows[0];
    expect(row).toEqual({ erase_attempts: 1, erase_error: "storage is down" });
    expect((await admin.query("select 1 from hms.audit_log where action = 'id_photo.erase_failed' and entity_id = $1", [a.guest])).rowCount).toBe(1);
    const second = await runPhotoRetention(system, store, NOW);
    expect(second.failed).toBe(0);
    expect(store.files.has(a.path)).toBe(false);
    expect(await erasedAt(a.photo)).not.toBeNull();
  });
});

describe("photos waiting on a device", () => {
  const waiting = [
    { changeId: "old", table: "idPhotos", createdAt: "2027-01-01T00:00:00Z" },
    { changeId: "new", table: "idPhotos", createdAt: "2027-05-30T00:00:00Z" },
    { changeId: "other", table: "guests", createdAt: "2020-01-01T00:00:00Z" },
  ];
  it("are erased once the period has passed, and not while it is off", () => {
    expect(expiredWaitingPhotos(waiting, 30, NOW)).toEqual(["old"]);
    expect(expiredWaitingPhotos(waiting, null, NOW)).toEqual([]);
  });
});

describe("the ID number and the signature go with the photos", () => {
  it("are erased in the same run, once the guest has left and the period has passed, and not before", async () => {
    const guest = randomUUID();
    await withDb({ userId: owner.userId, hotelId: hotel.id }, (db) => saveGuest(db, owner, { id: guest, name: "Number Guest", phone: "1", idType: "aadhaar", idNumber: "123456789012" }));
    const booking = randomUUID();
    await admin.query(
      "insert into hms.bookings (id, hotel_id, status, guest_name, guest_phone, check_in, check_out, checked_out_at) values ($1, $2, 'checked_out', 'x', '1', '2027-01-01', '2027-01-02', '2027-01-02T10:00:00Z')",
      [booking, hotel.id],
    );
    await admin.query("insert into hms.booking_guests (booking_id, guest_id, hotel_id, is_main) values ($1, $2, $3, true)", [booking, guest, hotel.id]);
    const sigPath = `${hotel.id}/sig-${randomUUID()}`;
    await store.put(sigPath, new Uint8Array([1, 2, 3]));
    await admin.query(
      "insert into hms.booking_signatures (id, hotel_id, booking_id, storage_path, mime, bytes, consent_at, signed_at, created_by) values ($1, $2, $3, $4, 'image/png', 3, now(), now(), $5)",
      [randomUUID(), hotel.id, booking, sigPath, owner.userId],
    );
    // Off: nothing is erased.
    expect(await runPhotoRetention(system, store, NOW)).toMatchObject({ erased: 0, failed: 0 });
    expect((await admin.query("select id_last4 from hms.guests where id = $1", [guest])).rows[0].id_last4).toBe("9012");
    // On, with the checkout well past the period.
    await setRetentionDays(superUser, 30);
    const run = await runPhotoRetention(system, store, NOW);
    expect(run.numbers).toBeGreaterThanOrEqual(1);
    expect(run.signatures).toBeGreaterThanOrEqual(1);
    expect((await admin.query("select id_number_enc, id_last4 from hms.guests where id = $1", [guest])).rows[0]).toEqual({ id_number_enc: "", id_last4: "" });
    expect((await admin.query("select deleted_at from hms.booking_signatures where storage_path = $1", [sigPath])).rows[0].deleted_at).not.toBeNull();
    expect(store.files.has(sigPath)).toBe(false);
  });
});
