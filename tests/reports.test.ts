import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/auth";
import { createBooking } from "@/server/bookings";
import { withDb } from "@/server/db";
import { listBrackets } from "@/server/gst";
import { addPaymentEntry } from "@/server/payments";
import { getReport } from "@/server/reports";
import { createRoomType, createRooms } from "@/server/rooms";
import { buildNights } from "@/shared/bookings";
import { buildReport, daysIn, rangeFor, rangeProblem } from "@/shared/reports";
import { admin, createHotel, createSuperUser, type TestHotel } from "./helpers";

describe("periods", () => {
  it("are worked out in whole days: week Monday to Sunday, month, and the financial year", () => {
    expect(rangeFor("day", "2027-03-10")).toEqual({ from: "2027-03-10", to: "2027-03-10" });
    expect(rangeFor("week", "2027-03-10")).toEqual({ from: "2027-03-08", to: "2027-03-14" }); // a Wednesday
    expect(rangeFor("week", "2027-03-14")).toEqual({ from: "2027-03-08", to: "2027-03-14" }); // the Sunday
    expect(rangeFor("week", "2027-03-01")).toEqual({ from: "2027-03-01", to: "2027-03-07" });
    expect(rangeFor("month", "2028-02-10")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(rangeFor("year", "2027-03-31")).toEqual({ from: "2026-04-01", to: "2027-03-31" });
    expect(rangeFor("year", "2027-04-01")).toEqual({ from: "2027-04-01", to: "2028-03-31" });
    expect(daysIn(rangeFor("year", "2027-04-01"))).toBe(366); // 2028 is a leap year
  });
  it("are checked", () => {
    expect(rangeProblem({ from: "2027-03-10", to: "2027-03-09" })).toContain("cannot be before");
    expect(rangeProblem({ from: "2027-02-30", to: "2027-03-09" })).toContain("Choose");
    expect(rangeProblem({ from: "2020-01-01", to: "2027-01-01" })).toContain("3 years");
    expect(rangeProblem({ from: "2027-03-10", to: "2027-03-10" })).toBeNull();
  });
});

// A small hotel worked out by hand. Prices are before GST.
const R1 = "11111111-1111-4111-8111-111111111111"; // 101, ₹2,000 at 5%, a 10% deduction
const R2 = "22222222-2222-4222-8222-222222222222"; // 102, ₹3,000 at 12%
const nights = (room: string, price: number, rateBp: number, checkIn: string, checkOut: string, deduction = false) =>
  buildNights({
    room: { id: room, pricePaise: price, deductions: deduction ? [{ id: "d", name: "Site", kind: "percent" as const, value: 1000 }] : [] } as never,
    bracket: { rates: [{ effectiveFrom: "2017-07-01", rateBp }] }, settings: { gstRegistered: true, pricesIncludeGst: false }, checkIn, checkOut,
  });
const charge = (name: string, pricePaise: number) => ({ id: randomUUID(), name, pricePaise, pricesIncludeGst: false, gstRegistered: true, gstRateBp: 1200 });
const A = { id: "a", guestName: "Asha", status: "checked_out", checkIn: "2027-03-30", checkOut: "2027-04-02", nights: nights(R1, 200_000, 500, "2027-03-30", "2027-04-02", true), charges: [charge("Late checkout", 50_000)] };
const B = { id: "b", guestName: "Bala", status: "checked_in", checkIn: "2027-03-31", checkOut: "2027-04-02", nights: nights(R2, 300_000, 1200, "2027-03-31", "2027-04-02"), charges: [] };
const C = { id: "c", guestName: "Chitra", status: "cancelled", checkIn: "2027-04-10", checkOut: "2027-04-12", nights: nights(R1, 200_000, 500, "2027-04-10", "2027-04-12"), charges: [charge("Cancellation fee", 50_000)] };
const D = { id: "d", guestName: "Dev", status: "booked", checkIn: "2027-04-05", checkOut: "2027-04-07", nights: nights(R2, 300_000, 1200, "2027-04-05", "2027-04-07"), charges: [] };
const pay = (id: string, bookingId: string, kind: "payment" | "refund" | "reversal", amountPaise: number, method: "cash" | "upi" | "card", paidOn: string, reversesId: string | null = null) =>
  ({ id, bookingId, kind, amountPaise, method, paidOn, reversesId });
const payments = [
  pay("p1", "a", "payment", 300_000, "cash", "2027-03-30"),
  pay("p2", "a", "payment", 200_000, "upi", "2027-04-02"),
  pay("p3", "a", "refund", 50_000, "cash", "2027-04-03"),
  pay("p4", "b", "payment", 200_000, "card", "2027-03-31"),
  pay("p5", "b", "reversal", 200_000, "card", "2027-04-05", "p4"),
];
const base = {
  bookings: [A, B, C, D], payments,
  rooms: [{ id: R1, number: "101", roomTypeId: "t1", hidden: false }, { id: R2, number: "102", roomTypeId: "t2", hidden: false }, { id: "hidden", number: "999", roomTypeId: "t1", hidden: true }],
  roomTypes: [{ id: "t1", name: "Standard" }, { id: "t2", name: "Deluxe" }],
  blocks: [{ roomId: R2, from: "2027-04-20", to: "2027-04-22", kind: "repair" as const }],
} as never as Parameters<typeof buildReport>[0];

describe("the report, against a sample worked out by hand", () => {
  it("April: revenue by the night stayed and by the day of each extra charge, deductions, net, and GST kept apart", () => {
    const r = buildReport({ ...base, range: { from: "2027-04-01", to: "2027-04-30" } });
    // A's night of 1 April ₹2,000 (₹200 deducted, ₹100 GST) + A's late checkout ₹500 (₹60 GST) + B's night of 1 April ₹3,000 (₹360 GST)
    // + C's cancellation fee ₹500 (₹60 GST). D is only booked, so it is not revenue.
    expect(r.revenuePaise).toBe(600_000);
    expect(r.deductionsPaise).toBe(20_000);
    expect(r.netIncomePaise).toBe(580_000);
    expect(r.gstPaise).toBe(58_000);
    expect(r.revenuePaise - r.deductionsPaise).toBe(r.netIncomePaise); // GST is not in it
    expect(r.bookedNotStayedPaise).toBe(600_000);
    expect(r.nightsStayed).toBe(2);
    // 2 rooms × 30 days, less 2 nights of repair; the hidden room is not counted.
    expect(r.nightsAvailable).toBe(58);
    expect(r.occupancyBp).toBe(345);
  });

  it("March: nights belong to their own dates, and the late checkout falls in April", () => {
    const r = buildReport({ ...base, range: { from: "2027-03-01", to: "2027-03-31" } });
    expect(r).toMatchObject({ revenuePaise: 700_000, deductionsPaise: 40_000, netIncomePaise: 660_000, gstPaise: 56_000, nightsStayed: 3, nightsAvailable: 62, occupancyBp: 484 });
  });

  it("a period that holds both months has both", () => {
    const r = buildReport({ ...base, range: { from: "2027-03-01", to: "2027-04-30" } });
    expect(r.revenuePaise).toBe(1_300_000);
    expect(r.netIncomePaise).toBe(1_240_000);
    expect(r.nightsStayed).toBe(5);
  });

  it("shows money by the day it was paid, net of refunds and reversals, by method", () => {
    const april = buildReport({ ...base, range: { from: "2027-04-01", to: "2027-04-30" } }).received;
    expect(april).toMatchObject({ totalPaise: -50_000, byMethod: { cash: -50_000, upi: 200_000, card: -200_000 }, entries: 3 });
    expect(april.lines.map((l) => [l.id, l.effectPaise])).toEqual([["p2", 200_000], ["p3", -50_000], ["p5", -200_000]]);
    const march = buildReport({ ...base, range: { from: "2027-03-01", to: "2027-03-31" } }).received;
    expect(march).toMatchObject({ totalPaise: 500_000, byMethod: { cash: 300_000, upi: 0, card: 200_000 }, entries: 2 });
  });

  it("totals what guests still owe on the whole booking", () => {
    const r = buildReport({ ...base, range: { from: "2027-04-01", to: "2027-04-30" } });
    // A: 3 nights ₹6,300 + late checkout ₹560 = ₹6,860, paid ₹4,500 → ₹2,360. B: ₹6,720, paid nothing after the reversal. C: ₹560 fee.
    expect(r.dues.bookings.map((d) => [d.bookingId, d.duePaise])).toEqual([["a", 236_000], ["b", 672_000], ["c", 56_000]]);
    expect(r.dues.totalPaise).toBe(964_000);
  });

  it("breaks revenue down by room and by room type, and lists the bookings behind it", () => {
    const r = buildReport({ ...base, range: { from: "2027-04-01", to: "2027-04-30" } });
    expect(r.byRoom.map((x) => [x.number, x.nights, x.revenuePaise, x.netIncomePaise])).toEqual([["101", 1, 200_000, 180_000], ["102", 1, 300_000, 300_000]]);
    expect(r.byType.map((x) => [x.typeName, x.revenuePaise])).toEqual([["Deluxe", 300_000], ["Standard", 200_000]]);
    expect(r.bookings.map((b) => [b.id, b.revenuePaise])).toEqual([["a", 250_000], ["b", 300_000], ["c", 50_000]]);
    // Rooms add up to the nights; the rest of the revenue is extra charges, which belong to no room.
    expect(r.byRoom.reduce((s, x) => s + x.revenuePaise, 0) + 100_000).toBe(r.revenuePaise);
  });

  it("is empty, without errors, for a period with nothing in it, and has no occupancy without rooms", () => {
    const r = buildReport({ ...base, range: { from: "2030-01-01", to: "2030-01-31" } });
    expect(r).toMatchObject({ revenuePaise: 0, netIncomePaise: 0, nightsStayed: 0, bookings: [], byRoom: [], occupancyBp: 0 });
    expect(buildReport({ ...base, rooms: [], range: { from: "2027-04-01", to: "2027-04-30" } }).occupancyBp).toBeNull();
  });

  it("uses the price saved on the booking and takes GST out of a price that includes it", () => {
    const incl = { ...A, id: "i", status: "checked_in", charges: [], nights: buildNights({ room: { id: R1, pricePaise: 210_000, deductions: [] } as never, bracket: { rates: [{ effectiveFrom: "2017-07-01", rateBp: 500 }] }, settings: { gstRegistered: true, pricesIncludeGst: true }, checkIn: "2027-04-01", checkOut: "2027-04-02" }) };
    const r = buildReport({ ...base, bookings: [incl] as never, payments: [], range: { from: "2027-04-01", to: "2027-04-01" } });
    expect(r).toMatchObject({ revenuePaise: 200_000, gstPaise: 10_000 }); // ₹2,100 including GST is ₹2,000 and ₹100
  });
});

let hotel: TestHotel;
let other: TestHotel;
let owner: Actor;
let manager: Actor;
let otherOwner: Actor;

beforeAll(async () => {
  const superUser = await createSuperUser();
  hotel = await createHotel(superUser, "Report Hotel");
  other = await createHotel(superUser, "Report Hotel Two");
  await admin.query("update hms.hotels set gst_registered = true, gstin = '29ABCDE1234F1Z5', state = 'Karnataka' where id = $1", [hotel.id]);
  owner = await hotel.owner();
  manager = await hotel.manager();
  otherOwner = await other.owner();
  const { rule } = await listBrackets(owner);
  for (const who of [owner, otherOwner]) {
    const type = await createRoomType(who, { name: "Double" });
    await createRooms(who, [{ number: "101", roomTypeId: type, pricePaise: 200_000, gstBracketId: rule.belowBracketId }]);
  }
});

describe("the report on the server", () => {
  const run = <T>(actor: Actor, fn: (db: Parameters<Parameters<typeof withDb>[1]>[0]) => Promise<T>) => withDb({ userId: actor.userId, hotelId: actor.hotel!.id }, fn);

  it("is for the owner alone: managers are refused, whatever they ask", async () => {
    expect(owner.permissions.has("report.view")).toBe(true);
    expect(manager.permissions.has("report.view")).toBe(false);
    await expect(getReport(manager, { from: "2027-04-01", to: "2027-04-30" })).rejects.toThrow();
    await expect(getReport({ ...owner, permissions: new Set<string>() } as unknown as Actor, { from: "2027-04-01", to: "2027-04-30" })).rejects.toThrow();
    await expect(getReport(owner, { from: "2027-04-30", to: "2027-04-01" })).rejects.toThrow("cannot be before");
  });

  it("works from the server's own saved bookings and payments, of this hotel only", async () => {
    const rooms = await (await import("@/server/rooms")).listRooms(owner);
    const made = await createBooking(owner, { id: randomUUID(), roomId: rooms[0]!.id, checkIn: "2027-06-01", checkOut: "2027-06-03", guestName: "Server Guest", guestPhone: "1" });
    // Booked, not yet stayed: no revenue yet.
    let r = await getReport(owner, { from: "2027-06-01", to: "2027-06-30" });
    expect(r).toMatchObject({ revenuePaise: 0, bookedNotStayedPaise: 400_000 });
    await admin.query("update hms.bookings set status = 'checked_in' where id = $1", [made.id]);
    await run(owner, (db) => addPaymentEntry(db, owner, { id: randomUUID(), bookingId: made.id, kind: "payment", amountPaise: 150_000, method: "upi", paidOn: "2027-06-01" }));
    r = await getReport(owner, { from: "2027-06-01", to: "2027-06-30" });
    // ₹4,000 for 2 nights before GST.
    expect(r).toMatchObject({ revenuePaise: 400_000, nightsStayed: 2, received: { totalPaise: 150_000, byMethod: { upi: 150_000 } } });
    expect(r.dues.totalPaise).toBe(r.bookings[0]!.duePaise);
    expect(r.madeAt).toMatch(/^\d{4}-/);
    // The other hotel sees none of it.
    const theirs = await getReport(otherOwner, { from: "2027-06-01", to: "2027-06-30" });
    expect(theirs).toMatchObject({ revenuePaise: 0, nightsStayed: 0, bookings: [] });
    // Looking at a report is in the audit log.
    expect((await admin.query("select 1 from audit_log where hotel_id = $1 and action = 'report.view'", [hotel.id])).rows.length).toBeGreaterThan(0);
  });
});
