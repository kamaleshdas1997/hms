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
  roomTypes: [], rooms: [], bookings: [], prices: [], gstBrackets: [], settings: [],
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
