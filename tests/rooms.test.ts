import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/auth";
import { listBrackets } from "@/server/gst";
import { setManagerPermissions } from "@/server/manager-permissions";
import { updateProfile } from "@/server/hotel-profile";
import { withDb } from "@/server/db";
import {
  addDeduction, copyDeductions, createRoomType, createRooms, listRoomTypes, listRooms, removeDeduction, updateRoom, updateRoomType,
} from "@/server/rooms";
import { roomEconomics } from "@/shared/rooms";
import { suggestBracket } from "@/shared/money";
import { admin, createHotel, createSuperUser, type TestHotel } from "./helpers";

let superUser: Actor;
let hotel: TestHotel;
let owner: Actor;
let five = "";
let eighteen = "";
let zero = "";
beforeAll(async () => {
  superUser = await createSuperUser();
  hotel = await createHotel(superUser, "Rooms Hotel");
  owner = await hotel.owner();
  const { brackets, rule } = await listBrackets(owner);
  five = rule.belowBracketId;
  eighteen = rule.aboveBracketId;
  zero = brackets.find((b) => b.name === "0%")!.id;
});

const room = (over: Partial<Parameters<typeof createRooms>[1][number]> = {}) => ({ number: "101", roomTypeId: "", pricePaise: 200_000, gstBracketId: five, ...over });
async function newType(name: string, price: number | null = null) {
  return createRoomType(owner, { name, defaultPricePaise: price });
}

describe("room types", () => {
  it("are added, renamed and given a default price, with names unique in a hotel", async () => {
    const id = await newType("Single", 150_000);
    await updateRoomType(owner, id, { name: "Single Room", defaultPricePaise: 160_000 });
    expect((await listRoomTypes(owner)).find((t) => t.id === id)).toMatchObject({ name: "Single Room", defaultPricePaise: 160_000, hidden: false });
    await expect(newType("single room")).rejects.toThrow("already a room type");
    const other = await newType("Double");
    await expect(updateRoomType(owner, other, { name: " SINGLE ROOM " })).rejects.toThrow("already a room type");
    await expect(newType("  ")).rejects.toThrow("Enter the name");
    // Another hotel may use the same name.
    const second = await createHotel(superUser, "Rooms Hotel 2");
    await expect(createRoomType(await second.owner(), { name: "Single Room" })).resolves.toBeTruthy();
  });

  it("are hidden, not erased, and a type with rooms cannot be hidden until they move or hide", async () => {
    const type = await newType("Suite");
    const other = await newType("Penthouse");
    const [roomId] = await createRooms(owner, [room({ number: "S1", roomTypeId: type })]);
    await expect(updateRoomType(owner, type, { hidden: true })).rejects.toThrow("still has rooms");
    await updateRoom(owner, roomId!, { roomTypeId: other });
    await updateRoomType(owner, type, { hidden: true });
    expect((await listRoomTypes(owner)).find((t) => t.id === type)!.hidden).toBe(true);
    await expect(createRooms(owner, [room({ number: "S2", roomTypeId: type })])).rejects.toThrow("hidden");
    await updateRoomType(owner, type, { hidden: false });
    await updateRoomType(owner, other, { hidden: false }); // already shown: nothing to do
    await expect(withDb({ userId: owner.userId, hotelId: hotel.id }, (db) => db.$executeRaw`delete from hms.room_types`)).rejects.toThrow(/permission denied/);
  });
});

describe("rooms", () => {
  it("have a number, type, price, bracket and optional times, with numbers unique in a hotel", async () => {
    const type = await newType("Deluxe");
    const [id] = await createRooms(owner, [room({ number: "201", roomTypeId: type, checkInTime: "12:00", checkOutTime: "10:00" })]);
    expect((await listRooms(owner)).find((r) => r.id === id)).toMatchObject({
      number: "201", roomTypeId: type, pricePaise: 200_000, gstBracketId: five, checkInTime: "12:00", checkOutTime: "10:00", hidden: false,
    });
    await expect(createRooms(owner, [room({ number: "201", roomTypeId: type })])).rejects.toThrow("already exists");
    await expect(createRooms(owner, [room({ number: " 201 ", roomTypeId: type })])).rejects.toThrow("already exists");
    await expect(createRooms(owner, [room({ number: "x1", roomTypeId: type, checkInTime: "9am" })])).rejects.toThrow("check-in time");
    await expect(createRooms(owner, [room({ number: "x2", roomTypeId: type, pricePaise: -5 })])).rejects.toThrow("price");
    await expect(createRooms(owner, [room({ number: "x3", roomTypeId: type, gstBracketId: "00000000-0000-4000-8000-000000000000" })])).rejects.toThrow("GST bracket");
  });

  it("suggest a bracket from the price, and the owner may choose another", async () => {
    const { rule } = await listBrackets(owner);
    expect(suggestBracket(750_000, rule)).toBe(five);
    expect(suggestBracket(750_100, rule)).toBe(eighteen);
    const type = await newType("Hall");
    const [id] = await createRooms(owner, [room({ number: "H1", roomTypeId: type, pricePaise: 100_000, gstBracketId: eighteen })]);
    expect((await listRooms(owner)).find((r) => r.id === id)!.gstBracketId).toBe(eighteen);
  });

  it("are hidden and shown again, and listed in room number order", async () => {
    const type = await newType("Standard");
    const ids = await createRooms(owner, ["10", "9", "2", "1"].map((number) => room({ number: `N${number}`.replace("N", "") , roomTypeId: type })));
    const numbers = (await listRooms(owner)).map((r) => r.number).filter((n) => ["1", "2", "9", "10"].includes(n));
    expect(numbers).toEqual(["1", "2", "9", "10"]);
    await updateRoom(owner, ids[0]!, { hidden: true });
    expect((await listRooms(owner)).find((r) => r.id === ids[0])!.hidden).toBe(true); // still there, so past bookings keep it
    await updateRoom(owner, ids[0]!, { hidden: false });
  });

  it("are added together or not at all", async () => {
    const type = await newType("Bulk");
    const before = (await listRooms(owner)).length;
    await expect(createRooms(owner, [room({ number: "B1", roomTypeId: type }), room({ number: "B2", roomTypeId: type }), room({ number: "b1", roomTypeId: type })])).rejects.toThrow("used twice");
    await expect(createRooms(owner, [room({ number: "B1", roomTypeId: type }), room({ number: "201", roomTypeId: type })])).rejects.toThrow("already exists");
    await expect(createRooms(owner, [room({ number: "B1", roomTypeId: type }), room({ number: "B2", roomTypeId: type, pricePaise: -1 })])).rejects.toThrow("price");
    expect((await listRooms(owner)).length).toBe(before);
    const ids = await createRooms(owner, Array.from({ length: 10 }, (_, i) => room({ number: String(301 + i), roomTypeId: type })));
    expect(ids).toHaveLength(10);
    expect((await listRooms(owner)).length).toBe(before + 10);
    await expect(createRooms(owner, [])).rejects.toThrow("no rooms");
  });

  it("log each change, with what it was before", async () => {
    const type = await newType("Logged");
    const [id] = await createRooms(owner, [room({ number: "L1", roomTypeId: type })]);
    await updateRoom(owner, id!, { pricePaise: 250_000, number: "L2" });
    const { rows } = await admin.query("select before, after from audit_log where action = 'room.updated' and entity_id = $1", [id]);
    expect(rows[0]).toMatchObject({ before: { pricePaise: 200_000, number: "L1" }, after: { pricePaise: 250_000, number: "L2" } });
  });

  it("need the room and price permission to edit, but anyone in the hotel can read them", async () => {
    const type = await newType("Guarded");
    const manager = await hotel.manager(); // has room.edit off by default
    await expect(createRooms(manager, [room({ number: "G1", roomTypeId: type })])).rejects.toThrow("permission");
    await expect(createRoomType(manager, { name: "Nope" })).rejects.toThrow("permission");
    expect((await listRooms(manager)).length).toBeGreaterThan(0);
    await setManagerPermissions(owner, ["room.edit"]);
    await expect(createRooms(await hotel.manager(), [room({ number: "G1", roomTypeId: type })])).resolves.toHaveLength(1);
    await setManagerPermissions(owner, ["booking.edit"]);
    // The database says no too.
    const m = await hotel.manager();
    await expect(withDb({ userId: m.userId, hotelId: hotel.id }, (db) => db.$executeRaw`update hms.rooms set price_paise = 1`)).resolves.toBe(0);
  });
});

describe("deductions and net income", () => {
  async function priced(number: string, pricePaise = 200_000, bracket = five) {
    const type = await newType(`T${number}`);
    const [id] = await createRooms(owner, [room({ number, roomTypeId: type, pricePaise, gstBracketId: bracket })]);
    return id!;
  }
  const find = async (id: string) => (await listRooms(owner)).find((r) => r.id === id)!;

  it("show price, GST, each deduction and net income per night, as the plan's example", async () => {
    const id = await priced("D1");
    await addDeduction(owner, id, { name: "Booking site", kind: "percent", value: 1000 });
    const r = await find(id);
    const result = roomEconomics(r, { gstRegistered: true, pricesIncludeGst: false }, 500);
    expect(result.price).toMatchObject({ basePaise: 200_000, cgstPaise: 5_000, sgstPaise: 5_000, totalPaise: 210_000 });
    expect(result.deductions).toEqual([{ id: r.deductions[0]!.id, name: "Booking site", paise: 20_000 }]);
    expect(result.netIncomePaise).toBe(180_000);
  });

  it("allow several deductions, fixed or percent, and refuse ones that total more than the price", async () => {
    const id = await priced("D2", 100_000);
    await addDeduction(owner, id, { name: "Commission", kind: "percent", value: 2000 });
    await addDeduction(owner, id, { name: "Laundry", kind: "fixed", value: 30_000 });
    expect((await find(id)).deductions).toHaveLength(2);
    await expect(addDeduction(owner, id, { name: "Too much", kind: "fixed", value: 50_001 })).rejects.toThrow("more than the room's price");
    await addDeduction(owner, id, { name: "Exactly", kind: "fixed", value: 50_000 }); // totals exactly the price
    expect((await find(id)).deductions).toHaveLength(3);
    await expect(updateRoom(owner, id, { pricePaise: 90_000 })).rejects.toThrow("more than the room's price");
    await expect(addDeduction(owner, id, { name: "", kind: "fixed", value: 1 })).rejects.toThrow("Enter the name");
    await expect(addDeduction(owner, id, { name: "X", kind: "percent", value: 10_001 })).rejects.toThrow("at most 100%");
    await expect(addDeduction(owner, id, { name: "X", kind: "weird", value: 5 })).rejects.toThrow("percentage or a fixed");
    const first = (await find(id)).deductions[0]!;
    await removeDeduction(owner, first.id);
    expect((await find(id)).deductions).toHaveLength(2);
  });

  it("are checked against the price before GST, whichever way the hotel quotes prices", async () => {
    await updateProfile(owner, { name: "Rooms Hotel", currency: "INR", timeZone: "Asia/Kolkata", checkInTime: "14:00", checkOutTime: "11:00", gstRegistered: true, gstin: "30ABCDE1234F1Z5", pricesIncludeGst: true });
    const id = await priced("D3", 105_000); // ₹1,050 including 5% GST: ₹1,000 before
    await addDeduction(owner, id, { name: "Fixed", kind: "fixed", value: 100_000 });
    await expect(addDeduction(owner, id, { name: "One more", kind: "fixed", value: 1 })).rejects.toThrow("more than the room's price");
    await updateProfile(owner, { name: "Rooms Hotel", currency: "INR", timeZone: "Asia/Kolkata", checkInTime: "14:00", checkOutTime: "11:00", gstRegistered: false, pricesIncludeGst: false });
  });

  it("are copied to other rooms, all or none", async () => {
    const from = await priced("C1", 200_000);
    const ok = await priced("C2", 200_000);
    const small = await priced("C3", 10_000);
    await addDeduction(owner, from, { name: "Commission", kind: "percent", value: 1500 });
    await addDeduction(owner, from, { name: "Fee", kind: "fixed", value: 20_000 });
    await copyDeductions(owner, from, [ok]);
    expect((await find(ok)).deductions.map((d) => d.name)).toEqual(["Commission", "Fee"]);
    await expect(copyDeductions(owner, from, [ok, small])).rejects.toThrow("more than the room's price");
    expect((await find(small)).deductions).toEqual([]);
    expect((await find(ok)).deductions).toHaveLength(2); // the failed copy changed nothing
    await expect(copyDeductions(owner, ok, [])).rejects.toThrow("Choose the rooms");
  });

  it("log their changes", async () => {
    const id = await priced("D4");
    await addDeduction(owner, id, { name: "Audit me", kind: "fixed", value: 100 });
    const d = (await find(id)).deductions[0]!;
    await removeDeduction(owner, d.id);
    const { rows } = await admin.query("select action from audit_log where entity_id = $1 and action like 'room.deduction%' order by created_at", [id]);
    expect(rows.map((r) => r.action)).toEqual(["room.deduction_added", "room.deduction_removed"]);
    void zero;
  });
});
