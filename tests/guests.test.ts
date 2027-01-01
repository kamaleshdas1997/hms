import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/auth";
import { listBookings, saveBooking } from "@/server/bookings";
import { withDb } from "@/server/db";
import { listGuests, saveGuest } from "@/server/guests";
import { createRoomType, createRooms } from "@/server/rooms";
import { applyChanges } from "@/server/sync";
import { buildNights, findGuests, type BookingData } from "@/shared/bookings";
import type { SyncBatch } from "@/shared/sync";
import { admin, createHotel, createSuperUser, newDevice, type TestHotel, inHotel } from "./helpers";

let hotel: TestHotel;
let other: TestHotel;
let owner: Actor;
let roomId = "";
let device: { deviceId: string; deviceSecret: string };

beforeAll(async () => {
  const superUser = await createSuperUser();
  hotel = await createHotel(superUser, "Guest Hotel");
  other = await createHotel(superUser, "Guest Hotel Two");
  owner = await hotel.owner();
  const type = await createRoomType(owner, { name: "Double" });
  roomId = (await createRooms(owner, [{ number: "101", roomTypeId: type, pricePaise: 200_000, gstRateBp: 500 }]))[0]!;
  device = await newDevice(owner);
});

const run = <T>(actor: Actor, fn: (db: Parameters<Parameters<typeof withDb>[1]>[0]) => Promise<T>) => withDb({ userId: actor.userId, hotelId: actor.hotel!.id }, fn);
const guest = (name: string, phone = "9000000000") => ({ id: randomUUID(), name, phone, address: "" });
const stay = (guests: BookingData["guests"], checkIn = "2027-03-01", checkOut = "2027-03-03"): BookingData => ({
  id: randomUUID(), status: "booked", guestName: "Main", guestPhone: "1", guestAddress: "", checkIn, checkOut, guests,
  nights: buildNights({ room: { id: roomId, pricePaise: 200_000, gstRateBp: 500, deductions: [] }, settings: { gstRegistered: false, pricesIncludeGst: false }, checkIn, checkOut }),
});
const withoutGuestPermission = (actor: Actor) => ({ ...actor, permissions: new Set([...actor.permissions].filter((p) => p !== "guest.edit")) }) as Actor;

describe("guests of a booking", () => {
  it("a booking can have several guests, one of them the main guest", async () => {
    const [a, b, c] = [guest("Ravi"), guest("Meena"), guest("Child")];
    for (const g of [a, b, c]) await run(owner, (db) => saveGuest(db, owner, g));
    const booking = stay([{ guestId: a.id, main: true }, { guestId: b.id, main: false }, { guestId: c.id, main: false }]);
    await run(owner, (db) => saveBooking(db, owner, booking));
    const [saved] = (await listBookings(owner)).filter((x) => x.id === booking.id);
    expect(saved!.guests).toHaveLength(3);
    expect(saved!.guests![0]).toEqual({ guestId: a.id, main: true });
    expect((await listGuests(owner)).map((g) => g.name)).toEqual(expect.arrayContaining(["Ravi", "Meena", "Child"]));
  });

  it("refuses no main guest, two main guests, and the same guest twice", async () => {
    const a = guest("A");
    const b = guest("B");
    for (const g of [a, b]) await run(owner, (db) => saveGuest(db, owner, g));
    for (const [guests, message] of [
      [[{ guestId: a.id, main: false }], "Choose one main guest"],
      [[{ guestId: a.id, main: true }, { guestId: b.id, main: true }], "Choose one main guest"],
      [[{ guestId: a.id, main: true }, { guestId: a.id, main: false }], "twice"],
    ] as const) {
      await expect(run(owner, (db) => saveBooking(db, owner, stay([...guests], "2027-06-01", "2027-06-02")))).rejects.toThrow(message);
    }
    // The database repeats the rule.
    const booking = stay([{ guestId: a.id, main: true }], "2027-06-05", "2027-06-06");
    await run(owner, (db) => saveBooking(db, owner, booking));
    await expect(
      inHotel(hotel).query("insert into booking_guests (booking_id, guest_id, hotel_id, is_main) values ($1, $2, $3, true)", [booking.id, b.id, hotel.id]),
    ).rejects.toThrow(/booking_guests_one_main/);
  });

  it("changes who is on a booking: add, change the main guest, remove", async () => {
    const [a, b] = [guest("First"), guest("Second")];
    for (const g of [a, b]) await run(owner, (db) => saveGuest(db, owner, g));
    const booking = stay([{ guestId: a.id, main: true }], "2027-07-01", "2027-07-03");
    await run(owner, (db) => saveBooking(db, owner, booking));
    const added = { ...booking, guests: [{ guestId: a.id, main: true }, { guestId: b.id, main: false }] };
    await run(owner, (db) => saveBooking(db, owner, added, booking as never));
    const swapped = { ...added, guests: [{ guestId: a.id, main: false }, { guestId: b.id, main: true }] };
    await run(owner, (db) => saveBooking(db, owner, swapped, added as never));
    expect((await listBookings(owner)).find((x) => x.id === booking.id)!.guests).toEqual([{ guestId: b.id, main: true }, { guestId: a.id, main: false }]);
    const removed = { ...swapped, guests: [{ guestId: b.id, main: true }] };
    await run(owner, (db) => saveBooking(db, owner, removed, swapped as never));
    expect((await listBookings(owner)).find((x) => x.id === booking.id)!.guests).toEqual([{ guestId: b.id, main: true }]);
    // The guest is kept as a record even when taken off.
    expect((await listGuests(owner)).some((g) => g.id === a.id)).toBe(true);
    const audit = await admin.query("select count(*) from audit_log where entity_id = $1 and action = 'booking.update'", [booking.id]);
    expect(Number(audit.rows[0].count)).toBe(3);
  });

  it("needs the guest permission to add, change or take off guests", async () => {
    const clerk = withoutGuestPermission(owner);
    await expect(run(clerk, (db) => saveGuest(db, clerk, guest("Nope")))).rejects.toThrow("permission");
    const a = guest("Kept");
    await run(owner, (db) => saveGuest(db, owner, a));
    await expect(run(clerk, (db) => saveBooking(db, clerk, stay([{ guestId: a.id, main: true }], "2027-08-01", "2027-08-02")))).rejects.toThrow("guest permission");
    // A booking without a guest list still works for someone who may only edit bookings.
    await expect(run(clerk, (db) => saveBooking(db, clerk, stay(undefined, "2027-08-05", "2027-08-06")))).resolves.toBeTruthy();
  });

  it("keeps guests inside the hotel: another hotel cannot see or reuse them", async () => {
    const a = guest("Private Person", "9111111111");
    await run(owner, (db) => saveGuest(db, owner, a));
    const stranger = await other.owner();
    expect((await listGuests(stranger)).map((g) => g.id)).not.toContain(a.id);
    // Using the id of a guest of another hotel finds nothing: that hotel's guests are in its own schema.
    await expect(run(stranger, (db) => saveBooking(db, stranger, { ...stay([{ guestId: a.id, main: true }]), nights: [] } as never))).rejects.toThrow();
    // Each hotel has its own guests, so the same id made in the other hotel is a separate guest there and never touches this one.
    await run(stranger, (db) => saveGuest(db, stranger, { ...guest("Taken"), id: a.id }));
    expect((await inHotel(hotel).query("select name from guests where id = $1", [a.id])).rows[0].name).toBe("Private Person");
    expect((await inHotel(other).query("select name from guests where id = $1", [a.id])).rows[0].name).toBe("Taken");
    expect((await listGuests(owner)).find((g) => g.id === a.id)?.name).toBe("Private Person");
  });

  it("finds a returning guest by name or phone", () => {
    const list = [{ name: "Ravi Kumar", phone: "+91 98765 43210" }, { name: "Meena", phone: "90000 11111" }];
    expect(findGuests(list, "kum")).toHaveLength(1);
    expect(findGuests(list, "98765")).toHaveLength(1);
    expect(findGuests(list, "r")).toHaveLength(0); // too short to be useful
  });
});

describe("guests reaching the server from a device", () => {
  const send = async (table: string, recordId: string, record: Record<string, unknown>, base?: Record<string, unknown>) => {
    const batch: SyncBatch = {
      ...device, hotelId: hotel.id, sentAt: new Date().toISOString(),
      changes: [{ id: randomUUID(), table, recordId, op: "put", record, ...(base ? { base } : {}), deviceTime: new Date().toISOString() }],
    };
    return (await applyChanges(owner, batch)).results[0]!;
  };
  it("adds a guest then a booking that uses it, merges guest edits, and never erases", async () => {
    const g = guest("Offline Guest");
    expect(await send("guests", g.id, g)).toMatchObject({ status: "applied" });
    const booking = stay([{ guestId: g.id, main: true }], "2027-09-01", "2027-09-03");
    expect(await send("bookings", booking.id, booking as never)).toMatchObject({ status: "applied" });
    expect(await send("guests", g.id, { ...g, phone: "222" }, g)).toMatchObject({ status: "applied" });
    expect(await send("guests", g.id, { ...g, address: "MG Road" }, g)).toMatchObject({ status: "applied" }); // different field: combined
    const clash = await send("guests", g.id, { ...g, phone: "333" }, g);
    expect(clash.conflicts).toEqual([{ field: "phone", serverValue: "222", yourValue: "333" }]);
    expect((await listGuests(owner)).find((x) => x.id === g.id)).toMatchObject({ phone: "222", address: "MG Road" });
    const erase = await applyChanges(owner, { ...device, hotelId: hotel.id, sentAt: new Date().toISOString(), changes: [{ id: randomUUID(), table: "guests", recordId: g.id, op: "delete", deviceTime: new Date().toISOString() }] });
    expect(erase.results[0]!.status).toBe("rejected");
  });
});
