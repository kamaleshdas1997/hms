import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/auth";
import { createBooking, listBookings, saveBooking } from "@/server/bookings";
import { withDb } from "@/server/db";
import { listBrackets } from "@/server/gst";
import { createRoomType, createRooms } from "@/server/rooms";
import { applyChanges } from "@/server/sync";
import { bookingTotals, canTransition, checkOutPatch, isEarlyCheckout, todayView, type BookingData } from "@/shared/bookings";
import { admin, createHotel, createSuperUser, newDevice, type TestHotel } from "./helpers";

let hotel: TestHotel;
let owner: Actor;
let rooms: string[] = [];
let n = 0;
let device: { deviceId: string; deviceSecret: string };

beforeAll(async () => {
  hotel = await createHotel(await createSuperUser(), "Checkin Hotel");
  owner = await hotel.owner();
  const { rule } = await listBrackets(owner);
  const type = await createRoomType(owner, { name: "Double" });
  rooms = await createRooms(owner, Array.from({ length: 10 }, (_, i) => ({ number: String(101 + i), roomTypeId: type, pricePaise: 100_000, gstBracketId: rule.belowBracketId })));
  device = await newDevice(owner);
});

const stay = (checkIn = "2027-03-01", checkOut = "2027-03-05") =>
  createBooking(owner, { id: randomUUID(), roomId: rooms[n++]!, checkIn, checkOut, guestName: "G", guestPhone: "1" });
const save = (next: BookingData, base: BookingData) => withDb({ userId: owner.userId, hotelId: hotel.id }, (db) => saveBooking(db, owner, next, base as never));
const load = async (id: string) => (await listBookings(owner)).find((b) => b.id === id)!;

describe("status changes", () => {
  it("allows only the valid ones", () => {
    expect(canTransition("booked", "checked_in")).toBe(true);
    expect(canTransition("checked_in", "checked_out")).toBe(true);
    expect(canTransition("booked", "checked_out")).toBe(false);
    expect(canTransition("checked_out", "checked_in")).toBe(false);
    expect(canTransition("checked_in", "cancelled")).toBe(false);
    expect(canTransition("cancelled", "booked")).toBe(true);
  });

  it("are saved with the real times, refused when invalid, and logged", async () => {
    const b = await stay();
    const at = "2027-03-01T08:30:00.000Z";
    await save({ ...b, status: "checked_in", checkedInAt: at }, b);
    expect(await load(b.id)).toMatchObject({ status: "checked_in", checkedInAt: at });
    const now = await load(b.id);
    await expect(save({ ...now, status: "booked" }, now)).rejects.toThrow("already checked in");
    await save({ ...now, status: "checked_out", checkedOutAt: "2027-03-05T07:00:00.000Z" }, now);
    expect(await load(b.id)).toMatchObject({ status: "checked_out", checkedOutAt: "2027-03-05T07:00:00.000Z" });
    const audit = await admin.query("select count(*) from audit_log where entity_id = $1 and action = 'booking.update'", [b.id]);
    expect(Number(audit.rows[0].count)).toBe(2);
  });

  it("applied once when two devices do the same step", async () => {
    const b = await stay("2027-04-01", "2027-04-03");
    const send = async (record: BookingData, base: BookingData) =>
      (await applyChanges(owner, {
        ...device, hotelId: hotel.id, sentAt: new Date().toISOString(),
        changes: [{ id: randomUUID(), table: "bookings", recordId: b.id, op: "put", record: record as never, base: base as never, deviceTime: new Date().toISOString() }],
      })).results[0]!;
    const next = { ...b, status: "checked_in" as const, checkedInAt: "2027-04-01T09:00:00.000Z" };
    expect(await send(next, b)).toMatchObject({ status: "applied" });
    const second = await send({ ...next, checkedInAt: "2027-04-01T09:00:00.000Z" }, b);
    expect(second).toMatchObject({ status: "applied" });
    expect(second.conflicts).toBeUndefined();
    const audit = await admin.query("select count(*) from audit_log where entity_id = $1 and action = 'booking.update'", [b.id]);
    expect(Number(audit.rows[0].count)).toBe(1);
  });
});

describe("early checkout", () => {
  it("frees the unused nights, and the guest pays for the nights stayed or for all of them", async () => {
    for (const [mode, expected] of [["nights-stayed", 200_000], ["all-nights", 400_000]] as const) {
      const b = await stay("2027-05-01", "2027-05-05");
      const checkedIn = { ...b, status: "checked_in" as const, checkedInAt: "2027-05-01T10:00:00.000Z" };
      await save(checkedIn, b);
      const out = { ...checkedIn, ...checkOutPatch(checkedIn, "2027-05-03", "2027-05-03T06:00:00.000Z", mode) };
      expect(isEarlyCheckout(checkedIn, "2027-05-03")).toBe(true);
      await save(out, checkedIn);
      const saved = await load(b.id);
      expect(saved).toMatchObject({ status: "checked_out", checkOut: "2027-05-03" });
      expect(saved.nights.map((x) => x.date)).toEqual(["2027-05-01", "2027-05-02"]);
      expect(bookingTotals(saved.nights, saved.charges).totalPaise).toBe(expected);
      // The room is free again from the day the guest left.
      await expect(createBooking(owner, { id: randomUUID(), roomId: saved.nights[0]!.roomId, checkIn: "2027-05-03", checkOut: "2027-05-05", guestName: "Next", guestPhone: "2" })).resolves.toBeTruthy();
    }
  });

  it("a checkout on the day or later keeps all the nights", () => {
    const b = { checkIn: "2027-06-01", checkOut: "2027-06-03", nights: [{ date: "2027-06-01" }, { date: "2027-06-02" }] as never, charges: [] };
    expect(checkOutPatch(b, "2027-06-03", "x").nights).toHaveLength(2);
    expect(checkOutPatch(b, "2027-06-05", "x").checkOut).toBe("2027-06-03");
    expect(isEarlyCheckout(b, "2027-06-03")).toBe(false);
    // Leaving on the arrival day still keeps one night.
    expect(checkOutPatch(b, "2027-06-01", "x")).toMatchObject({ checkOut: "2027-06-02" });
  });

  it("a late checkout can add a charge that is kept with the booking", async () => {
    const b = await stay("2027-07-01", "2027-07-02");
    const charge = { id: randomUUID(), name: "Late checkout", pricePaise: 50_000, pricesIncludeGst: false, gstRegistered: false, gstRateBp: 0 };
    await save({ ...b, status: "checked_in", checkedInAt: "2027-07-01T09:00:00.000Z" }, b);
    const now = await load(b.id);
    await save({ ...now, status: "checked_out", checkedOutAt: "2027-07-02T15:00:00.000Z", charges: [charge] }, now);
    const saved = await load(b.id);
    expect(saved.charges).toEqual([charge]);
    expect(bookingTotals(saved.nights, saved.charges).totalPaise).toBe(150_000);
  });
});

describe("the today view", () => {
  const mk = (status: BookingData["status"], checkIn: string, checkOut: string) => ({ status, checkIn, checkOut });
  it("lists arrivals, departures and guests staying", () => {
    const list = [mk("booked", "2027-08-10", "2027-08-12"), mk("booked", "2027-08-11", "2027-08-12"), mk("checked_in", "2027-08-08", "2027-08-10"), mk("checked_in", "2027-08-09", "2027-08-12"), mk("cancelled", "2027-08-10", "2027-08-11")];
    const view = todayView(list, "2027-08-10");
    expect(view.arrivals).toEqual([list[0]]);
    expect(view.departures).toEqual([list[2]]);
    expect(view.staying).toEqual([list[3]]);
  });
});
