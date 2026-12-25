import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/auth";
import { listBills, saveBill, voidDraftBill } from "@/server/bills";
import { createBooking } from "@/server/bookings";
import { withDb } from "@/server/db";
import { listBrackets } from "@/server/gst";
import { createRoomType, createRooms } from "@/server/rooms";
import { applyChanges } from "@/server/sync";
import { billLines, billTotals, chargesGst, rateWarnings } from "@/shared/bills";
import { buildNights } from "@/shared/bookings";
import { admin, createHotel, createSuperUser, newDevice, type TestHotel } from "./helpers";

let reg: TestHotel;
let plain: TestHotel;
let owner: Actor;
let plainOwner: Actor;
let rooms: string[] = [];
let plainRooms: string[] = [];
let n = 0;
let m = 0;
let device: { deviceId: string; deviceSecret: string };

beforeAll(async () => {
  const superUser = await createSuperUser();
  reg = await createHotel(superUser, "Bill Hotel");
  plain = await createHotel(superUser, "Plain Bill Hotel");
  await admin.query("update hms.hotels set gst_registered = true, gstin = '29ABCDE1234F1Z5', state = 'Karnataka' where id = $1", [reg.id]);
  owner = await reg.owner();
  plainOwner = await plain.owner();
  const { rule } = await listBrackets(owner);
  for (const [who, store] of [[owner, (x: string[]) => (rooms = x)], [plainOwner, (x: string[]) => (plainRooms = x)]] as const) {
    const type = await createRoomType(who, { name: "Double" });
    store(await createRooms(who, Array.from({ length: 10 }, (_, i) => ({ number: String(101 + i), roomTypeId: type, pricePaise: 200_000, gstBracketId: rule.belowBracketId }))));
  }
  device = await newDevice(owner);
});

const stay = async (who = owner, list = rooms, i = who === owner ? n++ : m++) =>
  (await createBooking(who, { id: randomUUID(), roomId: list[i]!, checkIn: "2027-05-01", checkOut: "2027-05-03", guestName: "G", guestPhone: "1" })).id;
const run = <T>(actor: Actor, fn: (db: Parameters<Parameters<typeof withDb>[1]>[0]) => Promise<T>) => withDb({ userId: actor.userId, hotelId: actor.hotel!.id }, fn);
const save = (input: Record<string, unknown>, actor = owner, base?: Record<string, unknown>) => run(actor, (db) => saveBill(db, actor, input, base));
const without = (actor: Actor, code: string) => ({ ...actor, permissions: new Set([...actor.permissions].filter((p) => p !== code)) }) as Actor;
const bill = (bookingId: string, over: Record<string, unknown> = {}) => ({ id: randomUUID(), bookingId, gstApplied: true, gstRemovedReason: "", ...over });

describe("bill amounts", () => {
  const room = { id: "11111111-1111-4111-8111-111111111111", pricePaise: 200_000, deductions: [] };
  const nights = buildNights({ room, bracket: { rates: [{ rateBp: 500, effectiveFrom: "2020-01-01" }] }, settings: { gstRegistered: true, pricesIncludeGst: false }, checkIn: "2027-05-01", checkOut: "2027-05-04" });
  const stayOf = (extra = {}) => ({ status: "booked" as const, nights, ...extra });

  it("start from the prices and GST rates saved on the booking", () => {
    expect(billTotals(stayOf(), true)).toMatchObject({ basePaise: 600_000, gstPaise: 30_000, cgstPaise: 15_000, sgstPaise: 15_000, totalPaise: 630_000 });
  });
  it("include extra charges at the rate saved for them", () => {
    const t = billTotals(stayOf({ charges: [{ id: randomUUID(), name: "Late checkout", pricePaise: 50_000, pricesIncludeGst: false, gstRegistered: true, gstRateBp: 1200 }] }), true);
    expect(t).toMatchObject({ basePaise: 650_000, gstPaise: 36_000, totalPaise: 686_000 });
  });
  it("charge no GST when it is taken off, and the quoted price is what the guest pays", () => {
    expect(billTotals(stayOf(), false)).toMatchObject({ gstPaise: 0, totalPaise: 600_000 });
    expect(billTotals({ status: "booked", nights: nights.map((x) => ({ ...x, pricesIncludeGst: true })) }, false).totalPaise).toBe(600_000);
  });
  it("never charge GST for a hotel that is not registered, whatever the box says", () => {
    expect(chargesGst(false, { gstApplied: true })).toBe(false);
    expect(chargesGst(true, { gstApplied: true })).toBe(true);
    expect(chargesGst(true, { gstApplied: false })).toBe(false);
  });
  it("show one line per run of nights, and a cancelled stay is worth only its charges", () => {
    const lines = billLines(stayOf(), true, () => "101");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ description: "Room 101, 2027-05-01 to 2027-05-03", quantity: 3, unitPaise: 200_000, gstPaise: 30_000 });
    expect(billTotals({ status: "cancelled", nights }, true).totalPaise).toBe(0);
  });
});

describe("the ₹7,500 warning", () => {
  const above = { id: "above", name: "Above ₹7,500", rates: [{ rateBp: 1800, effectiveFrom: "2020-01-01" }] };
  const rule = { thresholdPaise: 750_000, belowBracketId: "below", aboveBracketId: "above" };
  const night = (pricePaise: number, rate = 500, date = "2027-05-01") => ({ date, roomId: "r", pricePaise, listedPricePaise: pricePaise, pricesIncludeGst: false, gstRegistered: true, gstRateBp: rate, deductions: [] });
  it("appears when the charged price crosses the limit, and says what the other rate is", () => {
    const w = rateWarnings({ status: "booked", nights: [night(800_000), night(800_000, 500, "2027-05-02"), night(700_000, 500, "2027-05-03")] }, rule, [above]);
    expect(w).toEqual([{ nights: 2, chargedPaise: 800_000, currentRateBp: 500, suggestedRateBp: 1800, bracketName: "Above ₹7,500" }]);
  });
  it("stays quiet at the limit, with the right rate already, or when the hotel is not registered", () => {
    expect(rateWarnings({ status: "booked", nights: [night(750_000)] }, rule, [above])).toEqual([]);
    expect(rateWarnings({ status: "booked", nights: [night(800_000, 1800)] }, rule, [above])).toEqual([]);
    expect(rateWarnings({ status: "booked", nights: [{ ...night(800_000), gstRegistered: false }] }, rule, [above])).toEqual([]);
  });
});

describe("saving a bill", () => {
  it("starts with GST on, and lists it with the booking", async () => {
    const b = await stay();
    const input = bill(b);
    await save(input);
    const [saved] = (await listBills(owner, [b]));
    expect(saved).toMatchObject({ id: input.id, bookingId: b, status: "draft", gstApplied: true, gstRemovedReason: "", gstRemovedAt: null });
  });

  it("needs the bill permission", async () => {
    const b = await stay();
    await expect(save(bill(b), without(owner, "bill.create"))).rejects.toThrow();
  });

  it("takes GST off only with the permission and a reason, and keeps who, when and why", async () => {
    const b = await stay();
    await expect(save(bill(b, { gstApplied: false }))).rejects.toThrow("reason");
    await expect(save(bill(b, { gstApplied: false, gstRemovedReason: "Diplomat" }), without(owner, "bill.remove_gst"))).rejects.toThrow("permission");
    const input = bill(b, { gstApplied: false, gstRemovedReason: "Government guest, exempt" });
    await save(input);
    const [saved] = await listBills(owner, [b]);
    expect(saved).toMatchObject({ gstApplied: false, gstRemovedReason: "Government guest, exempt", gstRemovedByName: owner.name });
    expect(saved!.gstRemovedAt).toBeTruthy();
    const log = await admin.query("select action, after from audit_log where hotel_id = $1 and entity_id = $2 and action = 'bill.gst_removed'", [reg.id, b]);
    expect(log.rows).toHaveLength(1);
    expect(log.rows[0].after).toMatchObject({ reason: "Government guest, exempt" });
  });

  it("can put GST back, which clears the removal, and takes it off later again with a reason", async () => {
    const b = await stay();
    const input = bill(b);
    await save(input);
    const draft = (await listBills(owner, [b]))[0]!;
    await expect(save({ ...input, gstApplied: false }, owner, draft as never)).rejects.toThrow("reason");
    await save({ ...input, gstApplied: false, gstRemovedReason: "Mistake" }, owner, draft as never);
    const off = (await listBills(owner, [b]))[0]!;
    await save({ ...input, gstApplied: true }, owner, off as never);
    expect((await listBills(owner, [b]))[0]).toMatchObject({ gstApplied: true, gstRemovedReason: "", gstRemovedAt: null, gstRemovedByName: "" });
    expect((await admin.query("select 1 from audit_log where entity_id = $1 and action = 'bill.gst_restored'", [b])).rows).toHaveLength(1);
  });

  it("never charges GST, and has no GST choice, for a hotel that is not registered", async () => {
    const b = await stay(plainOwner, plainRooms);
    await save(bill(b, { gstApplied: false, gstRemovedReason: "x" }), plainOwner);
    expect((await listBills(plainOwner, [b]))[0]).toMatchObject({ gstApplied: true, gstRemovedReason: "", gstRemovedAt: null });
  });

  it("allows one active bill for a stay: a second, from another device, is flagged", async () => {
    const b = await stay();
    await save(bill(b));
    await expect(save(bill(b))).rejects.toThrow("already has a bill");
    // The same through sync: it is flagged, not applied.
    const second = randomUUID();
    const result = await applyChanges(owner, {
      ...device, hotelId: reg.id, sentAt: new Date().toISOString(),
      changes: [{ id: randomUUID(), table: "bills", recordId: second, op: "put", record: bill(b, { id: second }), deviceTime: new Date().toISOString() }],
    });
    expect(result.results[0]).toMatchObject({ status: "rejected" });
    expect((await listBills(owner, [b])).filter((x) => x.status === "draft")).toHaveLength(1);
  });

  it("lets the stay have a new bill once a draft is thrown away", async () => {
    const b = await stay();
    const first = bill(b);
    await save(first);
    await run(owner, (db) => voidDraftBill(db, owner, first.id));
    await save(bill(b));
    expect((await listBills(owner, [b])).map((x) => x.status).sort()).toEqual(["draft", "void"]);
  });

  it("refuses a bill for a booking of another hotel, and hides the other hotel's bills", async () => {
    const mine = await stay();
    const theirs = await stay(plainOwner, plainRooms);
    await expect(save(bill(theirs))).rejects.toThrow();
    await save(bill(mine));
    expect(await listBills(plainOwner)).not.toContainEqual(expect.objectContaining({ bookingId: mine }));
  });

  it("reaches the server from a device that was offline, and combines changes to different fields", async () => {
    const b = await stay();
    const id = randomUUID();
    const send = (record: Record<string, unknown>, base?: Record<string, unknown>) =>
      applyChanges(owner, { ...device, hotelId: reg.id, sentAt: new Date().toISOString(), changes: [{ id: randomUUID(), table: "bills", recordId: id, op: "put", record, ...(base ? { base } : {}), deviceTime: new Date().toISOString() }] }).then((r) => r.results[0]!);
    expect(await send(bill(b, { id }))).toMatchObject({ status: "applied" });
    const base = (await listBills(owner, [b]))[0]!;
    expect(await send(bill(b, { id, gstApplied: false, gstRemovedReason: "Exempt" }), base as never)).toMatchObject({ status: "applied" });
    expect((await listBills(owner, [b]))[0]).toMatchObject({ gstApplied: false });
  });
});
