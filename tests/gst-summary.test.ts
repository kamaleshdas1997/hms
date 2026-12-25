import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/auth";
import { saveBill } from "@/server/bills";
import { createBooking, listBookings } from "@/server/bookings";
import { issueCreditNote } from "@/server/credit-notes";
import { withDb } from "@/server/db";
import { getGstSummary } from "@/server/gst-summary";
import { listBrackets } from "@/server/gst";
import { createRoomType, createRooms } from "@/server/rooms";
import { applyChanges } from "@/server/sync";
import { financialYear, formatBillNumber } from "@/shared/bill-number";
import { buildBillSnapshot } from "@/shared/bills";
import { buildGstSummary, share, type SummaryBill, type SummaryCreditNote } from "@/shared/gst-summary";
import { dayOf } from "@/shared/offline";
import { admin, createHotel, createSuperUser, newDevice, type TestHotel } from "./helpers";

const bill = (o: Partial<SummaryBill> & { number: string; seq: number }): SummaryBill => ({
  id: o.number, series: "A", fy: "2627", issuedAt: "2026-04-10T08:00:00Z", issuedByName: "Owner", deviceName: "Desk 1", status: "issued",
  gstCharged: true, gstRemoval: null, guestName: "Guest", lines: [{ gstRateBp: 500, basePaise: 400_000, gstPaise: 20_000 }], basePaise: 400_000, gstPaise: 20_000, totalPaise: 420_000, ...o,
});
const range = { from: "2026-04-01", to: "2026-04-30" };

describe("the GST summary of a period", () => {
  it("shares an amount among weights without losing a paisa", () => {
    expect(share(10, [1, 1, 1])).toEqual([4, 3, 3]);
    expect(share(0, [1, 2])).toEqual([0, 0]);
    expect(share(7, [0, 0])).toEqual([7, 0]);
  });

  // 3 bills at 5% (₹4,000 each → ₹200 GST), 1 at 18% (₹10,000 → ₹1,800), 1 without GST (₹2,000), one credit note of ₹1,050 (₹1,000 + ₹50 GST).
  const bills = [
    bill({ number: "A-2627-000001", seq: 1 }),
    bill({ number: "A-2627-000002", seq: 2, issuedAt: "2026-04-11T08:00:00Z" }),
    bill({ number: "A-2627-000004", seq: 4, issuedAt: "2026-04-12T08:00:00Z" }), // 3 is missing
    bill({ number: "B-2627-000001", seq: 1, series: "B", deviceName: "Desk 2", lines: [{ gstRateBp: 1800, basePaise: 1_000_000, gstPaise: 180_000 }], basePaise: 1_000_000, gstPaise: 180_000, totalPaise: 1_180_000 }),
    bill({ number: "B-2627-000002", seq: 2, series: "B", deviceName: "Desk 2", gstCharged: false, gstRemoval: { reason: "Guest is exempt", byName: "Owner", at: "2026-04-13T08:00:00Z" }, issuedAt: "2026-04-13T08:00:00Z", lines: [{ gstRateBp: 0, basePaise: 200_000, gstPaise: 0 }], basePaise: 200_000, gstPaise: 0, totalPaise: 200_000 }),
    bill({ number: "A-2627-000099", seq: 99, issuedAt: "2026-05-02T08:00:00Z" }), // another month
  ];
  const note: SummaryCreditNote = { id: "c1", number: "CN-2627-000001", issuedAt: "2026-04-20T08:00:00Z", reason: "Left early", billNumber: "A-2627-000001", billLines: [{ gstRateBp: 500, basePaise: 400_000 }], basePaise: 100_000, cgstPaise: 2_500, sgstPaise: 2_500, totalPaise: 105_000 };
  const known = [1, 2, 4, 99].map((seq) => ({ series: "A", fy: "2627", seq })).concat([1, 2].map((seq) => ({ series: "B", fy: "2627", seq })));
  const sum = buildGstSummary({ range, timeZone: "Asia/Kolkata", bills, creditNotes: [note], knownSeqs: known });

  it("shows taxable value, CGST and SGST by rate, with credit notes taken off", () => {
    expect(sum.billCount).toBe(5);
    expect(sum.billed).toEqual([
      { rateBp: 0, taxablePaise: 200_000, cgstPaise: 0, sgstPaise: 0 },
      { rateBp: 500, taxablePaise: 1_200_000, cgstPaise: 30_000, sgstPaise: 30_000 },
      { rateBp: 1800, taxablePaise: 1_000_000, cgstPaise: 90_000, sgstPaise: 90_000 },
    ]);
    expect(sum.credited).toEqual([{ rateBp: 500, taxablePaise: 100_000, cgstPaise: 2_500, sgstPaise: 2_500 }]);
    expect(sum.net.find((r) => r.rateBp === 500)).toEqual({ rateBp: 500, taxablePaise: 1_100_000, cgstPaise: 27_500, sgstPaise: 27_500 });
    expect(sum.billedTotal).toEqual({ taxablePaise: 2_400_000, cgstPaise: 120_000, sgstPaise: 120_000, gstPaise: 240_000 });
    expect(sum.netTotal).toEqual({ taxablePaise: 2_300_000, cgstPaise: 117_500, sgstPaise: 117_500, gstPaise: 235_000 });
    expect(sum.creditNotes).toEqual([{ number: "CN-2627-000001", billNumber: "A-2627-000001", issuedOn: "2026-04-20", reason: "Left early", totalPaise: 105_000, gstPaise: 5_000 }]);
  });

  it("matches the bills issued in the period, and leaves out other months", () => {
    expect(sum.billsBasePaise).toBe(2_400_000);
    expect(sum.billsGstPaise).toBe(240_000);
    expect(sum.matchesBills).toBe(true);
  });

  it("lists bills without GST with the reason and the person", () => {
    expect(sum.gstRemoved).toEqual([{ number: "B-2627-000002", issuedOn: "2026-04-13", guestName: "Guest", totalPaise: 200_000, reason: "Guest is exempt", byName: "Owner" }]);
  });

  it("lists bills by device series and points out a missing number and a late one", () => {
    expect(sum.series.map((s) => [s.series, s.deviceNames, s.bills.map((b) => b.seq), s.missing])).toEqual([
      ["A", ["Desk 1"], [1, 2, 4], ["A-2627-000003"]],
      ["B", ["Desk 2"], [1, 2], []],
    ]);
    const late = buildGstSummary({ range, timeZone: "Asia/Kolkata", bills: [bill({ number: "A-2627-000001", seq: 1, issuedAt: "2026-04-12T08:00:00Z" }), bill({ number: "A-2627-000002", seq: 2, issuedAt: "2026-04-10T08:00:00Z" })], creditNotes: [], knownSeqs: [] });
    expect(late.series[0]!.bills.map((b) => b.late)).toEqual([false, true]);
  });

  it("says it is a summary and not a return", () => expect(sum.notice).toMatch(/not a GST return/));

  it("uses the hotel's day, not the server's", () => {
    // 20:00 UTC on 30 April is 01:30 IST on 1 May.
    const edge = buildGstSummary({ range, timeZone: "Asia/Kolkata", bills: [bill({ number: "A-2627-000001", seq: 1, issuedAt: "2026-04-30T20:00:00Z" })], creditNotes: [], knownSeqs: [] });
    expect(edge.billCount).toBe(0);
  });

  it("spreads a credit note over the rates of a bill with two rates", () => {
    const mixed = buildGstSummary({
      range, timeZone: "Asia/Kolkata", bills: [], knownSeqs: [],
      creditNotes: [{ ...note, billLines: [{ gstRateBp: 500, basePaise: 100_000 }, { gstRateBp: 1800, basePaise: 300_000 }], basePaise: 100_000, cgstPaise: 4_000, sgstPaise: 4_000, totalPaise: 108_000 }],
    });
    expect(mixed.credited).toEqual([
      { rateBp: 500, taxablePaise: 25_000, cgstPaise: 1_000, sgstPaise: 1_000 },
      { rateBp: 1800, taxablePaise: 75_000, cgstPaise: 3_000, sgstPaise: 3_000 },
    ]);
  });
});

let hotel: TestHotel;
let owner: Actor;
let manager: Actor;
let device: { deviceId: string; deviceSecret: string };
let series: string;
let rooms: string[] = [];
let used = 0;
const run = <T>(actor: Actor, fn: (db: Parameters<Parameters<typeof withDb>[1]>[0]) => Promise<T>) => withDb({ userId: actor.userId, hotelId: actor.hotel!.id }, fn);

beforeAll(async () => {
  hotel = await createHotel(await createSuperUser(), "GST Summary Hotel");
  await admin.query("update hms.hotels set gst_registered = true, gstin = '29ABCDE1234F1Z5', state = 'Karnataka' where id = $1", [hotel.id]);
  owner = await hotel.owner();
  manager = await hotel.manager();
  const { rule } = await listBrackets(owner);
  const type = await createRoomType(owner, { name: "Double" });
  rooms = await createRooms(owner, Array.from({ length: 4 }, (_, i) => ({ number: String(101 + i), roomTypeId: type, pricePaise: 200_000, gstBracketId: rule.belowBracketId })));
  device = await newDevice(owner);
  series = (await admin.query("select bill_series from hms.devices where id = $1", [device.deviceId])).rows[0].bill_series;
});

describe("the GST summary on the server", () => {
  it("is made from the bills as issued, with a credit note taken off, and only for the owner", async () => {
    const booking = (await createBooking(owner, { id: randomUUID(), roomId: rooms[used++]!, checkIn: "2027-05-01", checkOut: "2027-05-03", guestName: "Guest", guestPhone: "1" })).id;
    const id = randomUUID();
    await run(owner, (db) => saveBill(db, owner, { id, bookingId: booking, gstApplied: true }));
    const issuedAt = new Date().toISOString();
    const fy = financialYear(dayOf(new Date(issuedAt), "Asia/Kolkata"));
    const number = formatBillNumber(series, fy, 1);
    const stay = (await listBookings(owner)).find((b) => b.id === booking)!;
    const snapshot = buildBillSnapshot({ number, issuedAt, hotel: { name: "GST Summary Hotel", gstin: "29ABCDE1234F1Z5", state: "Karnataka", gstRegistered: true }, booking: stay, bill: { gstApplied: true, gstRemovedReason: "", gstRemovedByName: "", gstRemovedAt: null }, roomNumber: () => "101" });
    const sent = await applyChanges(owner, { ...device, hotelId: hotel.id, sentAt: issuedAt, changes: [{ id: randomUUID(), table: "bills", recordId: id, op: "put", deviceTime: issuedAt, record: { id, bookingId: booking, gstApplied: true, issue: { number, series, fy, seq: 1, issuedAt, snapshot } } }] });
    expect(sent.results[0]).toMatchObject({ status: "applied" });
    await run(owner, (db) => issueCreditNote(db, owner, { id: randomUUID(), billId: id, reason: "Half back", amountPaise: 210_000 }));

    const today = dayOf(new Date(), "Asia/Kolkata");
    const summary = await getGstSummary(owner, { from: today, to: today });
    expect(summary.billCount).toBe(1);
    expect(summary.billed).toEqual([{ rateBp: 500, taxablePaise: 400_000, cgstPaise: 10_000, sgstPaise: 10_000 }]);
    expect(summary.credited).toEqual([{ rateBp: 500, taxablePaise: 200_000, cgstPaise: 5_000, sgstPaise: 5_000 }]);
    expect(summary.netTotal).toMatchObject({ taxablePaise: 200_000, gstPaise: 10_000 });
    expect(summary.matchesBills).toBe(true);
    expect(summary.series[0]).toMatchObject({ series, bills: [{ number }], missing: [] });
    await expect(getGstSummary(manager, { from: today, to: today })).rejects.toThrow();
    const nothing = await getGstSummary(owner, { from: "2020-01-01", to: "2020-01-31" });
    expect(nothing.billCount).toBe(0);
  });
});
