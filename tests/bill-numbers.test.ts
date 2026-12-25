import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/auth";
import { listBills, saveBill } from "@/server/bills";
import { createBooking } from "@/server/bookings";
import { withDb } from "@/server/db";
import { registerDevice, removeDevice } from "@/server/devices";
import { listBrackets } from "@/server/gst";
import { createRoomType, createRooms } from "@/server/rooms";
import { buildSnapshot } from "@/server/snapshot";
import { applyChanges } from "@/server/sync";
import { clockProblem, financialYear, formatBillNumber, parseBillNumber } from "@/shared/bill-number";
import { billTotals, buildBillSnapshot } from "@/shared/bills";
import { dayOf } from "@/shared/offline";
import { listBookings } from "@/server/bookings";
import { admin, createHotel, createSuperUser, newDevice, type TestHotel } from "./helpers";

describe("bill numbers", () => {
  it("restart each 1 April: the financial year comes from the bill date", () => {
    expect(financialYear("2026-03-31")).toBe("2526");
    expect(financialYear("2026-04-01")).toBe("2627");
    expect(financialYear("2027-03-31")).toBe("2627");
    expect(financialYear("2027-04-01")).toBe("2728");
    expect(financialYear("2099-12-31")).toBe("9900");
  });
  it("fit in 16 characters, in order, and read back", () => {
    expect(formatBillNumber("B", "2627", 123)).toBe("B-2627-000123");
    expect(formatBillNumber("ZZZ", "2627", 999_999)).toBe("ZZZ-2627-999999"); // 15 characters, the longest
    expect(formatBillNumber("ZZZ", "2627", 999_999).length).toBeLessThanOrEqual(16);
    expect(formatBillNumber("A", "2627", 2) < formatBillNumber("A", "2627", 10)).toBe(true); // sorts in order
    expect(parseBillNumber("B-2627-000123")).toEqual({ series: "B", fy: "2627", seq: 123 });
    expect(parseBillNumber("b-2627-1")).toBeNull();
    expect(() => formatBillNumber("A", "2627", 1_000_000)).toThrow("used up");
    expect(() => formatBillNumber("AAAA", "2627", 1)).toThrow();
  });
  it("detect a device clock that was set back", () => {
    const now = Date.parse("2027-01-10T10:00:00Z");
    expect(clockProblem({ now, lastServerTime: "2027-01-10T09:55:00Z" })).toBeNull();
    expect(clockProblem({ now, lastServerTime: "2027-01-11T09:00:00Z" })).toContain("earlier than the last time this device talked to the server");
    expect(clockProblem({ now, lastIssuedAt: "2027-01-10T12:00:00Z" })).toContain("earlier than the last bill it issued");
    expect(clockProblem({ now })).toBeNull();
  });
});

let hotel: TestHotel;
let other: TestHotel;
let owner: Actor;
let rooms: string[] = [];
let n = 0;

beforeAll(async () => {
  const superUser = await createSuperUser();
  hotel = await createHotel(superUser, "Number Hotel");
  other = await createHotel(superUser, "Number Hotel Two");
  await admin.query("update hms.hotels set gst_registered = true, gstin = '29ABCDE1234F1Z5', state = 'Karnataka' where id = $1", [hotel.id]);
  owner = await hotel.owner();
  const { rule } = await listBrackets(owner);
  const type = await createRoomType(owner, { name: "Double" });
  rooms = await createRooms(owner, Array.from({ length: 12 }, (_, i) => ({ number: String(101 + i), roomTypeId: type, pricePaise: 200_000, gstBracketId: rule.belowBracketId })));
});

describe("each device's series", () => {
  it("is its own, unique in the hotel, in order, and never given again", async () => {
    const first = await newDevice(owner);
    const second = await newDevice(owner);
    const series = async (id: string) => (await admin.query("select bill_series from hms.devices where id = $1", [id])).rows[0].bill_series as string;
    const [a, b] = [await series(first.deviceId), await series(second.deviceId)];
    expect(a).toMatch(/^[A-Z]{1,3}$/);
    expect(b).not.toBe(a);
    // A removed device keeps its series, so the next one does not take it.
    await removeDevice(owner, second.deviceId);
    const third = await newDevice(owner);
    expect(await series(third.deviceId)).not.toBe(b);
    expect(await series(third.deviceId)).not.toBe(a);
    // Registering again with the same device keeps its series.
    const again = await registerDevice(owner, { deviceId: first.deviceId, name: "x", secret: first.deviceSecret });
    expect(again).toMatchObject({ registered: false, billSeries: a });
    // Another hotel counts on its own.
    const [theirs] = (await admin.query("select min(bill_series) from hms.devices where hotel_id = $1", [other.id])).rows;
    expect(theirs.min ?? null).toBeNull();
  });
  it("runs A to Z, then AA, AB, and so on", async () => {
    const names = (await admin.query("select hms.series_name(n) as s from unnest(array[1, 2, 26, 27, 28, 52, 53, 702, 703, 18278]) n")).rows.map((r) => r.s);
    expect(names).toEqual(["A", "B", "Z", "AA", "AB", "AZ", "BA", "ZZ", "AAA", "ZZZ"]);
    await expect(admin.query("select hms.series_name(18279)")).rejects.toThrow("used all");
  });
  it("is given to the device with its data, so it can number bills offline", async () => {
    const device = await newDevice(owner);
    const snapshot = await buildSnapshot(owner, new Date(), device.deviceId);
    const [row] = (await admin.query("select bill_series from hms.devices where id = $1", [device.deviceId])).rows;
    expect(snapshot.settings.find((s) => s.key === "billSeries")?.value).toBe(row.bill_series);
  });
});

const run = <T>(actor: Actor, fn: (db: Parameters<Parameters<typeof withDb>[1]>[0]) => Promise<T>) => withDb({ userId: actor.userId, hotelId: actor.hotel!.id }, fn);
const seriesOf = async (deviceId: string) => (await admin.query("select bill_series from hms.devices where id = $1", [deviceId])).rows[0].bill_series as string;

/** A stay with a draft bill made on the server, and what a device would send to issue it. */
async function draftBill() {
  const booking = (await createBooking(owner, { id: randomUUID(), roomId: rooms[n++]!, checkIn: "2027-05-01", checkOut: "2027-05-03", guestName: "Guest", guestPhone: "1" })).id;
  const id = randomUUID();
  await run(owner, (db) => saveBill(db, owner, { id, bookingId: booking, gstApplied: true }));
  return { id, booking };
}
async function issueRecord(args: { id: string; booking: string }, series: string, seq: number, over: { issuedAt?: string; fy?: string; totals?: Record<string, number>; number?: string } = {}) {
  const issuedAt = over.issuedAt ?? new Date().toISOString();
  const fy = over.fy ?? financialYear(dayOf(new Date(issuedAt), "Asia/Kolkata"));
  const number = over.number ?? formatBillNumber(series, fy, seq);
  const stay = (await listBookings(owner)).find((b) => b.id === args.booking)!;
  const snapshot = buildBillSnapshot({
    number, issuedAt, hotel: { name: "Number Hotel", gstin: "29ABCDE1234F1Z5", state: "Karnataka", gstRegistered: true }, booking: stay,
    bill: { gstApplied: true, gstRemovedReason: "", gstRemovedByName: "", gstRemovedAt: null }, roomNumber: () => "101",
  });
  if (over.totals) Object.assign(snapshot.totals, over.totals);
  return { id: args.id, bookingId: args.booking, gstApplied: true, gstRemovedReason: "", issue: { number, series, fy, seq, issuedAt, snapshot } };
}
const send = (device: { deviceId: string; deviceSecret: string }, recordId: string, record: Record<string, unknown>) =>
  applyChanges(owner, {
    ...device, hotelId: hotel.id, sentAt: new Date().toISOString(),
    changes: [{ id: randomUUID(), table: "bills", recordId, op: "put", record, deviceTime: new Date().toISOString() }],
  }).then((r) => r.results[0]!);

describe("issuing a bill", () => {
  it("is final: the number, bill and audit are kept, and nobody can change it", async () => {
    const device = await newDevice(owner);
    const series = await seriesOf(device.deviceId);
    const d = await draftBill();
    const result = await send(device, d.id, await issueRecord(d, series, 1));
    expect(result.status).toBe("applied");
    const [bill] = await listBills(owner, [d.booking]);
    expect(bill).toMatchObject({ status: "issued", series, seq: 1, gstCheck: "ok", issuedByName: owner.name });
    expect(bill!.number).toBe(formatBillNumber(series, bill!.fy!, 1));
    expect(bill!.snapshot).toMatchObject({ number: bill!.number, sac: "996311", gstCharged: true });
    expect((await admin.query("select 1 from audit_log where entity_id = $1 and action = 'bill.issue'", [d.booking])).rows).toHaveLength(1);
    // Not by the app, not by the owner directly in the database.
    await expect(run(owner, (db) => saveBill(db, owner, { id: d.id, bookingId: d.booking, gstApplied: false, gstRemovedReason: "x" }))).rejects.toThrow("issued bill cannot be changed");
    await expect(admin.query("update hms.bills set snapshot = '{}'::jsonb where id = $1", [d.id])).rejects.toThrow("cannot be changed");
    await expect(admin.query("update hms.bills set gst_applied = false where id = $1", [d.id])).rejects.toThrow("cannot be changed");
    // Sending it again changes nothing.
    expect((await send(device, d.id, await issueRecord(d, series, 1, { issuedAt: bill!.issuedAt! }))).status).toBe("applied");
  });

  it("refuses a number used before, whoever sends it", async () => {
    const device = await newDevice(owner);
    const series = await seriesOf(device.deviceId);
    const one = await draftBill();
    const two = await draftBill();
    expect((await send(device, one.id, await issueRecord(one, series, 7))).status).toBe("applied");
    const repeat = await send(device, two.id, await issueRecord(two, series, 7));
    expect(repeat).toMatchObject({ status: "rejected" });
    expect(repeat.reason).toContain("has already been used");
    expect((await listBills(owner, [two.booking]))[0]!.status).toBe("draft");
  });

  it("never gives two devices the same number: each can only use its own series", async () => {
    const a = await newDevice(owner);
    const b = await newDevice(owner);
    const [sa, sb] = [await seriesOf(a.deviceId), await seriesOf(b.deviceId)];
    expect(sa).not.toBe(sb);
    const one = await draftBill();
    const two = await draftBill();
    // Both devices are at their first bill, offline at the same time.
    expect((await send(a, one.id, await issueRecord(one, sa, 1))).status).toBe("applied");
    expect((await send(b, two.id, await issueRecord(two, sb, 1))).status).toBe("applied");
    const numbers = [(await listBills(owner, [one.booking]))[0]!.number, (await listBills(owner, [two.booking]))[0]!.number];
    expect(new Set(numbers).size).toBe(2);
    // A device cannot borrow another's series.
    const three = await draftBill();
    const borrowed = await send(a, three.id, await issueRecord(three, sb, 2));
    expect(borrowed).toMatchObject({ status: "rejected" });
    expect(borrowed.reason).toContain("own series");
  });

  it("takes the financial year from the bill date, in the hotel's time zone", async () => {
    const device = await newDevice(owner);
    const series = await seriesOf(device.deviceId);
    const d = await draftBill();
    const wrong = await send(device, d.id, await issueRecord(d, series, 1, { fy: "2526" }));
    expect(wrong).toMatchObject({ status: "rejected" });
    expect(wrong.reason).toContain("financial year");
    // 00:30 on 1 April in India is already the new year, though it is still 31 March in UTC.
    const lateMarch = await issueRecord(d, series, 2, { issuedAt: "2027-03-31T19:00:00.000Z" });
    expect(lateMarch.issue.fy).toBe("2728");
    expect((await send(device, d.id, lateMarch)).status).toBe("applied");
  });

  it("is flagged, not changed, when the server's GST calculation differs", async () => {
    const device = await newDevice(owner);
    const series = await seriesOf(device.deviceId);
    const d = await draftBill();
    const record = await issueRecord(d, series, 1, { totals: { gstPaise: 0, cgstPaise: 0, sgstPaise: 0, totalPaise: 400_000 } });
    expect((await send(device, d.id, record)).status).toBe("applied");
    const [bill] = await listBills(owner, [d.booking]);
    expect(bill).toMatchObject({ status: "issued", gstCheck: "differs" });
    expect(bill!.snapshot!.totals.totalPaise).toBe(400_000); // as issued
    expect(bill!.gstDifference!.expected.totalPaise).toBe(420_000);
    expect((await admin.query("select after from audit_log where entity_id = $1 and action = 'bill.gst_differs'", [d.booking])).rows[0].after).toMatchObject({ issuedTotalPaise: 400_000, expectedTotalPaise: 420_000 });
  });

  it("notes a device clock that is ahead of the server", async () => {
    const device = await newDevice(owner);
    const series = await seriesOf(device.deviceId);
    const d = await draftBill();
    await send(device, d.id, await issueRecord(d, series, 1, { issuedAt: new Date(Date.now() + 3 * 3_600_000).toISOString() }));
    const [bill] = await listBills(owner, [d.booking]);
    expect(bill!.issueNote).toContain("ahead of the server");
    expect((await admin.query("select 1 from audit_log where entity_id = $1 and action = 'bill.clock_warning'", [d.booking])).rows).toHaveLength(1);
  });

  it("needs a prepared bill, and the totals the server checks are the booking's", async () => {
    const device = await newDevice(owner);
    const series = await seriesOf(device.deviceId);
    const d = await draftBill();
    const stray = { ...(await issueRecord(d, series, 1)), id: randomUUID() };
    expect((await send(device, stray.id, stray)).reason).toContain("Prepare the bill");
    const stay = (await listBookings(owner)).find((b) => b.id === d.booking)!;
    expect(billTotals(stay, true).totalPaise).toBe(420_000);
  });
});
