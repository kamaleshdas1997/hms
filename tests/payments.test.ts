import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/auth";
import { createBooking } from "@/server/bookings";
import { withDb } from "@/server/db";
import { listBrackets } from "@/server/gst";
import { addPaymentEntry, listPayments } from "@/server/payments";
import { createRoomType, createRooms } from "@/server/rooms";
import { applyChanges } from "@/server/sync";
import { balance, canReverse, type PaymentData } from "@/shared/payments";
import { admin, createHotel, createSuperUser, newDevice, type TestHotel } from "./helpers";

let hotel: TestHotel;
let other: TestHotel;
let owner: Actor;
let roomIds: string[] = [];
let n = 0;

beforeAll(async () => {
  const superUser = await createSuperUser();
  hotel = await createHotel(superUser, "Pay Hotel");
  other = await createHotel(superUser, "Pay Hotel Two");
  owner = await hotel.owner();
  const { rule } = await listBrackets(owner);
  const type = await createRoomType(owner, { name: "Double" });
  roomIds = await createRooms(owner, Array.from({ length: 12 }, (_, i) => ({ number: String(101 + i), roomTypeId: type, pricePaise: 100_000, gstBracketId: rule.belowBracketId })));
});

// Each test books its own room: a stay of 2 nights is ₹2,000 (hotel not registered for GST).
const stay = async () => (await createBooking(owner, { id: randomUUID(), roomId: roomIds[n++]!, checkIn: "2027-03-01", checkOut: "2027-03-03", guestName: "G", guestPhone: "1" })).id;
const entry = (bookingId: string, over: Partial<PaymentData> = {}): PaymentData => ({
  id: randomUUID(), bookingId, kind: "payment", amountPaise: 50_000, method: "cash", paidOn: "2027-03-01", note: "", reason: "", recordedByName: "", ...over,
});
const run = <T>(actor: Actor, fn: (db: Parameters<Parameters<typeof withDb>[1]>[0]) => Promise<T>) => withDb({ userId: actor.userId, hotelId: actor.hotel!.id }, fn);
const add = (e: PaymentData, actor = owner) => run(actor, (db) => addPaymentEntry(db, actor, e));
const without = (actor: Actor, code: string) => ({ ...actor, permissions: new Set([...actor.permissions].filter((p) => p !== code)) }) as Actor;

describe("the balance", () => {
  const e = (id: string, kind: PaymentData["kind"], amountPaise: number, reversesId: string | null = null) => ({ id, kind, amountPaise, reversesId });
  it("is worked out from the entries: unpaid, partly paid, paid, and paid in advance", () => {
    expect(balance(200_000, [])).toMatchObject({ status: "unpaid", duePaise: 200_000, netPaidPaise: 0 });
    expect(balance(200_000, [e("a", "payment", 50_000)])).toMatchObject({ status: "partly_paid", duePaise: 150_000 });
    expect(balance(200_000, [e("a", "payment", 200_000)])).toMatchObject({ status: "paid", duePaise: 0 });
    expect(balance(200_000, [e("a", "payment", 250_000)])).toMatchObject({ status: "overpaid", advancePaise: 50_000 });
  });
  it("takes refunds off, and a reversal undoes its entry whatever it was", () => {
    const entries = [e("a", "payment", 200_000), e("r", "refund", 50_000), e("x", "reversal", 50_000, "r")];
    expect(balance(200_000, entries)).toMatchObject({ netPaidPaise: 200_000, status: "paid" });
    expect(balance(200_000, [e("a", "payment", 200_000), e("x", "reversal", 200_000, "a")])).toMatchObject({ netPaidPaise: 0, status: "unpaid" });
    expect(canReverse({ id: "a", kind: "payment" }, [{ reversesId: "a" }])).toBe(false);
    expect(canReverse({ id: "x", kind: "reversal" }, [])).toBe(false);
  });
});

describe("the ledger", () => {
  it("records who, when, how much and how, and can be read back", async () => {
    const b = await stay();
    const p = entry(b, { amountPaise: 75_000, method: "upi", note: "advance" });
    await add(p);
    const [saved] = (await listPayments(owner, [b]));
    expect(saved).toMatchObject({ id: p.id, amountPaise: 75_000, method: "upi", paidOn: "2027-03-01", kind: "payment", recordedBy: owner.userId, recordedByName: owner.name });
    expect((await admin.query("select action from audit_log where entity_id = $1", [b])).rows.map((r) => r.action)).toContain("payment.payment");
  });

  it("cannot be edited or deleted, by the app or by a repeat, and a mistake is reversed once", async () => {
    const b = await stay();
    const p = entry(b);
    await add(p);
    const db = (sql: string) => run(owner, (tx) => tx.$executeRawUnsafe(sql));
    await expect(db("update hms.payments set amount_paise = 1")).rejects.toThrow(/permission denied/);
    await expect(db("delete from hms.payments")).rejects.toThrow(/permission denied/);
    await expect(add({ ...p, amountPaise: 1 })).rejects.toThrow("already recorded");
    const undo = entry(b, { kind: "reversal", reversesId: p.id });
    await add(undo);
    await expect(add(entry(b, { kind: "reversal", reversesId: p.id }))).rejects.toThrow("already reversed");
    await expect(add(entry(b, { kind: "reversal", reversesId: undo.id }))).rejects.toThrow("cannot be reversed");
    await expect(add(entry(b, { kind: "reversal", reversesId: p.id, amountPaise: 1 }))).rejects.toThrow();
    expect(balance(200_000, await listPayments(owner, [b]))).toMatchObject({ status: "unpaid" });
  });

  it("allows full, partial or no payment, and flags a payment above the total as an advance", async () => {
    const b = await stay();
    expect(balance(200_000, await listPayments(owner, [b])).status).toBe("unpaid");
    await add(entry(b, { amountPaise: 200_000 }));
    await add(entry(b, { amountPaise: 30_000, method: "card" }));
    expect(balance(200_000, await listPayments(owner, [b]))).toMatchObject({ status: "overpaid", advancePaise: 30_000 });
    expect((await admin.query("select count(*) from audit_log where action = 'payment.overpaid' and entity_id = $1", [b])).rows[0].count).toBe("1");
  });

  it("needs the payment permission, refunds need the refund permission, and other hotels are refused", async () => {
    const b = await stay();
    await expect(add(entry(b), without(owner, "payment.record"))).rejects.toThrow("permission");
    await expect(add(entry(b, { kind: "refund", reason: "x" }), without(owner, "payment.refund"))).rejects.toThrow("permission");
    await expect(add(entry(b), await other.owner())).rejects.toThrow("does not exist");
    expect(await listPayments(await other.owner(), [b])).toEqual([]);
  });

  it("refunds need a reason and cannot total more than was paid, and reversing a refund restores the amount", async () => {
    const b = await stay();
    await add(entry(b, { amountPaise: 100_000 }));
    await expect(add(entry(b, { kind: "refund", amountPaise: 10_000 }))).rejects.toThrow("reason");
    await expect(add(entry(b, { kind: "refund", amountPaise: 100_001, reason: "Left early" }))).rejects.toThrow("more than the money paid");
    const r = entry(b, { kind: "refund", amountPaise: 60_000, reason: "Left early" });
    await add(r);
    await expect(add(entry(b, { kind: "refund", amountPaise: 60_000, reason: "Again" }))).rejects.toThrow("more than the money paid");
    expect(balance(200_000, await listPayments(owner, [b])).netPaidPaise).toBe(40_000);
    await add(entry(b, { kind: "reversal", reversesId: r.id, amountPaise: 60_000 }));
    expect(balance(200_000, await listPayments(owner, [b])).netPaidPaise).toBe(100_000);
  });
});

describe("payments from two devices", () => {
  it("keeps both, and the overpayment shows as an advance", async () => {
    const b = await stay();
    const devices = [await newDevice(owner), await newDevice(owner)];
    for (const [i, device] of devices.entries()) {
      const id = randomUUID();
      const result = await applyChanges(owner, {
        ...device, hotelId: hotel.id, sentAt: new Date().toISOString(),
        changes: [{ id: randomUUID(), table: "payments", recordId: id, op: "put", record: { ...entry(b, { amountPaise: 150_000, method: i ? "upi" : "cash" }), id }, deviceTime: new Date().toISOString() }],
      });
      expect(result.results[0]).toMatchObject({ status: "applied" });
    }
    const all = await listPayments(owner, [b]);
    expect(all).toHaveLength(2);
    expect(balance(200_000, all)).toMatchObject({ status: "overpaid", advancePaise: 100_000 });
    // Sending the same entry again under a new change id is told it was already recorded.
    const again = await applyChanges(owner, {
      ...devices[0]!, hotelId: hotel.id, sentAt: new Date().toISOString(),
      changes: [{ id: randomUUID(), table: "payments", recordId: all[0]!.id, op: "put", record: entry(b), deviceTime: new Date().toISOString() }],
    });
    expect(again.results[0]!.status).toBe("rejected");
  });
});

describe("refunds from two devices", () => {
  it("are held for the owner when together they are more than was paid", async () => {
    const b = await stay();
    await add(entry(b, { amountPaise: 100_000 }));
    const devices = [await newDevice(owner), await newDevice(owner)];
    const results = [];
    for (const device of devices) {
      const id = randomUUID();
      results.push((await applyChanges(owner, {
        ...device, hotelId: hotel.id, sentAt: new Date().toISOString(),
        changes: [{ id: randomUUID(), table: "payments", recordId: id, op: "put", record: { ...entry(b, { kind: "refund", amountPaise: 70_000, reason: "Left" }), id }, deviceTime: new Date().toISOString() }],
      })).results[0]!);
    }
    expect(results.map((r) => r.status)).toEqual(["applied", "held"]);
    expect(results[1]!.reason).toContain("owner will review");
    expect(balance(200_000, await listPayments(owner, [b])).netPaidPaise).toBe(30_000);
  });
});
