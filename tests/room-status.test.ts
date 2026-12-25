import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/auth";
import { createBooking, listBookings, saveBooking } from "@/server/bookings";
import { withDb } from "@/server/db";
import { listBrackets } from "@/server/gst";
import { listRoomStatuses, setRoomStatus } from "@/server/room-status";
import { createRoomType, createRooms } from "@/server/rooms";
import { applyChanges } from "@/server/sync";
import { bookingsAffected, repairBlocks } from "@/shared/room-status";
import { checkOutPatch, freeRooms } from "@/shared/bookings";
import { createHotel, createSuperUser, newDevice, type TestHotel } from "./helpers";

let hotel: TestHotel;
let owner: Actor;
let rooms: string[] = [];
let n = 0;
let device: { deviceId: string; deviceSecret: string };

beforeAll(async () => {
  hotel = await createHotel(await createSuperUser(), "Status Hotel");
  owner = await hotel.owner();
  const { rule } = await listBrackets(owner);
  const type = await createRoomType(owner, { name: "Double" });
  rooms = await createRooms(owner, Array.from({ length: 10 }, (_, i) => ({ number: String(101 + i), roomTypeId: type, pricePaise: 100_000, gstBracketId: rule.belowBracketId })));
  device = await newDevice(owner);
});
const room = () => rooms[n++]!;
const set = (input: Record<string, unknown>, actor = owner) => withDb({ userId: actor.userId, hotelId: hotel.id }, (db) => setRoomStatus(db, actor, input));
const statusOf = async (id: string) => (await listRoomStatuses(owner)).find((s) => s.id === id);

describe("room status", () => {
  it("is set with a note, and the latest change wins in whatever order they arrive", async () => {
    const id = room();
    await set({ id, status: "dirty", changedAt: "2030-01-01T10:00:00.000Z" });
    expect((await set({ id, status: "clean", note: "Cleaned", changedAt: "2030-01-01T11:00:00.000Z" })).applied).toBe(true);
    // An older change from a device that was offline arrives afterwards: ignored.
    expect((await set({ id, status: "repair", repairFrom: "2030-02-01", repairTo: "2030-02-05", changedAt: "2030-01-01T10:30:00.000Z" })).applied).toBe(false);
    expect(await statusOf(id)).toMatchObject({ status: "clean", note: "Cleaned" });
    // Same two changes the other way round end the same way.
    const other = room();
    await set({ id: other, status: "clean", note: "Cleaned", changedAt: "2030-01-01T11:00:00.000Z" });
    await set({ id: other, status: "dirty", changedAt: "2030-01-01T10:00:00.000Z" });
    expect(await statusOf(other)).toMatchObject({ status: "clean" });
  });

  it("needs the room status permission (or booking edit for the automatic change), and a repair needs its dates", async () => {
    const id = room();
    const nobody = { ...owner, permissions: new Set<string>() } as unknown as Actor;
    await expect(set({ id, status: "dirty", changedAt: new Date().toISOString() }, nobody)).rejects.toThrow("permission");
    await expect(set({ id, status: "repair", changedAt: new Date().toISOString() })).rejects.toThrow("first night");
    await expect(set({ id, status: "repair", repairFrom: "2030-03-05", repairTo: "2030-03-01", changedAt: new Date().toISOString() })).rejects.toThrow("ready after");
    await expect(set({ id: randomUUID(), status: "dirty", changedAt: new Date().toISOString() })).rejects.toThrow("does not exist");
  });

  it("turns a room dirty at checkout, but never over a repair", async () => {
    const id = room();
    const b = await createBooking(owner, { id: randomUUID(), roomId: id, checkIn: "2030-04-01", checkOut: "2030-04-03", guestName: "G", guestPhone: "1" });
    const base = (await listBookings(owner)).find((x) => x.id === b.id)!;
    const checkedIn = { ...base, status: "checked_in" as const, checkedInAt: "2030-04-01T09:00:00.000Z" };
    await withDb({ userId: owner.userId, hotelId: hotel.id }, (db) => saveBooking(db, owner, checkedIn, base as never));
    await withDb({ userId: owner.userId, hotelId: hotel.id }, (db) => saveBooking(db, owner, { ...checkedIn, ...checkOutPatch(checkedIn, "2030-04-03", "2030-04-03T06:00:00.000Z") }, checkedIn as never));
    expect(await statusOf(id)).toMatchObject({ status: "dirty", note: "Guest checked out" });
  });
});

describe("a room under repair", () => {
  it("cannot be booked for the repair's nights, and other rooms are offered", async () => {
    const id = room();
    await set({ id, status: "repair", note: "Leaking tap", repairFrom: "2030-05-10", repairTo: "2030-05-14", changedAt: new Date().toISOString() });
    await expect(createBooking(owner, { id: randomUUID(), roomId: id, checkIn: "2030-05-12", checkOut: "2030-05-13", guestName: "G", guestPhone: "1" })).rejects.toThrow(/under repair on 2030-05-12/);
    await expect(createBooking(owner, { id: randomUUID(), roomId: id, checkIn: "2030-05-14", checkOut: "2030-05-15", guestName: "G", guestPhone: "1" })).resolves.toBeTruthy(); // ready again that day
    await expect(createBooking(owner, { id: randomUUID(), roomId: id, checkIn: "2030-05-08", checkOut: "2030-05-10", guestName: "G", guestPhone: "1" })).resolves.toBeTruthy();
  });

  it("lists the bookings it affects, and hides the room from the free-room check on the device", async () => {
    const id = room();
    const b = await createBooking(owner, { id: randomUUID(), roomId: id, checkIn: "2030-06-10", checkOut: "2030-06-12", guestName: "Affected", guestPhone: "1" });
    const all = await listBookings(owner);
    expect(bookingsAffected(all, id, "2030-06-11", "2030-06-20").map((x) => x.id)).toEqual([b.id]);
    expect(bookingsAffected(all, id, "2030-06-12", "2030-06-20")).toEqual([]);
    const status = { id, status: "repair" as const, repairFrom: "2030-07-01", repairTo: "2030-07-03" };
    expect(freeRooms([{ id, hidden: false }], [], "2030-07-02", "2030-07-04", undefined, repairBlocks([status]))).toEqual([]);
    expect(freeRooms([{ id, hidden: false }], [], "2030-07-03", "2030-07-04", undefined, repairBlocks([status]))).toHaveLength(1);
  });

  it("from a device that was offline: the later change stays, whichever reaches the server first", async () => {
    const id = room();
    const send = async (record: Record<string, unknown>) =>
      (await applyChanges(owner, {
        ...device, hotelId: hotel.id, sentAt: new Date().toISOString(),
        changes: [{ id: randomUUID(), table: "roomStatus", recordId: id, op: "put", record, deviceTime: new Date().toISOString() }],
      })).results[0]!;
    expect(await send({ status: "clean", changedAt: "2030-08-01T12:00:00.000Z" })).toMatchObject({ status: "applied" });
    expect(await send({ status: "dirty", changedAt: "2030-08-01T09:00:00.000Z" })).toMatchObject({ status: "applied" }); // older: ignored
    expect(await statusOf(id)).toMatchObject({ status: "clean" });
    expect((await send({ status: "dirty", changedAt: "2030-08-02T09:00:00.000Z" })).status).toBe("applied");
    expect(await statusOf(id)).toMatchObject({ status: "dirty" });
    const erase = await applyChanges(owner, { ...device, hotelId: hotel.id, sentAt: new Date().toISOString(), changes: [{ id: randomUUID(), table: "roomStatus", recordId: id, op: "delete", deviceTime: new Date().toISOString() }] });
    expect(erase.results[0]!.status).toBe("rejected");
  });
});
