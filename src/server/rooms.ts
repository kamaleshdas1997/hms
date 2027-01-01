import { randomUUID } from "node:crypto";
import { and, asc, count, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { recordAudit, recordAudits } from "./audit";
import { assertReady, assertWritable, scopeOf, type Actor } from "./auth";
import { withDb, type Db } from "./db";
import { AppError, ForbiddenError } from "./errors";
import { assertRoomsFit } from "./limits";
import { hotels, roomDeductions, roomTypes, rooms as roomsTable } from "./schema";
import { USUAL_GST, usualGstRateBp } from "@/shared/money";
import { roomEconomics, deductionPaise, type DeductionRecord, type RoomRecord, type RoomTypeRecord } from "@/shared/rooms";

const TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const MAX_PRICE = 1_000_000_000;

function editor(actor: Actor) {
  assertWritable(actor);
  if (!actor.hotel || !actor.permissions.has("room.edit")) throw new ForbiddenError();
  return actor.hotel;
}
function viewer(actor: Actor) {
  assertReady(actor);
  if (!actor.hotel) throw new AppError("Choose a hotel first.");
  return actor.hotel;
}

const cleanName = (value: string, what: string, max = 60) => {
  const name = value.replace(/\s+/g, " ").trim();
  if (!name) throw new AppError(`Enter the ${what}.`);
  if (name.length > max) throw new AppError(`The ${what} is too long.`);
  return name;
};
const money = (paise: number, what: string) => {
  if (!Number.isInteger(paise) || paise < 0 || paise > MAX_PRICE) throw new AppError(`Enter a ${what} of 0 or more.`);
  return paise;
};
const time = (value: string | null | undefined, what: string) => {
  if (value === null || value === undefined || value === "") return null;
  if (!TIME.test(value)) throw new AppError(`Enter the ${what} as hours and minutes.`);
  return value;
};

// ------------------------------------------------------------------------------ reading

const toType = (t: { id: string; name: string; defaultPricePaise: number | null; hiddenAt: Date | null }): RoomTypeRecord => ({
  id: t.id, name: t.name, defaultPricePaise: t.defaultPricePaise, hidden: t.hiddenAt !== null,
});

type RoomRow = typeof roomsTable.$inferSelect & { deductions: (typeof roomDeductions.$inferSelect)[] };
const toRoom = (r: RoomRow): RoomRecord => ({
  id: r.id, number: r.number, roomTypeId: r.roomTypeId, pricePaise: r.pricePaise, gstRateBp: r.gstRateBp,
  checkInTime: r.checkInTime, checkOutTime: r.checkOutTime, hidden: r.hiddenAt !== null,
  deductions: r.deductions.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()).map((d) => ({ id: d.id, name: d.name, kind: d.kind as DeductionRecord["kind"], value: d.value })),
});

/** The rooms of the hotel, in room number order (numbers like 2 before 10). */
export async function listRooms(actor: Actor): Promise<RoomRecord[]> {
  viewer(actor);
  const rows = await withDb(scopeOf(actor), (db) => roomsWithDeductions(db), { retry: true });
  return rows.map(toRoom).sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }));
}

/** The rooms with their deductions: two queries, however many rooms there are. */
async function roomsWithDeductions(db: Db, ids?: string[]): Promise<RoomRow[]> {
  if (ids && !ids.length) return [];
  const rooms = await db.select().from(roomsTable).where(ids ? inArray(roomsTable.id, ids) : undefined);
  if (!rooms.length) return [];
  const deductions = await db.select().from(roomDeductions).where(inArray(roomDeductions.roomId, rooms.map((r) => r.id)));
  return rooms.map((r) => ({ ...r, deductions: deductions.filter((d) => d.roomId === r.id) }));
}
async function roomWithDeductions(db: Db, id: string): Promise<RoomRow | undefined> {
  return (await roomsWithDeductions(db, [id]))[0];
}

export async function listRoomTypes(actor: Actor): Promise<RoomTypeRecord[]> {
  viewer(actor);
  const rows = await withDb(scopeOf(actor), (db) => db.select().from(roomTypes).orderBy(asc(roomTypes.createdAt)), { retry: true });
  return rows.map(toType);
}

// --------------------------------------------------------------------------- room types

export async function createRoomType(actor: Actor, input: { name: string; defaultPricePaise?: number | null }): Promise<string> {
  const hotel = editor(actor);
  const name = cleanName(input.name, "name of the room type");
  const price = input.defaultPricePaise == null ? null : money(input.defaultPricePaise, "price");
  return withDb(scopeOf(actor), async (db) => {
    const id = randomUUID();
    await lockHotelRooms(db, hotel.id);
    if ((await db.select({ id: roomTypes.id }).from(roomTypes).where(eq(roomTypes.nameKey, name.toLowerCase())).limit(1))[0]) throw new AppError("There is already a room type with that name.");
    await db.insert(roomTypes).values({ id, hotelId: hotel.id, name, nameKey: name.toLowerCase(), defaultPricePaise: price });
    await recordAudit(db, { actorId: actor.userId, hotelId: hotel.id, action: "room_type.added", entityType: "room_type", entityId: id, after: { name, defaultPricePaise: price } });
    return id;
  });
}

export async function updateRoomType(
  actor: Actor,
  id: string,
  input: { name?: string; defaultPricePaise?: number | null; hidden?: boolean },
): Promise<void> {
  const hotel = editor(actor);
  await withDb(scopeOf(actor), async (db) => {
    await lockHotelRooms(db, hotel.id);
    const [type] = await db.select().from(roomTypes).where(eq(roomTypes.id, id)).limit(1);
    if (!type) throw new AppError("That room type was not found.");
    const data: Partial<typeof roomTypes.$inferInsert> = { updatedAt: new Date() };
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    if (input.name !== undefined) {
      const name = cleanName(input.name, "name of the room type");
      const [clash] = await db.select({ id: roomTypes.id }).from(roomTypes).where(and(eq(roomTypes.nameKey, name.toLowerCase()), ne(roomTypes.id, id))).limit(1);
      if (clash) throw new AppError("There is already a room type with that name.");
      Object.assign(data, { name, nameKey: name.toLowerCase() });
      before.name = type.name;
      after.name = name;
    }
    if (input.defaultPricePaise !== undefined) {
      data.defaultPricePaise = input.defaultPricePaise === null ? null : money(input.defaultPricePaise, "price");
      before.defaultPricePaise = type.defaultPricePaise;
      after.defaultPricePaise = data.defaultPricePaise;
    }
    if (input.hidden !== undefined && input.hidden !== (type.hiddenAt !== null)) {
      if (input.hidden && ((await db.select({ n: count() }).from(roomsTable).where(and(eq(roomsTable.roomTypeId, id), isNull(roomsTable.hiddenAt)))).at(0)?.n ?? 0) > 0) {
        throw new AppError("This type still has rooms. Move them to another type or hide them first.");
      }
      data.hiddenAt = input.hidden ? new Date() : null;
      before.hidden = type.hiddenAt !== null;
      after.hidden = input.hidden;
    }
    await db.update(roomTypes).set(data).where(eq(roomTypes.id, id));
    if (Object.keys(after).length) {
      await recordAudit(db, { actorId: actor.userId, hotelId: hotel.id, action: "room_type.updated", entityType: "room_type", entityId: id, before, after });
    }
  });
}

// --------------------------------------------------------------------------------- rooms

export interface NewRoom {
  number: string;
  roomTypeId: string;
  pricePaise: number;
  /** Basis points: 5% is 500. */
  gstRateBp: number;
  checkInTime?: string | null;
  checkOutTime?: string | null;
}

/** One writer at a time per hotel, so two people cannot take the same number. */
async function lockHotelRooms(db: Db, hotelId: string) {
  await db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"rooms:" + hotelId}, 0))`);
}

const gstRate = (bp: number) => {
  if (!Number.isInteger(bp) || bp < 0 || bp > 10_000) throw new AppError("Enter the GST rate as a percentage from 0 to 100, like 5 or 12.5.");
  return bp;
};

/** The room types that a batch of rooms uses, read once for the whole batch. */
type TypeLookup = Map<string, { name: string; hiddenAt: Date | null }>;
async function typesFor(db: Db, rooms: NewRoom[]): Promise<TypeLookup> {
  const ids = [...new Set(rooms.map((r) => r.roomTypeId))];
  const types = ids.length ? await db.select({ id: roomTypes.id, name: roomTypes.name, hiddenAt: roomTypes.hiddenAt }).from(roomTypes).where(inArray(roomTypes.id, ids)) : [];
  return new Map(types.map((t) => [t.id, t]));
}

function prepareRoom(types: TypeLookup, input: NewRoom, seen: Set<string>) {
  const number = cleanName(input.number, "room number", 12);
  const numberKey = number.toUpperCase();
  if (seen.has(numberKey)) throw new AppError(`Room number ${number} is used twice.`);
  seen.add(numberKey);
  const type = types.get(input.roomTypeId);
  if (!type) throw new AppError("Choose a room type from the list.");
  if (type.hiddenAt) throw new AppError(`The ${type.name} room type is hidden. Show it first, or choose another.`);
  return {
    number, numberKey, roomTypeId: input.roomTypeId, pricePaise: money(input.pricePaise, "price"), gstRateBp: gstRate(input.gstRateBp),
    checkInTime: time(input.checkInTime, "check-in time"), checkOutTime: time(input.checkOutTime, "checkout time"),
  };
}

/** Adds one or many rooms. All are added, or none: one bad row stops them all. */
export async function createRooms(actor: Actor, rooms: NewRoom[]): Promise<string[]> {
  const hotel = editor(actor);
  if (!rooms.length) throw new AppError("There are no rooms to add.");
  if (rooms.length > 500) throw new AppError("Add at most 500 rooms at once.");
  return withDb(scopeOf(actor), async (db) => {
    await lockHotelRooms(db, hotel.id);
    await assertRoomsFit(db, hotel.id, rooms.length);
    const existing = new Set((await db.select({ numberKey: roomsTable.numberKey }).from(roomsTable)).map((r) => r.numberKey));
    const types = await typesFor(db, rooms);
    const seen = new Set<string>();
    const ids: string[] = [];
    const data = [];
    for (const input of rooms) {
      const number = input.number.trim().toUpperCase();
      if (number && existing.has(number)) throw new AppError(`Room number ${input.number.trim()} already exists.`);
      const prepared = prepareRoom(types, input, seen);
      const id = randomUUID();
      ids.push(id);
      data.push({ id, hotelId: hotel.id, ...prepared });
    }
    await db.insert(roomsTable).values(data);
    await recordAudit(db, {
      actorId: actor.userId, hotelId: hotel.id, action: rooms.length === 1 ? "room.added" : "rooms.added", entityType: "room",
      entityId: ids.length === 1 ? ids[0] : undefined,
      after: { count: rooms.length, numbers: data.map((d) => d.number), ...(rooms.length === 1 ? { pricePaise: data[0]!.pricePaise, gstRateBp: data[0]!.gstRateBp } : {}) },
    });
    return ids;
  });
}

export async function updateRoom(
  actor: Actor,
  id: string,
  input: Partial<NewRoom> & { hidden?: boolean },
): Promise<void> {
  const hotel = editor(actor);
  await withDb(scopeOf(actor), async (db) => {
    await lockHotelRooms(db, hotel.id);
    const room = await roomWithDeductions(db, id);
    if (!room) throw new AppError("That room was not found.");
    const data: Partial<typeof roomsTable.$inferInsert> = { updatedAt: new Date() };
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    const set = (key: string, was: unknown, now_: unknown, apply: () => void) => {
      if (was === now_) return;
      before[key] = was;
      after[key] = now_;
      apply();
    };
    if (input.number !== undefined) {
      const number = cleanName(input.number, "room number", 12);
      const [clash] = await db.select({ id: roomsTable.id }).from(roomsTable).where(and(eq(roomsTable.numberKey, number.toUpperCase()), ne(roomsTable.id, id))).limit(1);
      if (clash) throw new AppError(`Room number ${number} already exists.`);
      set("number", room.number, number, () => Object.assign(data, { number, numberKey: number.toUpperCase() }));
    }
    if (input.roomTypeId !== undefined && input.roomTypeId !== room.roomTypeId) {
      const [type] = await db.select().from(roomTypes).where(eq(roomTypes.id, input.roomTypeId)).limit(1);
      if (!type || type.hiddenAt) throw new AppError("Choose a room type that is shown.");
      set("roomTypeId", room.roomTypeId, input.roomTypeId, () => (data.roomTypeId = input.roomTypeId));
    }
    let price = room.pricePaise;
    if (input.pricePaise !== undefined) {
      price = money(input.pricePaise, "price");
      set("pricePaise", room.pricePaise, price, () => (data.pricePaise = price));
    }
    let rate = room.gstRateBp;
    if (input.gstRateBp !== undefined) {
      rate = gstRate(input.gstRateBp);
      set("gstRateBp", room.gstRateBp, rate, () => (data.gstRateBp = rate));
    }
    if (input.checkInTime !== undefined) set("checkInTime", room.checkInTime, time(input.checkInTime, "check-in time"), () => (data.checkInTime = time(input.checkInTime, "check-in time")));
    if (input.checkOutTime !== undefined) set("checkOutTime", room.checkOutTime, time(input.checkOutTime, "checkout time"), () => (data.checkOutTime = time(input.checkOutTime, "checkout time")));
    if (input.hidden !== undefined) set("hidden", room.hiddenAt !== null, input.hidden, () => (data.hiddenAt = input.hidden ? new Date() : null));
    // A new price or GST rate must still leave room for the deductions.
    if (("pricePaise" in after || "gstRateBp" in after) && room.deductions.length) {
      await assertDeductionsFit(db, hotel.id, { pricePaise: price, gstRateBp: rate }, room.deductions as DeductionRecord[]);
    }
    if (!Object.keys(after).length) return;
    await db.update(roomsTable).set(data).where(eq(roomsTable.id, id));
    await recordAudit(db, { actorId: actor.userId, hotelId: hotel.id, action: "room.updated", entityType: "room", entityId: id, before, after });
  });
}

/**
 * Brings the rooms in line with the hotel's details, in a fixed number of queries however many rooms there are:
 *  - when the hotel is GST registered, a room that has no GST rate (0%, from the time it was not) gets the usual rate for its
 *    price, which the owner can still change on the room;
 *  - every room uses the hotel's check-in and checkout times, so any time a room once had of its own is cleared.
 * Bookings already made and bills already issued keep what they saved.
 */
export async function refreshRooms(actor: Actor): Promise<{ rated: number; cleared: number; gstRegistered: boolean }> {
  const hotel = editor(actor);
  return withDb(scopeOf(actor), async (db) => {
    await lockHotelRooms(db, hotel.id);
    const [{ gstRegistered } = { gstRegistered: false }] = await db.select({ gstRegistered: hotels.gstRegistered }).from(hotels).where(eq(hotels.id, hotel.id));
    const now = new Date();
    const unrated = gstRegistered ? await db.select({ id: roomsTable.id, pricePaise: roomsTable.pricePaise }).from(roomsTable).where(eq(roomsTable.gstRateBp, 0)) : [];
    const low = unrated.filter((r) => usualGstRateBp(r.pricePaise) === USUAL_GST.belowBp).map((r) => r.id);
    const high = unrated.filter((r) => usualGstRateBp(r.pricePaise) !== USUAL_GST.belowBp).map((r) => r.id);
    if (low.length) await db.update(roomsTable).set({ gstRateBp: USUAL_GST.belowBp, updatedAt: now }).where(inArray(roomsTable.id, low));
    if (high.length) await db.update(roomsTable).set({ gstRateBp: USUAL_GST.aboveBp, updatedAt: now }).where(inArray(roomsTable.id, high));
    const own = { count: (await db.update(roomsTable).set({ checkInTime: null, checkOutTime: null, updatedAt: now }).where(or(isNotNull(roomsTable.checkInTime), isNotNull(roomsTable.checkOutTime)))).rowCount ?? 0 };
    const rated = unrated.length;
    if (rated || own.count) {
      await recordAudit(db, { actorId: actor.userId, hotelId: hotel.id, action: "room.refreshed", entityType: "hotel", entityId: hotel.id, after: { ratedWithUsualGst: rated, ownTimesCleared: own.count } });
    }
    return { rated, cleared: own.count, gstRegistered };
  });
}

// ---------------------------------------------------------------------------- deductions

type HotelTerms = { gstRegistered: boolean; pricesIncludeGst: boolean };

async function assertDeductionsFit(db: Db, hotelId: string, room: { pricePaise: number; gstRateBp: number }, deductions: DeductionRecord[], known?: HotelTerms) {
  const hotel = known ?? (await db.select({ gstRegistered: hotels.gstRegistered, pricesIncludeGst: hotels.pricesIncludeGst }).from(hotels).where(eq(hotels.id, hotelId)))[0];
  if (!hotel) throw new AppError("This hotel was not found.");
  const economics = roomEconomics({ ...room, deductions }, hotel);
  if (economics.totalDeductionPaise > economics.price.basePaise) {
    throw new AppError("The deductions add up to more than the room's price before GST. Lower them, or raise the price.");
  }
}

const parseDeduction = (input: { name: string; kind: string; value: number }) => {
  const name = cleanName(input.name, "name of the deduction", 40);
  if (input.kind !== "percent" && input.kind !== "fixed") throw new AppError("Choose a percentage or a fixed amount.");
  if (!Number.isInteger(input.value) || input.value <= 0) throw new AppError("Enter an amount above zero.");
  if (input.kind === "percent" && input.value > 10_000) throw new AppError("A percentage is at most 100%.");
  return { name, kind: input.kind, value: input.value };
};

export async function addDeduction(actor: Actor, roomId: string, input: { name: string; kind: string; value: number }): Promise<void> {
  const hotel = editor(actor);
  const parsed = parseDeduction(input);
  await withDb(scopeOf(actor), async (db) => {
    await lockHotelRooms(db, hotel.id);
    const room = await roomWithDeductions(db, roomId);
    if (!room) throw new AppError("That room was not found.");
    const all = [...(room.deductions as DeductionRecord[]), { id: "new", ...parsed } as DeductionRecord];
    await assertDeductionsFit(db, hotel.id, room, all);
    const id = randomUUID();
    await db.insert(roomDeductions).values({ id, hotelId: hotel.id, roomId, ...parsed });
    await recordAudit(db, { actorId: actor.userId, hotelId: hotel.id, action: "room.deduction_added", entityType: "room", entityId: roomId, after: { number: room.number, ...parsed } });
  });
}

export async function removeDeduction(actor: Actor, deductionId: string): Promise<void> {
  const hotel = editor(actor);
  await withDb(scopeOf(actor), async (db) => {
    const [found] = await db.select({ roomId: roomDeductions.roomId, name: roomDeductions.name, kind: roomDeductions.kind, value: roomDeductions.value, number: roomsTable.number })
      .from(roomDeductions).innerJoin(roomsTable, eq(roomsTable.id, roomDeductions.roomId)).where(eq(roomDeductions.id, deductionId)).limit(1);
    if (!found) throw new AppError("That deduction was not found.");
    await db.delete(roomDeductions).where(eq(roomDeductions.id, deductionId));
    await recordAudit(db, { actorId: actor.userId, hotelId: hotel.id, action: "room.deduction_removed", entityType: "room", entityId: found.roomId, before: { number: found.number, name: found.name, kind: found.kind, value: found.value } });
  });
}

/** Copies a room's deductions to other rooms, adding to what they have. All or none. */
export async function copyDeductions(actor: Actor, fromRoomId: string, toRoomIds: string[]): Promise<void> {
  const hotel = editor(actor);
  if (!toRoomIds.length) throw new AppError("Choose the rooms to copy to.");
  await withDb(scopeOf(actor), async (db) => {
    await lockHotelRooms(db, hotel.id);
    const from = await roomWithDeductions(db, fromRoomId);
    if (!from) throw new AppError("That room was not found.");
    if (!from.deductions.length) throw new AppError("This room has no deductions to copy.");
    // All the target rooms and the hotel are read once, and the new rows are written together.
    const targetIds = [...new Set(toRoomIds.filter((x) => x !== fromRoomId))];
    const targets = new Map((await roomsWithDeductions(db, targetIds)).map((r) => [r.id, r]));
    const [hotelTerms] = await db.select({ gstRegistered: hotels.gstRegistered, pricesIncludeGst: hotels.pricesIncludeGst }).from(hotels).where(eq(hotels.id, hotel.id));
    if (!hotelTerms) throw new AppError("This hotel was not found.");
    const rows: { id: string; name: string; kind: string; value: number; hotelId: string; roomId: string }[] = [];
    const entries: Parameters<typeof recordAudits>[1] = [];
    for (const id of targetIds) {
      const to = targets.get(id);
      if (!to) throw new AppError("One of the rooms was not found.");
      const copies = from.deductions.map((d) => ({ id: randomUUID(), name: d.name, kind: d.kind, value: d.value }));
      try {
        await assertDeductionsFit(db, hotel.id, to, [...(to.deductions as DeductionRecord[]), ...(copies as DeductionRecord[])], hotelTerms);
      } catch (error) {
        if (error instanceof AppError) throw new AppError(`Room ${to.number}: ${error.message}`);
        throw error;
      }
      rows.push(...copies.map((c) => ({ ...c, hotelId: hotel.id, roomId: id })));
      entries.push({ actorId: actor.userId, hotelId: hotel.id, action: "room.deductions_copied", entityType: "room", entityId: id, after: { from: from.number, to: to.number, count: copies.length } });
    }
    if (rows.length) await db.insert(roomDeductions).values(rows);
    await recordAudits(db, entries);
  });
}

export { deductionPaise };
