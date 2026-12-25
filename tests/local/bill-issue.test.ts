import { beforeEach, describe, expect, it } from "vitest";
import { issueBillOnDevice } from "@/local/bill-issue";
import { LocalDb } from "@/local/db";
import { Store } from "@/local/store";
import type { BillRecord } from "@/shared/bills";
import { buildNights, type BookingRecord } from "@/shared/bookings";
import type { Snapshot } from "@/shared/offline";

const NOW = new Date("2027-03-10T06:00:00Z");
let n = 0;
let db: LocalDb;
let store: Store;
const booking = (id: string): BookingRecord => {
  const room = { id: "r1", pricePaise: 200_000, deductions: [] };
  return {
    id, hotelId: "h1", updatedAt: NOW.toISOString(), status: "booked", guestName: "Ravi", guestPhone: "9", guestAddress: "MG Road", checkIn: "2027-03-12", checkOut: "2027-03-14",
    nights: buildNights({ room, bracket: { rates: [{ effectiveFrom: "2017-07-01", rateBp: 500 }] }, settings: { gstRegistered: true, pricesIncludeGst: false }, checkIn: "2027-03-12", checkOut: "2027-03-14" }),
  } as BookingRecord;
};
const snapshot = (series: string | null = "B", over: Partial<Snapshot> = {}): Snapshot => ({
  takenAt: NOW.toISOString(),
  hotel: { id: "h1", name: "Test Hotel", timeZone: "Asia/Kolkata" },
  user: { id: "u1", name: "Asha", role: "owner" },
  permissions: ["bill.create"],
  roomTypes: [], rooms: [], bookings: [], guests: [], payments: [], roomStatus: [], bills: [], creditNotes: [], prices: [], gstBrackets: [],
  settings: [
    { key: "profile", value: { name: "Test Hotel", address: "1 Main Road", state: "Karnataka", gstin: "29ABCDE1234F1Z5", gstRegistered: true } },
    { key: "billSeries", value: series },
  ],
  ...over,
});
const draft = async (id: string) =>
  (await store.save("bills", { id, bookingId: "b1", status: "draft", gstApplied: true, gstRemovedReason: "", gstRemovedByName: "", gstRemovedAt: null } as never)) as unknown as BillRecord;
const rooms = [{ id: "r1", number: "101" }];
const at = (iso: string) => new Date(iso);

beforeEach(async () => {
  db = new LocalDb(`bill-issue-${++n}`);
  store = new Store(db, () => NOW);
  await store.applySnapshot(snapshot());
});

describe("issuing a bill on the device", () => {
  it("takes numbers in order from the device's own series, offline, and freezes the bill", async () => {
    const one = await draft("00000000-0000-4000-8000-0000000000a1");
    const first = await issueBillOnDevice(db, { bill: one, booking: booking("b1"), rooms, now: NOW });
    expect(first).toMatchObject({ ok: true, number: "B-2627-000001" });
    const two = await draft("00000000-0000-4000-8000-0000000000a2");
    const second = await issueBillOnDevice(db, { bill: two, booking: booking("b1"), rooms, now: at("2027-03-10T07:00:00Z") });
    expect(second).toMatchObject({ ok: true, number: "B-2627-000002" });
    if (!first.ok) throw new Error();
    expect(first.bill).toMatchObject({ status: "issued", series: "B", fy: "2627", seq: 1 });
    expect(first.bill.snapshot).toMatchObject({
      number: "B-2627-000001", sac: "996311", gstCharged: true, hotel: { gstin: "29ABCDE1234F1Z5", name: "Test Hotel" },
      guest: { name: "Ravi", address: "MG Road" }, totals: { basePaise: 400_000, cgstPaise: 10_000, sgstPaise: 10_000, totalPaise: 420_000 },
    });
    // The issue is queued for the server with the number, and the bill cannot be issued twice.
    const queued = (await db.outbox.toArray()).filter((o) => o.recordId === one.id);
    expect(queued).toHaveLength(2); // the draft, then the issue
    expect((queued[1]!.record as { issue: { number: string } }).issue.number).toBe("B-2627-000001");
    expect(await issueBillOnDevice(db, { bill: one, booking: booking("b1"), rooms, now: NOW })).toMatchObject({ ok: false, reason: "not_draft" });
  });

  it("restarts at 1 in the new financial year, chosen from the bill date in the hotel's time zone", async () => {
    const a = await draft("00000000-0000-4000-8000-0000000000b1");
    expect(await issueBillOnDevice(db, { bill: a, booking: booking("b1"), rooms, now: at("2027-03-31T17:00:00Z") })).toMatchObject({ number: "B-2627-000001" }); // 22:30 on 31 March
    const b = await draft("00000000-0000-4000-8000-0000000000b2");
    expect(await issueBillOnDevice(db, { bill: b, booking: booking("b1"), rooms, now: at("2027-03-31T19:00:00Z") })).toMatchObject({ number: "B-2728-000001" }); // 00:30 on 1 April
  });

  it("continues after a bill of this series that the server already knows, if the counter was lost", async () => {
    await db.meta.delete("billCounter");
    await store.applySnapshot(snapshot("B", { bills: [{ id: "old", hotelId: "h1", updatedAt: "x", bookingId: "b0", status: "issued", series: "B", fy: "2627", seq: 41 }] as never }));
    const bill = await draft("00000000-0000-4000-8000-0000000000c1");
    expect(await issueBillOnDevice(db, { bill, booking: booking("b1"), rooms, now: NOW })).toMatchObject({ number: "B-2627-000042" });
  });

  it("keeps the counter and the bill together: a refused issue uses no number", async () => {
    const bill = await draft("00000000-0000-4000-8000-0000000000d1");
    await db.meta.put({ key: "lastBillAt", value: "2027-03-11T00:00:00Z" });
    expect(await issueBillOnDevice(db, { bill, booking: booking("b1"), rooms, now: NOW })).toMatchObject({ ok: false, reason: "clock" });
    expect(await db.meta.get("billCounter")).toBeUndefined();
    // Confirmed by the person, it is issued, and the number is the first.
    expect(await issueBillOnDevice(db, { bill, booking: booking("b1"), rooms, now: NOW, force: true })).toMatchObject({ ok: true, number: "B-2627-000001" });
  });

  it("warns about a clock set before the last time the device talked to the server", async () => {
    const bill = await draft("00000000-0000-4000-8000-0000000000e1");
    const result = await issueBillOnDevice(db, { bill, booking: booking("b1"), rooms, now: at("2027-03-01T06:00:00Z") });
    expect(result).toMatchObject({ ok: false, reason: "clock" });
    if (!result.ok) expect(result.message).toContain("clock is earlier");
  });

  it("cannot issue until the device has a series", async () => {
    await store.applySnapshot(snapshot(null));
    const bill = await draft("00000000-0000-4000-8000-0000000000f1");
    expect(await issueBillOnDevice(db, { bill, booking: booking("b1"), rooms, now: NOW })).toMatchObject({ ok: false, reason: "no_series" });
  });

  it("a hotel that is not GST registered gets a bill with no GST", async () => {
    await store.applySnapshot(snapshot("B", { settings: [{ key: "profile", value: { name: "Plain", gstRegistered: false } }, { key: "billSeries", value: "B" }] }));
    const bill = await draft("00000000-0000-4000-8000-000000000101");
    const result = await issueBillOnDevice(db, { bill, booking: booking("b1"), rooms, now: NOW });
    if (!result.ok) throw new Error(result.message);
    expect(result.bill.snapshot).toMatchObject({ gstCharged: false, hotel: { gstin: "" }, totals: { gstPaise: 0, totalPaise: 400_000 } });
  });
});
