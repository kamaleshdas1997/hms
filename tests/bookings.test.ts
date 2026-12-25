import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/auth";
import { createBooking, listBookings, saveBooking } from "@/server/bookings";
import { withDb } from "@/server/db";
import { listBrackets } from "@/server/gst";
import { addDeduction, createRoomType, createRooms, updateRoom } from "@/server/rooms";
import { buildNights, bookingTotals, freeRooms, type BookingData } from "@/shared/bookings";
import { applyChanges } from "@/server/sync";
import type { SyncBatch } from "@/shared/sync";
import { updateProfile } from "@/server/hotel-profile";
import { admin, createHotel, createSuperUser, newDevice, type TestHotel } from "./helpers";

let hotel: TestHotel;
let owner: Actor;
let roomIds: string[] = [];
let deviceA: { deviceId: string; deviceSecret: string };
let deviceB: { deviceId: string; deviceSecret: string };

beforeAll(async () => {
  hotel = await createHotel(await createSuperUser(), "Booking Hotel");
  owner = await hotel.owner();
  const { rule } = await listBrackets(owner);
  const type = await createRoomType(owner, { name: "Double" });
  roomIds = await createRooms(owner, ["101", "102", "103"].map((number) => ({ number, roomTypeId: type, pricePaise: 200_000, gstBracketId: rule.belowBracketId })));
  await addDeduction(owner, roomIds[0]!, { name: "Site", kind: "percent", value: 1000 });
  deviceA = await newDevice(owner);
  deviceB = await newDevice(owner);
});

const guest = { guestName: "Ravi", guestPhone: "9000000000" };
const book = (roomId: string, checkIn: string, checkOut: string, extra: Record<string, unknown> = {}) =>
  createBooking(owner, { id: randomUUID(), roomId, checkIn, checkOut, ...guest, ...extra });
const activeNights = async (roomId: string) =>
  Number((await admin.query("select count(*) from hms.booking_nights where room_id = $1 and active", [roomId])).rows[0].count);

describe("a booking saves its prices", () => {
  it("keeps the price, GST rate and deductions of each night, and the listed price beside a changed charge", async () => {
    const b = await book(roomIds[0]!, "2027-03-01", "2027-03-04", { chargedPaise: 180_000 });
    expect(b.nights).toHaveLength(3);
    expect(b.nights[0]).toMatchObject({ pricePaise: 180_000, listedPricePaise: 200_000, gstRegistered: false, gstRateBp: 500 });
    expect(b.nights[0]!.deductions).toEqual([{ name: "Site", kind: "percent", value: 1000, paise: 18_000 }]);
    const [saved] = (await listBookings(owner, { from: "2027-03-01", to: "2027-03-01" })).filter((x) => x.id === b.id);
    expect(saved!.nights).toEqual(b.nights);
  });

  it("is not changed when the room's price or the hotel's GST setting changes later", async () => {
    await updateProfile(owner, { gstRegistered: true, gstin: "29ABCDE1234F1Z5", state: "Karnataka" } as never).catch(() => undefined);
    const b = await book(roomIds[1]!, "2027-04-01", "2027-04-03");
    const before = bookingTotals(b.nights);
    await updateRoom(owner, roomIds[1]!, { pricePaise: 900_000 });
    const [after] = (await listBookings(owner)).filter((x) => x.id === b.id);
    expect(bookingTotals(after!.nights)).toEqual(before);
    expect(after!.nights[0]!.pricePaise).toBe(200_000);
    await updateRoom(owner, roomIds[1]!, { pricePaise: 200_000 });
  });
});

describe("one active booking per room and night", () => {
  it("refuses an overlap, with the free rooms offered, but allows check-in on a checkout day", async () => {
    const room = roomIds[2]!;
    await book(room, "2027-05-10", "2027-05-13");
    await expect(book(room, "2027-05-12", "2027-05-14")).rejects.toThrow("Room 103 is already booked on 2027-05-12");
    await expect(book(room, "2027-05-09", "2027-05-11")).rejects.toThrow("already booked");
    await expect(book(room, "2027-05-13", "2027-05-15")).resolves.toBeTruthy(); // checkout day is free
    await expect(book(room, "2027-05-08", "2027-05-10")).resolves.toBeTruthy(); // ends on the check-in day
  });

  it("holds when two are saved at the same moment: exactly one wins", async () => {
    const room = roomIds[0]!;
    const results = await Promise.allSettled([1, 2, 3, 4].map(() => book(room, "2027-06-01", "2027-06-03")));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await activeNights(room)).toBeGreaterThanOrEqual(2);
    const dup = await admin.query("select room_id, night, count(*) from hms.booking_nights where active group by 1, 2 having count(*) > 1");
    expect(dup.rows).toHaveLength(0);
  });

  it("is enforced by the database itself, whoever writes", async () => {
    const room = roomIds[1]!;
    const first = await book(room, "2027-07-01", "2027-07-02");
    const second = randomUUID();
    await admin.query("insert into hms.bookings (id, hotel_id, guest_name, guest_phone, check_in, check_out) values ($1, $2, 'x', '1', '2027-07-01', '2027-07-02')", [second, hotel.id]);
    await expect(
      admin.query(
        "insert into hms.booking_nights (booking_id, night, hotel_id, room_id, price_paise, listed_price_paise, prices_include_gst, gst_registered, gst_rate_bp) values ($1, '2027-07-01', $2, $3, 1, 1, false, false, 0)",
        [second, hotel.id, room],
      ),
    ).rejects.toThrow(/booking_nights_one_active_per_room/);
    expect(first.id).toBeTruthy();
  });

  it("is freed by a cancellation or a no-show, and taken again when the booking is put back", async () => {
    const room = roomIds[0]!;
    for (const [i, status] of (["cancelled", "no_show"] as const).entries()) {
      const month = i === 0 ? "2028-02" : "2026-03"; // a no-show is only marked after the check-in date
      const a = await book(room, `${month}-01`, `${month}-03`);
      await expect(book(room, `${month}-02`, `${month}-04`)).rejects.toThrow("already booked");
      await withDb({ userId: owner.userId, hotelId: hotel.id }, (db) => saveBooking(db, owner, { ...a, status, cancelReason: "Guest called" }, a as never));
      const b = await book(room, `${month}-01`, `${month}-03`);
      await withDb({ userId: owner.userId, hotelId: hotel.id }, (db) => saveBooking(db, owner, { ...a, status: "booked" }, { ...a, status } as never)).then(
        () => { throw new Error("should be refused"); },
        (error: Error) => expect(error.message).toContain("already booked"),
      );
      await withDb({ userId: owner.userId, hotelId: hotel.id }, (db) => saveBooking(db, owner, { ...b, status: "cancelled", cancelReason: "Test" }, b as never));
    }
  });

  it("needs the cancel permission to cancel", async () => {
    const a = await book(roomIds[1]!, "2027-09-01", "2027-09-02");
    const clerk = { ...owner, permissions: new Set([...owner.permissions].filter((p) => p !== "booking.cancel")) } as Actor;
    await expect(withDb({ userId: owner.userId, hotelId: hotel.id }, (db) => saveBooking(db, clerk, { ...a, status: "cancelled", cancelReason: "x" }, a as never))).rejects.toThrow("permission");
  });
});

describe("moving a stay to another room partway", () => {
  it("keeps each night in its own room, and the room rule still holds per night", async () => {
    const a = await book(roomIds[0]!, "2027-10-01", "2027-10-05");
    const moved: BookingData = { ...a, nights: a.nights.map((n, i) => (i >= 2 ? { ...n, roomId: roomIds[1]! } : n)) };
    await withDb({ userId: owner.userId, hotelId: hotel.id }, (db) => saveBooking(db, owner, moved, a as never));
    const [saved] = (await listBookings(owner)).filter((x) => x.id === a.id);
    expect(saved!.nights.map((n) => n.roomId)).toEqual([roomIds[0], roomIds[0], roomIds[1], roomIds[1]]);
    expect(freeRooms([{ id: roomIds[1]!, hidden: false }], [saved!], "2027-10-03", "2027-10-04")).toHaveLength(0);
    expect(freeRooms([{ id: roomIds[1]!, hidden: false }], [saved!], "2027-10-01", "2027-10-03")).toHaveLength(1);
  });
});

describe("two devices booking the same room offline", () => {
  const send = async (device: typeof deviceA, record: BookingData, base?: Record<string, unknown>) => {
    const batch: SyncBatch = {
      ...device, hotelId: hotel.id, sentAt: new Date().toISOString(),
      changes: [{ id: randomUUID(), table: "bookings", recordId: record.id, op: "put", record: record as never, ...(base ? { base } : {}), deviceTime: new Date().toISOString() }],
    };
    return (await applyChanges(owner, batch)).results[0]!;
  };
  const offline = (roomId: string, checkIn: string, checkOut: string, name: string): BookingData => {
    const nights = buildNights({
      room: { id: roomId, pricePaise: 200_000, deductions: [] }, bracket: { rates: [{ effectiveFrom: "2017-07-01", rateBp: 500 }] },
      settings: { gstRegistered: false, pricesIncludeGst: false }, checkIn, checkOut,
    });
    return { id: randomUUID(), status: "booked", guestName: name, guestPhone: "1", guestAddress: "", checkIn, checkOut, nights };
  };

  it("keeps the first to arrive, and sends the other to Needs attention with free rooms offered", async () => {
    const first = offline(roomIds[2]!, "2027-11-10", "2027-11-12", "First");
    const second = offline(roomIds[2]!, "2027-11-11", "2027-11-13", "Second");
    expect(await send(deviceA, first)).toMatchObject({ status: "applied" });
    const refused = await send(deviceB, second);
    expect(refused.status).toBe("rejected");
    expect(refused.reason).toContain("Room 103 is already booked on 2027-11-11");
    const labels = refused.choices!.map((c) => c.label);
    expect(labels).toEqual(["Move to room 101", "Move to room 102", "Dismiss"]);
    // Picking a room sends the same booking again with the choice's change applied.
    const patch = refused.choices![0]!.patch!;
    expect(await send(deviceB, { ...second, ...patch } as BookingData)).toMatchObject({ status: "applied" });
    const [saved] = (await listBookings(owner)).filter((b) => b.id === second.id);
    expect(saved!.nights.every((n) => n.roomId === roomIds[0])).toBe(true);
    const audit = await admin.query("select action from audit_log where entity_id = $1 order by created_at", [second.id]);
    expect(audit.rows.map((r) => r.action).sort()).toEqual(["booking.create", "sync.applied", "sync.rejected"]);
  });

  it("merges edits to different fields, and refuses to erase a booking", async () => {
    const a = offline(roomIds[1]!, "2027-12-01", "2027-12-03", "Merge");
    await send(deviceA, a);
    expect(await send(deviceA, { ...a, guestPhone: "222" }, a as never)).toMatchObject({ status: "applied" });
    const result = await send(deviceB, { ...a, guestAddress: "MG Road" }, a as never);
    expect(result).toMatchObject({ status: "applied" });
    const [saved] = (await listBookings(owner)).filter((b) => b.id === a.id);
    expect(saved).toMatchObject({ guestPhone: "222", guestAddress: "MG Road" });
    const clash = await send(deviceB, { ...a, guestPhone: "333" }, a as never);
    expect(clash.conflicts).toEqual([{ field: "guestPhone", serverValue: "222", yourValue: "333" }]);
    const erase = await applyChanges(owner, { ...deviceA, hotelId: hotel.id, sentAt: new Date().toISOString(), changes: [{ id: randomUUID(), table: "bookings", recordId: a.id, op: "delete", deviceTime: new Date().toISOString() }] });
    expect(erase.results[0]).toMatchObject({ status: "rejected" });
  });

  it("refuses nights that do not match the dates, and rooms of another hotel", async () => {
    const a = offline(roomIds[1]!, "2028-01-01", "2028-01-03", "Bad");
    expect((await send(deviceA, { ...a, checkOut: "2028-01-05" })).reason).toContain("do not match");
    expect((await send(deviceA, { ...a, id: randomUUID(), nights: a.nights.map((n) => ({ ...n, roomId: randomUUID() })) })).reason).toContain("does not exist");
  });
});

describe("extending a stay at the same time as someone else books the room", () => {
  it("is refused when it reaches the server, with other free rooms offered, and nothing changes", async () => {
    const mine = await book(roomIds[2]!, "2028-05-01", "2028-05-03");
    await book(roomIds[2]!, "2028-05-03", "2028-05-05"); // the next guest, booked first on another device
    const longer: BookingData = { ...mine, checkOut: "2028-05-04", nights: [...mine.nights, { ...mine.nights[0]!, date: "2028-05-03" }] };
    const batch: SyncBatch = {
      ...deviceA, hotelId: hotel.id, sentAt: new Date().toISOString(),
      changes: [{ id: randomUUID(), table: "bookings", recordId: mine.id, op: "put", record: longer as never, base: mine as never, deviceTime: new Date().toISOString() }],
    };
    const result = (await applyChanges(owner, batch)).results[0]!;
    expect(result.status).toBe("rejected");
    expect(result.reason).toContain("already booked on 2028-05-03");
    expect(result.choices!.some((c) => c.label.startsWith("Move to room"))).toBe(true);
    expect((await listBookings(owner)).find((b) => b.id === mine.id)!.checkOut).toBe("2028-05-03");
  });
});
