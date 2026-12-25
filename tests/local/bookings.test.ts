import { beforeEach, describe, expect, it } from "vitest";
import { LocalDb } from "@/local/db";
import { Store } from "@/local/store";
import { buildNights, freeRooms, type BookingData } from "@/shared/bookings";
import type { Snapshot } from "@/shared/offline";

const NOW = new Date("2027-03-10T06:00:00Z");
let n = 0;
let store: Store;
const snapshot = (): Snapshot => ({
  takenAt: NOW.toISOString(),
  hotel: { id: "h1", name: "Test", timeZone: "Asia/Kolkata" },
  user: { id: "u1", name: "Asha", role: "owner" },
  permissions: ["booking.edit"],
  roomTypes: [], rooms: [], bookings: [], guests: [], payments: [], roomStatus: [], bills: [], creditNotes: [], prices: [], gstBrackets: [], settings: [],
});
const room = { id: "r1", pricePaise: 200_000, deductions: [] };
const stay = (id: string, checkIn: string, checkOut: string): Omit<BookingData, "id"> & { id: string } => ({
  id, status: "booked", guestName: "Ravi", guestPhone: "9", guestAddress: "", checkIn, checkOut,
  nights: buildNights({ room, bracket: { rates: [{ effectiveFrom: "2017-07-01", rateBp: 500 }] }, settings: { gstRegistered: true, pricesIncludeGst: false }, checkIn, checkOut }),
});

beforeEach(async () => {
  store = new Store(new LocalDb(`bookings-${++n}`), () => NOW);
  await store.applySnapshot(snapshot());
});

describe("bookings on the device", () => {
  it("are saved offline, marked not confirmed until the server has them, and still offer only free rooms", async () => {
    const saved = await store.save("bookings", stay("00000000-0000-4000-8000-000000000001", "2027-03-12", "2027-03-14") as never);
    expect(await store.isConfirmed(saved.id)).toBe(false);
    const rooms = [{ id: "r1", hidden: false }, { id: "r2", hidden: false }, { id: "r3", hidden: true }];
    const all = await store.list<never>("bookings");
    expect(freeRooms(rooms, all, "2027-03-13", "2027-03-15").map((r) => r.id)).toEqual(["r2"]);
    expect(freeRooms(rooms, all, "2027-03-14", "2027-03-15").map((r) => r.id)).toEqual(["r1", "r2"]); // checkout day
  });

  it("stay not confirmed while their change is waiting, even after a fresh snapshot", async () => {
    const saved = await store.save("bookings", stay("00000000-0000-4000-8000-000000000002", "2027-03-12", "2027-03-13") as never);
    await store.applySnapshot({ ...snapshot(), bookings: [{ ...saved, updatedAt: NOW.toISOString() }] as never });
    // The change is still waiting: a snapshot does not clear it.
    expect(await store.isConfirmed(saved.id)).toBe(false);
  });
});

import { reshapeNights, searchBookings, singleRoomId } from "@/shared/bookings";

describe("finding and reshaping bookings", () => {
  const a = stay("00000000-0000-4000-8000-00000000000a", "2027-04-01", "2027-04-03");
  const rooms = new Map([["r1", "101"]]);
  it("finds a booking by part of the name, by phone digits, or by room number", () => {
    const list = [{ ...a, guestName: "Ravi Kumar", guestPhone: "+91 98765 43210" }, { ...a, guestName: "Meena", guestPhone: "90000 11111", nights: a.nights.map((x) => ({ ...x, roomId: "r2" })) }];
    expect(searchBookings(list, rooms, "kumar").map((b) => b.guestName)).toEqual(["Ravi Kumar"]);
    expect(searchBookings(list, rooms, "98765 43210")).toHaveLength(1);
    expect(searchBookings(list, rooms, "101").map((b) => b.guestName)).toEqual(["Ravi Kumar"]);
    expect(searchBookings(list, rooms, "10")).toHaveLength(0); // a room number must match whole
    expect(searchBookings(list, rooms, " ")).toHaveLength(2);
  });
  it("keeps the saved price of nights that stay when the dates change", () => {
    const priced = a.nights.map((n) => ({ ...n, pricePaise: 150_000 })); // agreed discount
    const fresh = (dates: string[]) => stay("x", dates[0]!, "2027-04-05").nights.filter((n) => dates.includes(n.date));
    const longer = reshapeNights(priced, "2027-04-01", "2027-04-05", fresh);
    expect(longer.map((n) => [n.date, n.pricePaise])).toEqual([["2027-04-01", 150_000], ["2027-04-02", 150_000], ["2027-04-03", 200_000], ["2027-04-04", 200_000]]);
    expect(reshapeNights(priced, "2027-04-02", "2027-04-03", fresh).map((n) => n.pricePaise)).toEqual([150_000]);
    expect(singleRoomId(longer)).toBe("r1");
    expect(singleRoomId([{ roomId: "r1" }, { roomId: "r2" }])).toBeNull();
  });
});

import { buildCalendar, type RoomBlock } from "@/shared/bookings";

describe("the calendar", () => {
  const rooms = [{ id: "r1" }, { id: "r2" }];
  const mk = (id: string, roomId: string, checkIn: string, checkOut: string, status: BookingData["status"] = "booked", guestName = "Ravi") => ({
    ...stay(id, checkIn, checkOut), status, guestName, nights: stay(id, checkIn, checkOut).nights.map((n) => ({ ...n, roomId })),
  });
  it("spans each booking over its nights, cut at the edges, with free runs between", () => {
    const rows = buildCalendar(rooms, [mk("b1", "r1", "2027-05-02", "2027-05-05"), mk("b2", "r1", "2027-05-05", "2027-05-07", "checked_in", "Meena"), mk("b3", "r1", "2027-04-29", "2027-05-02", "checked_out")], [], "2027-05-01", 7);
    expect(rows[0]!.segments.map((s) => [s.state, s.start, s.length, s.label])).toEqual([
      ["checked_out", 0, 1, "Ravi"], ["booked", 1, 3, "Ravi"], ["checked_in", 4, 2, "Meena"], ["free", 6, 1, "Free"],
    ]);
    // Another room is all free. A guest can arrive on the day another leaves.
    expect(rows[1]!.segments).toEqual([{ state: "free", start: 0, length: 7, bookingId: undefined, label: "Free" }]);
  });
  it("shows checked-out stays, shows repairs, and leaves out cancelled bookings", () => {
    const blocks: RoomBlock[] = [{ roomId: "r2", from: "2027-05-03", to: "2027-05-05", kind: "repair" }];
    const rows = buildCalendar(rooms, [mk("b1", "r1", "2027-05-01", "2027-05-03", "checked_out"), mk("b2", "r1", "2027-05-03", "2027-05-05", "cancelled")], blocks, "2027-05-01", 5);
    expect(rows[0]!.segments.map((s) => s.state)).toEqual(["checked_out", "free"]);
    expect(rows[1]!.segments.map((s) => [s.state, s.length])).toEqual([["free", 2], ["repair", 2], ["free", 1]]);
  });
  it("builds 100 rooms over 30 days with many bookings well inside 2 seconds", () => {
    const many = Array.from({ length: 100 }, (_, i) => ({ id: `r${i}` }));
    const bookings = many.flatMap((r, i) => [0, 1, 2, 3].map((k) => mk(`b${i}-${k}`, r.id, `2027-05-${String(1 + k * 7).padStart(2, "0")}`, `2027-05-${String(4 + k * 7).padStart(2, "0")}`)));
    const started = performance.now();
    const rows = buildCalendar(many, bookings, [], "2027-05-01", 30);
    expect(rows).toHaveLength(100);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

import { extendStay, moveRoom } from "@/shared/bookings";

describe("extending a stay and changing the room", () => {
  const bracket = { rates: [{ effectiveFrom: "2017-07-01", rateBp: 500 }] };
  const settings = { gstRegistered: false, pricesIncludeGst: false };
  const old = { id: "r1", pricePaise: 200_000, deductions: [] };
  const dearer = { id: "r2", pricePaise: 300_000, deductions: [] };
  const booking = () => {
    const b = stay("00000000-0000-4000-8000-0000000000e1", "2027-09-01", "2027-09-03");
    return { ...b, nights: b.nights.map((n) => ({ ...n, pricePaise: 150_000 })) }; // an agreed discount
  };
  it("prices added nights at the room's current price and leaves earlier nights alone", () => {
    const b = booking();
    const longer = extendStay(b, "2027-09-05", { room: old, bracket, settings });
    expect(longer.checkOut).toBe("2027-09-05");
    expect(longer.nights.map((n) => [n.date, n.pricePaise])).toEqual([["2027-09-01", 150_000], ["2027-09-02", 150_000], ["2027-09-03", 200_000], ["2027-09-04", 200_000]]);
    expect(extendStay(b, "2027-09-04", { room: old, bracket, settings, chargedPaise: 100_000 }).nights[2]).toMatchObject({ pricePaise: 100_000, listedPricePaise: 200_000 });
    expect(() => extendStay(b, "2027-09-03", { room: old, bracket, settings })).toThrow();
  });
  it("keeps nights spent in the old room and prices the rest from the new one", () => {
    const start = booking();
    const b = { ...start, ...extendStay(start, "2027-09-05", { room: old, bracket, settings }) };
    const moved = moveRoom(b, "2027-09-03", { room: dearer, bracket, settings });
    expect(moved.nights.map((n) => [n.date, n.roomId, n.pricePaise])).toEqual([["2027-09-01", "r1", 150_000], ["2027-09-02", "r1", 150_000], ["2027-09-03", "r2", 300_000], ["2027-09-04", "r2", 300_000]]);
    expect(() => moveRoom(b, "2027-09-05", { room: dearer, bracket, settings })).toThrow();
  });
});
