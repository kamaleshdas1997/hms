import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/auth";
import { listBills, saveBill } from "@/server/bills";
import { createBooking, listBookings } from "@/server/bookings";
import { issueCreditNote, listCreditNotes } from "@/server/credit-notes";
import { withDb } from "@/server/db";
import { listBrackets } from "@/server/gst";
import { createRoomType, createRooms } from "@/server/rooms";
import { applyChanges } from "@/server/sync";
import { formatBillNumber, financialYear } from "@/shared/bill-number";
import { buildBillSnapshot } from "@/shared/bills";
import { creditLeft, splitCredit } from "@/shared/credit-notes";
import { dayOf } from "@/shared/offline";
import { admin, createHotel, createSuperUser, newDevice, type TestHotel } from "./helpers";

describe("splitting a credit note", () => {
  const bill = { totalPaise: 420_000, gstPaise: 20_000 }; // ₹4,000 plus 5% GST
  it("covers the whole bill, with all its GST", () => {
    expect(splitCredit(bill, [])).toEqual({ basePaise: 400_000, cgstPaise: 10_000, sgstPaise: 10_000, totalPaise: 420_000, coversAll: true });
  });
  it("keeps the bill's proportion of GST for a part, and all the notes together add up to the bill to the paisa", () => {
    const first = splitCredit(bill, [], 105_001);
    expect(first.coversAll).toBe(false);
    expect(first.totalPaise).toBe(105_001);
    expect(first.cgstPaise + first.sgstPaise).toBe(5_000); // 20,000 × 105,001 / 420,000, rounded
    const second = splitCredit(bill, [first], 100_003);
    const rest = splitCredit(bill, [first, second]);
    const all = [first, second, rest];
    expect(rest.coversAll).toBe(true);
    expect(all.reduce((s, n) => s + n.totalPaise, 0)).toBe(420_000);
    expect(all.reduce((s, n) => s + n.cgstPaise + n.sgstPaise, 0)).toBe(20_000);
    expect(all.reduce((s, n) => s + n.basePaise, 0)).toBe(400_000);
    expect(creditLeft(420_000, all)).toBe(0);
  });
  it("is never more than is left, and a bill without GST has no GST in its notes", () => {
    expect(() => splitCredit(bill, [], 420_001)).toThrow("more than what is left");
    expect(() => splitCredit(bill, [splitCredit(bill, [])])).toThrow("already been credited in full");
    expect(() => splitCredit(bill, [], 0)).toThrow();
    expect(splitCredit({ totalPaise: 100_000, gstPaise: 0 }, [], 30_000)).toMatchObject({ basePaise: 30_000, cgstPaise: 0, sgstPaise: 0 });
  });
});

let hotel: TestHotel;
let other: TestHotel;
let owner: Actor;
let manager: Actor;
let otherOwner: Actor;
let rooms: string[] = [];
let otherRooms: string[] = [];
let n = 0;
let device: { deviceId: string; deviceSecret: string };
let series: string;

beforeAll(async () => {
  const superUser = await createSuperUser();
  hotel = await createHotel(superUser, "Credit Hotel");
  other = await createHotel(superUser, "Credit Hotel Two");
  await admin.query("update hms.hotels set gst_registered = true, gstin = '29ABCDE1234F1Z5', state = 'Karnataka' where id = any($1)", [[hotel.id, other.id]]);
  owner = await hotel.owner();
  manager = await hotel.manager();
  otherOwner = await other.owner();
  const { rule } = await listBrackets(owner);
  for (const who of [owner, otherOwner]) {
    const type = await createRoomType(who, { name: "Double" });
    const made = await createRooms(who, Array.from({ length: 14 }, (_, i) => ({ number: String(101 + i), roomTypeId: type, pricePaise: 200_000, gstBracketId: rule.belowBracketId })));
    if (who === owner) rooms = made;
    else otherRooms = made;
  }
  device = await newDevice(owner);
  series = (await admin.query("select bill_series from hms.devices where id = $1", [device.deviceId])).rows[0].bill_series;
});

const run = <T>(actor: Actor, fn: (db: Parameters<Parameters<typeof withDb>[1]>[0]) => Promise<T>) => withDb({ userId: actor.userId, hotelId: actor.hotel!.id }, fn);
const credit = (input: Record<string, unknown>, actor = owner, now?: Date) => run(actor, (db) => issueCreditNote(db, actor, { id: randomUUID(), reason: "Guest left early", ...input }, now));
let serial = 0;

/** A stay of 2 nights (₹4,000 + 5% GST = ₹4,200) with an issued bill. */
async function issuedBill(who: Actor = owner, list: string[] = rooms, dev = device, ser = series) {
  const booking = (await createBooking(who, { id: randomUUID(), roomId: list[n++]!, checkIn: "2027-05-01", checkOut: "2027-05-03", guestName: "Guest", guestPhone: "1" })).id;
  const id = randomUUID();
  await run(who, (db) => saveBill(db, who, { id, bookingId: booking, gstApplied: true }));
  const issuedAt = new Date().toISOString();
  const number = formatBillNumber(ser, financialYear(dayOf(new Date(issuedAt), "Asia/Kolkata")), ++serial);
  const stay = (await listBookings(who)).find((b) => b.id === booking)!;
  const snapshot = buildBillSnapshot({
    number, issuedAt, hotel: { name: "Credit Hotel", gstin: "29ABCDE1234F1Z5", state: "Karnataka", gstRegistered: true }, booking: stay,
    bill: { gstApplied: true, gstRemovedReason: "", gstRemovedByName: "", gstRemovedAt: null }, roomNumber: () => "101",
  });
  const result = await applyChanges(who, {
    ...dev, hotelId: who.hotel!.id, sentAt: issuedAt,
    changes: [{ id: randomUUID(), table: "bills", recordId: id, op: "put", deviceTime: issuedAt, record: { id, bookingId: booking, gstApplied: true, issue: { number, series: ser, fy: financialYear(dayOf(new Date(issuedAt), "Asia/Kolkata")), seq: serial, issuedAt, snapshot } } }],
  });
  expect(result.results[0]).toMatchObject({ status: "applied" });
  return { id, booking, number };
}

describe("a credit note", () => {
  it("points to the original bill, has its own number and a reason, and cancels the whole bill", async () => {
    const b = await issuedBill();
    const note = await credit({ billId: b.id, reason: "Booking was entered twice" });
    expect(note).toMatchObject({ billId: b.id, reason: "Booking was entered twice", totalPaise: 420_000, basePaise: 400_000, cgstPaise: 10_000, sgstPaise: 10_000, coversAll: true, issuedByName: owner.name });
    expect(note.number).toMatch(/^CN-\d{4}-\d{6}$/);
    expect(note.number.length).toBeLessThanOrEqual(16);
    expect(note.snapshot).toMatchObject({ number: note.number, bill: { number: b.number, totalPaise: 420_000 }, reason: "Booking was entered twice", sac: "996311", gstCharged: true });
    const [bill] = await listBills(owner, [b.booking]);
    expect(bill).toMatchObject({ status: "cancelled", number: b.number });
    expect(bill!.snapshot!.totals.totalPaise).toBe(420_000); // the bill itself is as it was issued
    expect((await listCreditNotes(owner)).map((x) => x.id)).toContain(note.id);
    const log = (await admin.query("select action, after from audit_log where entity_id = $1 and action in ('bill.credit_note', 'bill.cancelled') order by action", [b.booking])).rows;
    expect(log.map((r) => r.action)).toEqual(["bill.cancelled", "bill.credit_note"]);
    expect(log[1].after).toMatchObject({ number: note.number, billNumber: b.number, totalPaise: 420_000, reason: "Booking was entered twice" });
  });

  it("allows a corrected bill after a full credit note, and not before", async () => {
    const b = await issuedBill();
    await expect(run(owner, (db) => saveBill(db, owner, { id: randomUUID(), bookingId: b.booking, gstApplied: true }))).rejects.toThrow("already has a bill");
    await credit({ billId: b.id });
    await run(owner, (db) => saveBill(db, owner, { id: randomUUID(), bookingId: b.booking, gstApplied: true }));
    expect((await listBills(owner, [b.booking])).map((x) => x.status).sort()).toEqual(["cancelled", "draft"]);
  });

  it("can be for part of the bill, with the GST in proportion, and never more than the bill in all", async () => {
    const b = await issuedBill();
    const part = await credit({ billId: b.id, amountPaise: 210_000 });
    expect(part).toMatchObject({ totalPaise: 210_000, coversAll: false, cgstPaise: 5_000, sgstPaise: 5_000, basePaise: 200_000 });
    expect((await listBills(owner, [b.booking]))[0]!.status).toBe("issued"); // still an issued bill: only part is credited
    await expect(credit({ billId: b.id, amountPaise: 210_001 })).rejects.toThrow("more than what is left");
    const rest = await credit({ billId: b.id });
    expect(rest).toMatchObject({ totalPaise: 210_000, coversAll: true });
    expect(Number(rest.number.slice(-6))).toBe(Number(part.number.slice(-6)) + 1); // in order
    expect((await listBills(owner, [b.booking]))[0]!.status).toBe("cancelled");
    await expect(credit({ billId: b.id })).rejects.toThrow("already been credited in full");
  });

  it("has one number series for the hotel, in order, restarting each financial year, and another for each hotel", async () => {
    const a = await issuedBill();
    const c = await issuedBill();
    const one = await credit({ billId: a.id }, owner, new Date("2031-05-10T06:00:00Z"));
    const two = await credit({ billId: c.id }, owner, new Date("2031-05-11T06:00:00Z"));
    expect(one.number).toBe("CN-3132-000001");
    expect(two.number).toBe("CN-3132-000002");
    const d = await issuedBill();
    expect((await credit({ billId: d.id }, owner, new Date("2032-04-01T06:00:00Z"))).number).toBe("CN-3233-000001");
    // The other hotel counts on its own.
    const theirDevice = await newDevice(otherOwner);
    const theirSeries = (await admin.query("select bill_series from hms.devices where id = $1", [theirDevice.deviceId])).rows[0].bill_series;
    const theirs = await issuedBill(otherOwner, otherRooms, theirDevice, theirSeries);
    expect((await credit({ billId: theirs.id }, otherOwner, new Date("2031-05-10T06:00:00Z"))).number).toBe("CN-3132-000001");
  });

  it("needs the credit note permission, which managers do not have by default", async () => {
    const b = await issuedBill();
    expect(manager.permissions.has("bill.credit_note")).toBe(false);
    await expect(credit({ billId: b.id }, manager)).rejects.toThrow();
    await expect(credit({ billId: b.id }, { ...owner, permissions: new Set([...owner.permissions].filter((p) => p !== "bill.credit_note")) } as Actor)).rejects.toThrow();
    expect(await listCreditNotes(owner).then((l) => l.filter((x) => x.billId === b.id))).toHaveLength(0);
  });

  it("needs a reason, an issued bill of this hotel, and is made once however often it is sent", async () => {
    const b = await issuedBill();
    await expect(credit({ billId: b.id, reason: "" })).rejects.toThrow("reason");
    await expect(credit({ billId: b.id, reason: "ab" })).rejects.toThrow("reason");
    const draft = (await createBooking(owner, { id: randomUUID(), roomId: rooms[13]!, checkIn: "2029-01-01", checkOut: "2029-01-02", guestName: "G", guestPhone: "1" })).id;
    const draftId = randomUUID();
    await run(owner, (db) => saveBill(db, owner, { id: draftId, bookingId: draft, gstApplied: true }));
    await expect(credit({ billId: draftId })).rejects.toThrow("Only an issued bill");
    await expect(credit({ billId: randomUUID() })).rejects.toThrow("does not exist");
    await expect(credit({ billId: b.id }, otherOwner)).rejects.toThrow("does not exist");
    const id = randomUUID();
    const first = await credit({ id, billId: b.id, amountPaise: 100_000 });
    const again = await credit({ id, billId: b.id, amountPaise: 100_000 });
    expect(again.number).toBe(first.number);
    expect((await listCreditNotes(owner)).filter((x) => x.billId === b.id)).toHaveLength(1);
  });

  it("cannot be changed or removed, and the database refuses more credit than the bill", async () => {
    const b = await issuedBill();
    const note = await credit({ billId: b.id, amountPaise: 100_000 });
    await expect(admin.query("insert into hms.credit_notes (id, hotel_id, bill_id, number, fy, seq, reason, base_paise, cgst_paise, sgst_paise, total_paise, covers_all, snapshot, issued_by, issued_by_name) select $1, hotel_id, $2, 'CN-9999-000001', '9999', 1, 'x', 400000, 10000, 10000, 420000, false, '{}', $3, 'x' from hms.bills where id = $2", [randomUUID(), b.id, owner.userId])).rejects.toThrow("more than the bill");
    await expect(admin.query("update hms.bills set status = 'cancelled' where id = $1", [b.id])).rejects.toThrow("cover all of it");
    await expect(admin.query("update hms.bills set status = 'draft' where id = $1", [b.id])).rejects.toThrow("cannot be changed");
    expect(note.totalPaise).toBe(100_000);
  });
});
