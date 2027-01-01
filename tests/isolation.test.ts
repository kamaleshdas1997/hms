import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/auth";
import { applyChanges, registerSyncTable } from "@/server/sync";
import { addDeduction, createRooms, createRoomType } from "@/server/rooms";
import { createBooking, saveBooking } from "@/server/bookings";
import { listBills, saveBill } from "@/server/bills";
import { issueCreditNote } from "@/server/credit-notes";
import { listBookings } from "@/server/bookings";
import { buildBillSnapshot } from "@/shared/bills";
import { formatBillNumber } from "@/shared/bill-number";
import { addPaymentEntry } from "@/server/payments";
import { setRoomStatus } from "@/server/room-status";
import { saveGuest } from "@/server/guests";
import { storeIdPhoto } from "@/server/id-photos";
import { memoryPhotoStore, setPhotoStore } from "@/server/photo-store";
import sharp from "sharp";
import { buildNights } from "@/shared/bookings";
import { eq } from "drizzle-orm";
import { closeDb, withDb } from "@/server/db";
import { bookings } from "@/server/schema";
import { changeExpenses, listCategories } from "@/server/expenses";
import { createInvoice } from "@/server/plans";
import { storeSignature } from "@/server/signatures";
import { setStorageProvider } from "@/server/hotel-storage";
import { admin, createHotel, createSuperUser, newDevice, rawSql, schemaOf, type TestHotel } from "./helpers";

// These tests write SQL with no hotel filter on purpose. The database alone must
// keep hotels apart when application code forgets to.

const TENANT_TABLES = ["hotel_members", "role_permissions", "subscriptions", "audit_log", "sync_changes", "devices", "room_types", "rooms", "room_deductions", "bookings", "booking_nights", "guests", "booking_guests", "id_photos", "payments", "room_status", "bills", "credit_notes", "expense_categories", "expenses", "subscription_changes", "invoices", "hotel_data_versions", "booking_signatures", "hotel_storage"];
/** Only the owner can see these; a manager sees nothing of them. */
const OWNER_ONLY = ["expense_categories", "expenses", "subscription_changes", "invoices"];

let superUser: Actor;
let a: TestHotel;
let b: TestHotel;
registerSyncTable("isolation_test", { permission: "booking.edit", apply: async () => {} });
beforeAll(async () => {
  superUser = await createSuperUser();
  [a, b] = await Promise.all([createHotel(superUser, "Hotel A"), createHotel(superUser, "Hotel B")]);
  for (const hotel of [a, b]) {
    const owner = await hotel.owner();
    const typeId = await createRoomType(owner, { name: "Isolation type" });
    const [roomId] = await createRooms(owner, [{ number: "1", roomTypeId: typeId, pricePaise: 100_000, gstRateBp: 500 }]);
    await addDeduction(owner, roomId!, { name: "Commission", kind: "percent", value: 1000 });
    await createBooking(owner, { id: randomUUID(), roomId: roomId!, checkIn: "2027-01-01", checkOut: "2027-01-03", guestName: "G", guestPhone: "1" });
    await withDb({ userId: owner.userId, hotelId: hotel.id }, (db) => setRoomStatus(db, owner, { id: roomId, status: "dirty", changedAt: new Date().toISOString() }));
    const guestId = randomUUID();
    await withDb({ userId: owner.userId, hotelId: hotel.id }, async (db) => {
      const [b] = await db.select({ id: bookings.id }).from(bookings).limit(1);
      await addPaymentEntry(db, owner, { id: randomUUID(), bookingId: b!.id, kind: "payment", amountPaise: 100, method: "cash", paidOn: "2027-01-01" });
      await saveBill(db, owner, { id: randomUUID(), bookingId: b!.id, gstApplied: true });
    });
    await withDb({ userId: owner.userId, hotelId: hotel.id }, async (db) => {
      await saveGuest(db, owner, { id: guestId, name: "Isolation Guest", phone: "1" });
      setPhotoStore(memoryPhotoStore());
      await storeIdPhoto(db, owner, { id: randomUUID(), guestId, bytes: await sharp({ create: { width: 4, height: 4, channels: 3, background: "#000" } }).png().toBuffer() });
      const signedStay = randomUUID();
      await saveBooking(db, owner, {
        id: signedStay, status: "booked", guestName: "G", guestPhone: "1", guestAddress: "", checkIn: "2027-01-10", checkOut: "2027-01-11",
        guests: [{ guestId, main: true }],
        nights: buildNights({ room: { id: roomId!, pricePaise: 100_000, gstRateBp: 500, deductions: [] }, settings: { gstRegistered: false, pricesIncludeGst: false }, checkIn: "2027-01-10", checkOut: "2027-01-11" }),
      });
    });
    await withDb({ userId: owner.userId, hotelId: hotel.id }, async (db) => {
      const [signed] = await db.select({ id: bookings.id }).from(bookings).where(eq(bookings.checkIn, "2027-01-10")).limit(1);
      await storeSignature(db, owner, { id: randomUUID(), bookingId: signed!.id, consent: true, signedAt: new Date().toISOString(), bytes: await sharp({ create: { width: 8, height: 4, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer() });
    });
    await setStorageProvider(superUser, hotel.id, "supabase"); // gives the hotel a row of storage settings
    const [category] = await listCategories(owner);
    await changeExpenses(owner, { action: "add_expense", id: randomUUID(), categoryId: category!.id, spentOn: "2027-01-02", amountPaise: 5_000, note: "Isolation expense" });
    await createInvoice(superUser, { id: randomUUID(), hotelId: hotel.id, periodStart: "2027-01-01", periodEnd: "2027-01-31", amountPaise: 1_000 });
    await newDevice(await hotel.manager());
    const device = await newDevice(await hotel.owner());
    await applyChanges(await hotel.owner(), {
      ...device, hotelId: hotel.id, sentAt: new Date().toISOString(),
      changes: [{ id: randomUUID(), table: "isolation_test", recordId: "x", op: "put", deviceTime: new Date().toISOString() }],
    });
    // An issued bill with a credit note, so that there is something of each hotel to keep apart.
    const who = await hotel.owner();
    const draft = (await listBills(who))[0]!; // the draft made above
    const stay = (await listBookings(who)).find((x) => x.id === draft.bookingId)!;
    const billId = draft.id;
    const series = (await admin.query("select bill_series from hms.devices where id = $1", [device.deviceId])).rows[0].bill_series as string;
    const number = formatBillNumber(series, "2627", 1);
    const issuedAt = new Date("2027-01-02T06:00:00Z").toISOString();
    const snapshot = buildBillSnapshot({
      number, issuedAt, hotel: { name: "Isolation", gstRegistered: false }, booking: stay,
      bill: { gstApplied: true, gstRemovedReason: "", gstRemovedByName: "", gstRemovedAt: null }, roomNumber: () => "1",
    });
    await applyChanges(who, {
      ...device, hotelId: hotel.id, sentAt: issuedAt,
      changes: [{ id: randomUUID(), table: "bills", recordId: billId, op: "put", deviceTime: issuedAt, record: { id: billId, bookingId: stay.id, gstApplied: true, issue: { number, series, fy: "2627", seq: 1, issuedAt, snapshot } } }],
    });
    await withDb({ userId: who.userId, hotelId: hotel.id }, (db) => issueCreditNote(db, who, { id: randomUUID(), billId, amountPaise: 1_000, reason: "Isolation test" }, new Date("2027-01-03T06:00:00Z")));
  }
});

// The app may not read a device's secret, so "select *" would be refused.
// The platform tables are in `hms`; a hotel's own tables are in the hotel's schema, which is the search path of its requests.
const HOTEL_TABLES = ["sync_changes", "room_types", "rooms", "room_deductions", "bookings", "booking_nights", "guests", "booking_guests", "id_photos", "payments", "room_status", "bills", "credit_notes", "expense_categories", "expenses", "booking_signatures"];
const q = (table: string) => (HOTEL_TABLES.includes(table) ? table : `hms.${table}`);
const columns = (table: string) => (table === "devices" ? "id, hotel_id" : "*");
type Rows = Record<string, unknown>[];
const read = (actor: Actor | null, hotelId: string | null, sql: string) =>
  withDb({ userId: actor?.userId, hotelId }, async (db) => (await db.execute(rawSql(sql, []))).rows as Rows);
/** Returns the number of changed rows. */
const write = (actor: Actor, hotelId: string | null, sql: string, values: string[] = []) =>
  withDb({ userId: actor.userId, hotelId }, async (db) => (await db.execute(rawSql(sql, values))).rowCount ?? 0);

describe("isolation between hotels", () => {
  it("covers every table that has a hotel_id", async () => {
    // The platform's tables and one hotel's own tables: every one that has a hotel_id has row-level security.
    const { rows } = await admin.query(`
      select c.relname, c.relrowsecurity from pg_class c
      join pg_attribute t on t.attrelid = c.oid and t.attname = 'hotel_id' and not t.attisdropped
      where c.relkind = 'r' and c.relnamespace in ('hms'::regnamespace, $1::regnamespace) order by 1`, [await schemaOf(a.id)]);
    expect(rows.every((r) => r.relrowsecurity)).toBe(true);
    expect(rows.map((r) => r.relname)).toEqual([...TENANT_TABLES, "sessions"].sort());
  });

  it.each(TENANT_TABLES)("shows only hotel A's rows of %s to people of hotel A", async (table) => {
    const people = OWNER_ONLY.includes(table) ? [await a.owner()] : [await a.owner(), await a.manager()];
    for (const actor of people) {
      const rows = await read(actor, a.id, `select distinct hotel_id from ${q(table)}`);
      expect(rows).toEqual([{ hotel_id: a.id }]);
    }
  });

  it.each(OWNER_ONLY)("shows nothing of %s to a manager, even of their own hotel", async (table) => {
    expect(await read(await a.manager(), a.id, `select hotel_id from ${q(table)}`)).toEqual([]);
  });

  it("keeps plans, plan history and invoices to the super user, and invoices from being changed or removed", async () => {
    const owner = await a.owner();
    const inv = "insert into hms.invoices (id, hotel_id, plan_code, period_start, period_end, amount_paise, created_by) values ($1::uuid, $2::uuid, 'trial', '2027-02-01', '2027-02-28', 1, $3::uuid)";
    const his = "insert into hms.subscription_changes (id, hotel_id, plan_code, starts_on, terms, changed_by) values ($1::uuid, $2::uuid, 'trial', '2027-02-01', '{}', $3::uuid)";
    for (const claimed of [a.id, b.id]) {
      await expect(write(owner, claimed, inv, [randomUUID(), a.id, owner.userId])).rejects.toThrow(/row-level security/);
      await expect(write(owner, claimed, his, [randomUUID(), a.id, owner.userId])).rejects.toThrow(/row-level security/);
    }
    expect(await write(owner, a.id, "update hms.plans set price_paise = 1 where code = 'pro'")).toBe(0);
    expect(await write(owner, a.id, "update hms.subscriptions set plan_code = 'pro'")).toBe(0);
    await expect(write(owner, a.id, "update hms.invoices set amount_paise = 1")).rejects.toThrow(/permission denied/);
    await expect(write(owner, a.id, "delete from hms.invoices")).rejects.toThrow(/permission denied/);
    await expect(write(owner, a.id, "update hms.subscription_changes set note = 'x'")).rejects.toThrow(/permission denied/);
    await expect(write(owner, a.id, "delete from hms.subscription_changes")).rejects.toThrow(/permission denied/);
  });

  it("refuses expenses in hotel B, for a manager, and keeps them from being removed", async () => {
    const owner = await a.owner();
    const [categoryB] = (await read(await b.owner(), b.id, "select id from expense_categories")).map((r) => String(r.id));
    const sql = "insert into expenses (id, hotel_id, category_id, spent_on, amount_paise, created_by) values ($1::uuid, $2::uuid, $3::uuid, '2027-01-01', 100, $4::uuid)";
    for (const claimed of [a.id, b.id]) await expect(write(owner, claimed, sql, [randomUUID(), b.id, categoryB!, owner.userId])).rejects.toThrow(/row-level security/);
    await expect(write(owner, a.id, sql, [randomUUID(), a.id, categoryB!, owner.userId])).rejects.toThrow(/foreign key|violates/);
    const [categoryA] = (await read(owner, a.id, "select id from expense_categories")).map((r) => String(r.id));
    const manager = await a.manager();
    await expect(write(manager, a.id, sql, [randomUUID(), a.id, categoryA!, manager.userId])).rejects.toThrow(/row-level security/);
    expect(await write(owner, a.id, "update expenses set note = 'x' where hotel_id = $1::uuid", [b.id])).toBe(0);
    expect(await write(owner, a.id, "update expense_categories set name = 'x' where hotel_id = $1::uuid", [b.id])).toBe(0);
    await expect(write(owner, a.id, "delete from expenses")).rejects.toThrow(/permission denied/);
    await expect(write(owner, a.id, "delete from expense_categories")).rejects.toThrow(/permission denied/);
  });

  it.each(["role_permissions", "subscriptions", "audit_log", "sync_changes", "devices", "room_types", "rooms", "room_deductions", "bookings", "booking_nights", "guests", "booking_guests", "id_photos", "payments", "room_status", "bills", "credit_notes", "expense_categories", "expenses", "subscription_changes", "invoices", "hotel_data_versions", "booking_signatures", "hotel_storage"])(
    "shows nothing of %s when someone from hotel A claims to be in hotel B",
    async (table) => {
      const rows = await read(await a.owner(), b.id, `select ${columns(table)} from ${q(table)}`);
      expect(rows).toEqual([]);
    },
  );

  it("does not show hotel B or its people to hotel A", async () => {
    const owner = await a.owner();
    for (const claimed of [a.id, b.id, null]) {
      const hotels = await read(owner, claimed, "select id from hms.hotels");
      expect(hotels).toEqual([{ id: a.id }]);
      const users = await read(owner, claimed, "select id from hms.users");
      const ids = users.map((r) => r.id);
      expect(ids).not.toContain((await b.owner()).userId);
      expect(ids).not.toContain(b.managerId);
    }
  });

  it("refuses inserts into hotel B", async () => {
    const owner = await a.owner();
    const denied = /row-level security/;
    for (const claimed of [a.id, b.id]) {
      await expect(
        write(owner, claimed, "insert into hms.hotel_members (hotel_id, user_id, role) values ($1::uuid, $2::uuid, 'manager')", [b.id, a.managerId]),
      ).rejects.toThrow(denied);
      await expect(
        write(owner, claimed, "insert into hms.role_permissions values ($1::uuid, 'manager', 'payment.refund')", [b.id]),
      ).rejects.toThrow(denied);
      await expect(
        write(owner, claimed, "insert into hms.audit_log (id, hotel_id, actor_user_id, action, entity_type) values ($1::uuid, $2::uuid, $3::uuid, 'x', 'x')", [randomUUID(), b.id, owner.userId]),
      ).rejects.toThrow(denied);
      await expect(
        write(owner, claimed, "insert into sync_changes (id, hotel_id, user_id, device_id, table_name, record_id, op, device_time, sent_at, status) values ($1::uuid, $2::uuid, $3::uuid, $1::uuid, 'x', 'x', 'put', now(), now(), 'applied')", [randomUUID(), b.id, owner.userId]),
      ).rejects.toThrow(denied);
    }
  });

  it("keeps a hotel's storage settings to its own people, and lets only its owner (or the app owner) change them", async () => {
    const owner = await a.owner();
    const manager = await a.manager();
    const denied = /row-level security/;
    for (const claimed of [a.id, b.id]) {
      await expect(write(owner, claimed, "insert into hms.hotel_storage (hotel_id, provider) values ($1::uuid, 'google_drive')", [b.id])).rejects.toThrow(denied);
    }
    expect(await write(owner, a.id, "update hms.hotel_storage set provider = 'google_drive' where hotel_id = $1::uuid", [b.id])).toBe(0);
    expect(await write(manager, a.id, "update hms.hotel_storage set provider = 'google_drive'")).toBe(0); // a manager changes nothing
    expect(await read(manager, a.id, "select provider from hms.hotel_storage")).toEqual([{ provider: "supabase" }]); // but may read it: photos are saved and opened by managers
    await expect(write(owner, a.id, "delete from hms.hotel_storage")).rejects.toThrow(/permission denied/);
    // A half-made connection (a folder without its token) is refused by the table itself.
    await expect(write(owner, a.id, "update hms.hotel_storage set folder_id = 'x'")).rejects.toThrow(/hotel_storage_connection/);
  });

  it("refuses rooms in hotel B, and a room of hotel A pointing at a type of hotel B", async () => {
    const owner = await a.owner();
    const denied = /row-level security/;
    const [typeB] = (await read(await b.owner(), b.id, "select id from room_types")).map((r) => String(r.id));
    for (const claimed of [a.id, b.id]) {
      await expect(
        write(owner, claimed, "insert into room_types (id, hotel_id, name, name_key) values ($1::uuid, $2::uuid, 'x', 'x')", [randomUUID(), b.id]),
      ).rejects.toThrow(denied);
      await expect(
        write(owner, claimed, "insert into rooms (id, hotel_id, number, number_key, room_type_id, price_paise, gst_rate_bp) values ($1::uuid, $2::uuid, '9', '9', $3::uuid, 1, 500)", [randomUUID(), b.id, typeB!]),
      ).rejects.toThrow(denied);
    }
    // The type belongs to hotel B, so the database refuses the link even from hotel A's own insert.
    await expect(
      write(owner, a.id, "insert into rooms (id, hotel_id, number, number_key, room_type_id, price_paise, gst_rate_bp) values ($1::uuid, $2::uuid, '9', '9', $3::uuid, 1, 500)", [randomUUID(), a.id, typeB!]),
    ).rejects.toThrow(/foreign key|violates/);
  });

  it("refuses bookings in hotel B, and nights that point at a room of hotel B", async () => {
    const owner = await a.owner();
    const denied = /row-level security/;
    const [roomB] = (await read(await b.owner(), b.id, "select id from rooms")).map((r) => String(r.id));
    const [bookingA] = (await read(owner, a.id, "select id from bookings")).map((r) => String(r.id));
    for (const claimed of [a.id, b.id]) {
      await expect(
        write(owner, claimed, "insert into bookings (id, hotel_id, guest_name, guest_phone, check_in, check_out) values ($1::uuid, $2::uuid, 'x', '1', '2027-02-01', '2027-02-02')", [randomUUID(), b.id]),
      ).rejects.toThrow(denied);
      await expect(
        write(owner, claimed, "insert into booking_nights (booking_id, night, hotel_id, room_id, price_paise, listed_price_paise, prices_include_gst, gst_registered, gst_rate_bp) values ($1::uuid, '2027-02-01', $2::uuid, $3::uuid, 1, 1, false, false, 0)", [bookingA!, b.id, roomB!]),
      ).rejects.toThrow(denied);
    }
    // Hotel A's own night cannot hold a room of hotel B.
    await expect(
      write(owner, a.id, "insert into booking_nights (booking_id, night, hotel_id, room_id, price_paise, listed_price_paise, prices_include_gst, gst_registered, gst_rate_bp) values ($1::uuid, '2027-02-01', $2::uuid, $3::uuid, 1, 1, false, false, 0)", [bookingA!, a.id, roomB!]),
    ).rejects.toThrow(/foreign key|violates/);
    // Bookings are cancelled, never erased, and hotel B's cannot be changed.
    await expect(write(owner, a.id, "delete from bookings")).rejects.toThrow(/permission denied/);
    expect(await write(owner, a.id, "update bookings set guest_name = 'Changed' where hotel_id = $1::uuid", [b.id])).toBe(0);
    expect(await write(owner, a.id, "delete from booking_nights where hotel_id = $1::uuid", [b.id])).toBe(0);
  });

  it("refuses guests in hotel B, and a booking of hotel A listing a guest of hotel B", async () => {
    const owner = await a.owner();
    const denied = /row-level security/;
    const [guestB] = (await read(await b.owner(), b.id, "select id from guests")).map((r) => String(r.id));
    const [bookingA] = (await read(owner, a.id, "select id from bookings")).map((r) => String(r.id));
    for (const claimed of [a.id, b.id]) {
      await expect(write(owner, claimed, "insert into guests (id, hotel_id, name, phone) values ($1::uuid, $2::uuid, 'x', '1')", [randomUUID(), b.id])).rejects.toThrow(denied);
      await expect(write(owner, claimed, "insert into booking_guests (booking_id, guest_id, hotel_id) values ($1::uuid, $2::uuid, $3::uuid)", [bookingA!, guestB!, b.id])).rejects.toThrow(denied);
    }
    await expect(write(owner, a.id, "insert into booking_guests (booking_id, guest_id, hotel_id) values ($1::uuid, $2::uuid, $3::uuid)", [bookingA!, guestB!, a.id])).rejects.toThrow(/foreign key|violates/);
    const [guestA] = (await read(owner, a.id, "select id from guests")).map((r) => String(r.id));
    for (const claimed of [a.id, b.id]) {
      await expect(write(owner, claimed, "insert into id_photos (id, hotel_id, guest_id, slot, storage_path, mime, bytes, created_by) values ($1::uuid, $2::uuid, $3::uuid, 1, $4, 'image/png', 10, $5::uuid)", [randomUUID(), b.id, guestB!, randomUUID(), owner.userId])).rejects.toThrow(denied);
    }
    await expect(write(owner, a.id, "insert into id_photos (id, hotel_id, guest_id, slot, storage_path, mime, bytes, created_by) values ($1::uuid, $2::uuid, $3::uuid, 1, $4, 'image/png', 10, $5::uuid)", [randomUUID(), a.id, guestB!, randomUUID(), owner.userId])).rejects.toThrow(/foreign key|violates/);
    // The app can add photo records but never change or erase them: that is the retention job's work.
    await expect(write(owner, a.id, "delete from id_photos")).rejects.toThrow(/permission denied/);
    await expect(write(owner, a.id, "update id_photos set deleted_at = now()")).rejects.toThrow(/permission denied/);
    expect(guestA).toBeTruthy();
    await expect(write(owner, a.id, "delete from guests")).rejects.toThrow(/permission denied/);
    expect(await write(owner, a.id, "update guests set name = 'Changed' where hotel_id = $1::uuid", [b.id])).toBe(0);
    expect(await write(owner, a.id, "delete from booking_guests where hotel_id = $1::uuid", [b.id])).toBe(0);
  });

  it("refuses bills in hotel B, and keeps them from being deleted", async () => {
    const owner = await a.owner();
    const [bookingB] = (await read(await b.owner(), b.id, "select id from bookings")).map((r) => String(r.id));
    const sql = "insert into bills (id, hotel_id, booking_id, created_by) values ($1::uuid, $2::uuid, $3::uuid, $4::uuid)";
    for (const claimed of [a.id, b.id]) await expect(write(owner, claimed, sql, [randomUUID(), b.id, bookingB!, owner.userId])).rejects.toThrow(/row-level security/);
    await expect(write(owner, a.id, sql, [randomUUID(), a.id, bookingB!, owner.userId])).rejects.toThrow(/foreign key|violates/);
    expect(await write(owner, a.id, "update bills set status = 'void' where hotel_id = $1::uuid", [b.id])).toBe(0);
    await expect(write(owner, a.id, "delete from bills")).rejects.toThrow(/permission denied/);
  });

  it("refuses credit notes in hotel B, and keeps them from being changed or removed", async () => {
    const owner = await a.owner();
    const [billB] = (await read(await b.owner(), b.id, "select id from bills where status = 'issued'")).map((r) => String(r.id));
    const sql = "insert into credit_notes (id, hotel_id, bill_id, number, fy, seq, reason, base_paise, cgst_paise, sgst_paise, total_paise, covers_all, snapshot, issued_by, issued_by_name) values ($1::uuid, $2::uuid, $3::uuid, 'CN-2627-000009', '2627', 9, 'x', 100, 0, 0, 100, false, '{}', $4::uuid, 'x')";
    for (const claimed of [a.id, b.id]) await expect(write(owner, claimed, sql, [randomUUID(), b.id, billB!, owner.userId])).rejects.toThrow(/row-level security|needs an issued bill/);
    await expect(write(owner, a.id, "update credit_notes set reason = 'changed'")).rejects.toThrow(/permission denied/);
    await expect(write(owner, a.id, "delete from credit_notes")).rejects.toThrow(/permission denied/);
  });

  it("refuses payments in hotel B, and makes the ledger append-only", async () => {
    const owner = await a.owner();
    const [bookingB] = (await read(await b.owner(), b.id, "select id from bookings")).map((r) => String(r.id));
    const sql = "insert into payments (id, hotel_id, booking_id, kind, amount_paise, method, paid_on, recorded_by, recorded_by_name) values ($1::uuid, $2::uuid, $3::uuid, 'payment', 100, 'cash', '2027-01-01', $4::uuid, 'x')";
    for (const claimed of [a.id, b.id]) {
      await expect(write(owner, claimed, sql, [randomUUID(), b.id, bookingB!, owner.userId])).rejects.toThrow(/row-level security/);
    }
    await expect(write(owner, a.id, sql, [randomUUID(), a.id, bookingB!, owner.userId])).rejects.toThrow(/foreign key|violates/);
    await expect(write(owner, a.id, "update payments set amount_paise = 1")).rejects.toThrow(/permission denied/);
    await expect(write(owner, a.id, "delete from payments")).rejects.toThrow(/permission denied/);
  });

  it("refuses room status in hotel B, or for a room of hotel B", async () => {
    const owner = await a.owner();
    const [roomB] = (await read(await b.owner(), b.id, "select room_id as id from room_status")).map((r) => String(r.id));
    const sql = "insert into room_status (room_id, hotel_id, status, changed_at, changed_by) values ($1::uuid, $2::uuid, 'dirty', now(), $3::uuid)";
    for (const claimed of [a.id, b.id]) await expect(write(owner, claimed, sql, [roomB!, b.id, owner.userId])).rejects.toThrow(/row-level security|duplicate/);
    expect(await write(owner, a.id, "update room_status set status = 'clean' where hotel_id = $1::uuid", [b.id])).toBe(0);
    await expect(write(owner, a.id, "delete from room_status")).rejects.toThrow(/permission denied/);
  });

  it("does not update or delete rows of hotel B", async () => {
    const owner = await a.owner();
    for (const claimed of [a.id, b.id]) {
      const update = await write(owner, claimed, "update hms.hotel_members set removed_at = now() where hotel_id = $1::uuid", [b.id]);
      expect(update).toBe(0);
      const remove = await write(owner, claimed, "delete from hms.role_permissions where hotel_id = $1::uuid", [b.id]);
      expect(remove).toBe(0);
    }
    expect((await b.manager()).hotel?.id).toBe(b.id);
  });

  it("shows nothing when no user is set", async () => {
    for (const table of ["hotels", "sessions", ...TENANT_TABLES]) {
      const rows = await read(null, a.id, `select ${columns(table)} from ${q(table)}`);
      expect(rows).toEqual([]);
    }
  });
});

describe("rules the database repeats", () => {
  it("does not let a manager change permissions, roles or accounts", async () => {
    const manager = await a.manager();
    const denied = /row-level security|permission denied/;
    await expect(write(manager, a.id, "insert into hms.role_permissions values ($1::uuid, 'manager', 'payment.refund')", [a.id])).rejects.toThrow(denied);
    await expect(write(manager, a.id, "update hms.hotel_members set role = 'owner'")).rejects.toThrow(denied);
    await expect(write(manager, a.id, "update hms.users set is_super_user = true")).rejects.toThrow(denied);
    const others = await write(manager, a.id, "update hms.users set must_change_password = true where id <> $1::uuid", [manager.userId]);
    expect(others).toBe(0);
  });

  it("does not let an owner create another owner or a super user", async () => {
    const owner = await a.owner();
    await expect(write(owner, a.id, "insert into hms.hotel_members (hotel_id, user_id, role) values ($1::uuid, $2::uuid, 'owner')", [a.id, superUser.userId])).rejects.toThrow(/row-level security/);
    await expect(
      write(owner, a.id, "insert into hms.users (id, email, name, is_super_user) values ($1::uuid, 'x@example.com', 'x', true)", [randomUUID()]),
    ).rejects.toThrow(/row-level security/);
  });

  it("never lets the app erase records", async () => {
    for (const table of ["users", "hotels", "hotel_members", "audit_log", "sync_changes", "devices", "room_types", "rooms"]) {
      await expect(write(superUser, a.id, `delete from ${q(table)}`)).rejects.toThrow(/permission denied/);
    }
  });

  it("gives Supabase's public roles no way in, so a login token works only through the app", async () => {
    const { rows } = await admin.query(`
      select r.rolname from pg_roles r
      where r.rolname in ('anon', 'authenticated') and has_schema_privilege(r.oid, 'hms', 'usage')`);
    expect(rows).toEqual([]);
  });

  it("refuses to start with a login that can skip row-level security", async () => {
    const appUrl = process.env.DATABASE_URL;
    await closeDb();
    process.env.DATABASE_URL = process.env.DIRECT_URL;
    try {
      await expect(withDb({}, async () => null)).rejects.toThrow("skip row-level security");
    } finally {
      process.env.DATABASE_URL = appUrl;
    }
  });
});
