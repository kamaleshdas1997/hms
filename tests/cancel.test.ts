import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/auth";
import { createBooking, listBookings, saveBooking } from "@/server/bookings";
import { withDb } from "@/server/db";
import { listBrackets } from "@/server/gst";
import { addPaymentEntry, listPayments } from "@/server/payments";
import { createRoomType, createRooms } from "@/server/rooms";
import { applyChanges } from "@/server/sync";
import { cancelPatch, noShowAllowed, totalsOf, type BookingData } from "@/shared/bookings";
import { balance } from "@/shared/payments";
import { admin, createHotel, createSuperUser, newDevice, type TestHotel } from "./helpers";

let hotel: TestHotel;
let owner: Actor;
let rooms: string[] = [];
let n = 0;
let device: { deviceId: string; deviceSecret: string };

beforeAll(async () => {
  hotel = await createHotel(await createSuperUser(), "Cancel Hotel");
  owner = await hotel.owner();
  const { rule } = await listBrackets(owner);
  const type = await createRoomType(owner, { name: "Double" });
  rooms = await createRooms(owner, Array.from({ length: 8 }, (_, i) => ({ number: String(101 + i), roomTypeId: type, pricePaise: 100_000, gstBracketId: rule.belowBracketId })));
  device = await newDevice(owner);
});
const stay = (checkIn = "2029-03-01", checkOut = "2029-03-03") => createBooking(owner, { id: randomUUID(), roomId: rooms[n++]!, checkIn, checkOut, guestName: "G", guestPhone: "1" });
const save = (actor: Actor, next: BookingData, base: BookingData) => withDb({ userId: actor.userId, hotelId: hotel.id }, (db) => saveBooking(db, actor, next, base as never));
const load = async (id: string) => (await listBookings(owner)).find((b) => b.id === id)!;
const without = (actor: Actor, code: string) => ({ ...actor, permissions: new Set([...actor.permissions].filter((p) => p !== code)) }) as Actor;

describe("cancelling and no-shows", () => {
  it("cancel with a reason, free the room at once, and stay in the records with their status", async () => {
    const b = await stay();
    const roomId = b.nights[0]!.roomId;
    await expect(save(owner, { ...b, ...cancelPatch(b, "cancelled", "  ", 0) }, b)).rejects.toThrow("reason");
    await save(owner, { ...b, ...cancelPatch(b, "cancelled", "Plans changed", 0) }, b);
    expect(await load(b.id)).toMatchObject({ status: "cancelled", cancelReason: "Plans changed" });
    await expect(createBooking(owner, { id: randomUUID(), roomId, checkIn: "2029-03-01", checkOut: "2029-03-03", guestName: "Next", guestPhone: "2" })).resolves.toBeTruthy();
    const audit = await admin.query("select after from audit_log where entity_id = $1 and action = 'booking.update'", [b.id]);
    expect(JSON.stringify(audit.rows[0].after)).toContain("cancelled");
  });

  it("need the cancel permission", async () => {
    const b = await stay("2029-04-01", "2029-04-02");
    await expect(save(without(owner, "booking.cancel"), { ...b, ...cancelPatch(b, "cancelled", "x", 0) }, b)).rejects.toThrow("permission");
  });

  it("mark a no-show only after the check-in date", async () => {
    expect(noShowAllowed("2029-03-01", "2029-03-01")).toBe(false);
    expect(noShowAllowed("2029-03-01", "2029-03-02")).toBe(true);
    const future = await stay("2029-05-01", "2029-05-02");
    await expect(save(owner, { ...future, ...cancelPatch(future, "no_show", "Did not come", 0) }, future)).rejects.toThrow("after the check-in date");
    const past = await stay("2026-01-01", "2026-01-02");
    await save(owner, { ...past, ...cancelPatch(past, "no_show", "Did not come", 0) }, past);
    expect((await load(past.id)).status).toBe("no_show");
  });

  it("can keep part of the money as a charge, and the rest is refunded within what was paid", async () => {
    const b = await stay("2029-06-01", "2029-06-03");
    const pay = (kind: "payment" | "refund", amountPaise: number, reason = "") =>
      withDb({ userId: owner.userId, hotelId: hotel.id }, (db) => addPaymentEntry(db, owner, { id: randomUUID(), bookingId: b.id, kind, amountPaise, method: "upi", paidOn: "2029-05-20", reason }));
    await pay("payment", 200_000);
    await save(owner, { ...b, ...cancelPatch(b, "cancelled", "Plans changed", 50_000) }, b);
    const saved = await load(b.id);
    expect(totalsOf(saved).totalPaise).toBe(50_000); // only the kept charge is owed
    expect(balance(totalsOf(saved).totalPaise, await listPayments(owner, [b.id]))).toMatchObject({ status: "overpaid", advancePaise: 150_000 });
    await pay("refund", 150_000, "Cancelled booking");
    expect(balance(totalsOf(saved).totalPaise, await listPayments(owner, [b.id]))).toMatchObject({ status: "paid", duePaise: 0 });
  });

  it("offline, a cancellation against a check-in on another device goes to Needs attention", async () => {
    const b = await stay("2029-07-01", "2029-07-03");
    const send = async (record: BookingData) =>
      (await applyChanges(owner, {
        ...device, hotelId: hotel.id, sentAt: new Date().toISOString(),
        changes: [{ id: randomUUID(), table: "bookings", recordId: b.id, op: "put", record: record as never, base: b as never, deviceTime: new Date().toISOString() }],
      })).results[0]!;
    expect(await send({ ...b, status: "checked_in", checkedInAt: "2029-07-01T09:00:00.000Z" })).toMatchObject({ status: "applied" });
    const cancel = await send({ ...b, ...cancelPatch(b, "cancelled", "Called to cancel", 0) });
    expect(cancel.status).toBe("applied");
    expect(cancel.conflicts?.map((c) => c.field)).toContain("status"); // the second person is shown both and chooses
    expect((await load(b.id)).status).toBe("checked_in");
    // "Use mine" starts from the server's value and is then refused: the guest is already checked in.
    const mine = await applyChanges(owner, {
      ...device, hotelId: hotel.id, sentAt: new Date().toISOString(),
      changes: [{ id: randomUUID(), table: "bookings", recordId: b.id, op: "put", record: { ...b, ...cancelPatch(b, "cancelled", "Called to cancel", 0) } as never, base: { ...b, status: "checked_in" } as never, deviceTime: new Date().toISOString() }],
    });
    expect(mine.results[0]!.status).toBe("rejected");
    expect(mine.results[0]!.reason).toContain("already checked in");
  });
});
