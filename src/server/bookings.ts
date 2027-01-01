import { and, asc, count, eq, gte, inArray, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { recordAudit } from "./audit";
import { assertReady, scopeOf, type Actor } from "./auth";
import { mergeFields, NeedsAttention } from "./conflicts";
import { withDb, type Db } from "./db";
import { AppError, ForbiddenError, pgError } from "./errors";
import { getProfile } from "./hotel-profile";
import { bookingGuests, bookingNights, bookingSignatures, bookings, guests as guestsTable, roomStatus, rooms as roomsTable } from "./schema";
import { listRooms } from "./rooms";
import { markDirtyAfterCheckout } from "./room-status";
import { registerSyncTable } from "./sync";
import {
  bookingSchema, buildNights, canTransition, noShowAllowed, checkGuests, checkShape, holdsRoom, nightsBetween,
  type BookingData, type BookingRecord, type NightRecord,
} from "@/shared/bookings";
import { dayOf as hotelDay, type Day } from "@/shared/offline";
import type { Choice, FieldConflict, SyncChange } from "@/shared/sync";

// The date columns are plain "YYYY-MM-DD" text, so a day needs no conversion.
const dateOf = (value: Day): string => value;
const dayOf = (value: string): Day => value;

export type BookingRow = typeof bookings.$inferSelect & {
  nights: (typeof bookingNights.$inferSelect)[];
  guests: (typeof bookingGuests.$inferSelect)[];
};

/** Bookings with their nights and guests, in three queries however many bookings there are. */
export async function loadBookings(db: Db, where?: SQL): Promise<BookingRow[]> {
  const rows = await db.select().from(bookings).where(where).orderBy(asc(bookings.checkIn), asc(bookings.id));
  if (!rows.length) return [];
  // The nights and guests of the same bookings, found by the same condition in the database: a year of a big hotel is thousands of
  // bookings, and a list of all their ids in the query would be slow to send and to plan.
  const same = db.select({ id: bookings.id }).from(bookings).where(where);
  const nights = await db.select().from(bookingNights).where(inArray(bookingNights.bookingId, same));
  const guests = await db.select().from(bookingGuests).where(inArray(bookingGuests.bookingId, same));
  // Grouped once by booking: a filter for each booking would compare every booking with every night (12,000 x 36,000 for a year of a big hotel).
  const group = <T extends { bookingId: string }>(list: T[]) => {
    const by = new Map<string, T[]>();
    for (const item of list) (by.get(item.bookingId) ?? by.set(item.bookingId, []).get(item.bookingId)!).push(item);
    return by;
  };
  const nightsOf = group(nights);
  const guestsOf = group(guests);
  return rows.map((r) => ({ ...r, nights: nightsOf.get(r.id) ?? [], guests: guestsOf.get(r.id) ?? [] }));
}

export function toBooking(row: BookingRow): BookingData {
  return {
    id: row.id,
    status: row.status as BookingData["status"],
    guestName: row.guestName,
    guestPhone: row.guestPhone,
    guestAddress: row.guestAddress,
    checkIn: dayOf(row.checkIn),
    checkOut: dayOf(row.checkOut),
    nights: row.nights
      .map((n) => ({
        date: dayOf(n.night), roomId: n.roomId, pricePaise: n.pricePaise, listedPricePaise: n.listedPricePaise,
        pricesIncludeGst: n.pricesIncludeGst, gstRegistered: n.gstRegistered, gstRateBp: n.gstRateBp,
        deductions: n.deductions as NightRecord["deductions"],
      }))
      .sort((a, b) => a.date.localeCompare(b.date)),
    checkedInAt: row.checkedInAt?.toISOString() ?? null,
    checkedOutAt: row.checkedOutAt?.toISOString() ?? null,
    charges: row.charges as BookingData["charges"],
    ...(row.cancelReason ? { cancelReason: row.cancelReason } : {}),
    // The main guest first, then the others in a steady order.
    ...(row.guests.length
      ? { guests: row.guests.map((g) => ({ guestId: g.guestId, main: g.isMain })).sort((a, b) => Number(b.main) - Number(a.main) || a.guestId.localeCompare(b.guestId)) }
      : {}),
  };
}

function viewer(actor: Actor) {
  assertReady(actor);
  if (!actor.hotel) throw new AppError("Choose a hotel first.");
  return actor.hotel;
}

/** Bookings that touch the window (default: all), with their nights. */
export async function listBookings(actor: Actor, window?: { from: Day; to: Day }): Promise<BookingRecord[]> {
  const hotel = viewer(actor);
  const { rows, signed } = await withDb(scopeOf(actor), async (db) => {
    const rows = await loadBookings(db, window ? and(gte(bookings.checkOut, dateOf(window.from)), sql`${bookings.checkIn} <= ${dateOf(window.to)}`) : undefined);
    // Which of them have a signature: one query for all.
    const ids = rows.map((r) => r.id);
    const marks = ids.length ? await db.selectDistinct({ bookingId: bookingSignatures.bookingId }).from(bookingSignatures).where(and(inArray(bookingSignatures.bookingId, ids), isNull(bookingSignatures.deletedAt))) : [];
    return { rows, signed: new Set(marks.map((m) => m.bookingId)) };
  });
  return rows.map((r) => ({ ...toBooking(r), hotelId: hotel.id, updatedAt: r.updatedAt.toISOString(), ...(signed.has(r.id) ? { signed: true } : {}) }));
}

const isClash = (error: unknown) => pgError(error)?.code === "23505" || /booking_nights_one_active_per_room|duplicate key/i.test((pgError(error) ?? (error as Error))?.message ?? "");

/** Rooms nobody holds on any night of the stay, as the database sees it right now. */
async function freeRoomIds(db: Db, nights: Day[], ignoreBookingId: string): Promise<string[]> {
  const rooms = await db.select({ id: roomsTable.id, number: roomsTable.number }).from(roomsTable).where(isNull(roomsTable.hiddenAt));
  const taken = await db.selectDistinct({ roomId: bookingNights.roomId }).from(bookingNights)
    .where(and(eq(bookingNights.active, true), ne(bookingNights.bookingId, ignoreBookingId), inArray(bookingNights.night, nights.map(dateOf))));
  const repairs = await db.select().from(roomStatus).where(eq(roomStatus.status, "repair"));
  const busy = new Set([
    ...taken.map((t) => t.roomId),
    ...repairs.filter((r) => r.repairFrom && r.repairTo && nights.some((d) => d >= dayOf(r.repairFrom!) && d < dayOf(r.repairTo!))).map((r) => r.roomId),
  ]);
  return rooms.filter((r) => !busy.has(r.id)).sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true })).map((r) => r.id);
}

/** A room under repair cannot be booked for the nights of the repair. */
async function assertNoRepairs(db: Db, data: BookingData): Promise<void> {
  const repairs = await db.select({ roomId: roomStatus.roomId, repairFrom: roomStatus.repairFrom, repairTo: roomStatus.repairTo, number: roomsTable.number })
    .from(roomStatus).innerJoin(roomsTable, eq(roomsTable.id, roomStatus.roomId))
    .where(and(eq(roomStatus.status, "repair"), inArray(roomStatus.roomId, [...new Set(data.nights.map((n) => n.roomId))])));
  for (const r of repairs) {
    const hit = data.nights.find((n) => n.roomId === r.roomId && r.repairFrom && r.repairTo && n.date >= dayOf(r.repairFrom) && n.date < dayOf(r.repairTo));
    if (hit) throw await clashError(db, data, `Room ${r.number} is under repair on ${hit.date}.`);
  }
}

/** Refuses with the ways out when a room is already held on one of the nights. */
async function assertRoomsFree(db: Db, data: BookingData): Promise<void> {
  if (!holdsRoom(data.status)) return;
  await assertNoRepairs(db, data);
  const clash = await db.select({ night: bookingNights.night, number: roomsTable.number }).from(bookingNights).innerJoin(roomsTable, eq(roomsTable.id, bookingNights.roomId))
    .where(and(eq(bookingNights.active, true), ne(bookingNights.bookingId, data.id), or(...data.nights.map((n) => and(eq(bookingNights.roomId, n.roomId), eq(bookingNights.night, dateOf(n.date)))))))
    .orderBy(asc(bookingNights.night));
  if (!clash.length) return;
  throw await clashError(db, data, `Room ${clash[0]!.number} is already booked on ${dayOf(clash[0]!.night)}.`);
}

async function clashError(db: Db, data: BookingData, message: string): Promise<NeedsAttention> {
  const free = await freeRoomIds(db, data.nights.map((n) => n.date), data.id);
  const rooms = free.length ? await db.select({ id: roomsTable.id, number: roomsTable.number }).from(roomsTable).where(inArray(roomsTable.id, free.slice(0, 8))) : [];
  const choices: Choice[] = free.slice(0, 8).map((id) => ({
    label: `Move to room ${rooms.find((r) => r.id === id)!.number}`,
    patch: { nights: data.nights.map((n) => ({ ...n, roomId: id })) },
  }));
  return new NeedsAttention(message, [...choices, { label: "Dismiss" }]);
}

async function assertRoomsExist(db: Db, data: BookingData): Promise<void> {
  const ids = [...new Set(data.nights.map((n) => n.roomId))];
  const [{ n: found } = { n: 0 }] = await db.select({ n: count() }).from(roomsTable).where(inArray(roomsTable.id, ids));
  if (found !== ids.length) throw new AppError("One of the rooms does not exist in this hotel.");
}

const FIELDS = ["status", "guestName", "guestPhone", "guestAddress", "checkIn", "checkOut", "nights", "guests", "checkedInAt", "checkedOutAt", "charges", "cancelReason"] as const;
/** The fields people edit, with the guest list in a fixed order so that the same people compare equal. */
const pick = (data: Record<string, unknown>) =>
  Object.fromEntries(
    // Nothing recorded yet reads the same whether it is missing, null or an empty list.
    FIELDS.filter((f) => f in data && data[f] !== undefined && data[f] !== null && !(f === "charges" && Array.isArray(data[f]) && (data[f] as unknown[]).length === 0)).map((f) => [
      f,
      f === "guests" && Array.isArray(data[f]) ? [...(data[f] as { guestId: string }[])].sort((a, b) => a.guestId.localeCompare(b.guestId)) : data[f],
    ]),
  );

async function insertNights(db: Db, data: BookingData, hotelId: string): Promise<void> {
  try {
    if (data.nights.length) await db.insert(bookingNights).values(
      data.nights.map((n) => ({
        bookingId: data.id, hotelId, night: dateOf(n.date), roomId: n.roomId, active: holdsRoom(data.status),
        pricePaise: n.pricePaise, listedPricePaise: n.listedPricePaise, pricesIncludeGst: n.pricesIncludeGst,
        gstRegistered: n.gstRegistered, gstRateBp: n.gstRateBp, deductions: n.deductions as never,
      })),
    );
  } catch (error) {
    if (isClash(error)) throw new NeedsAttention("The room was taken by another booking at the same moment.", [{ label: "Dismiss" }]);
    throw error;
  }
}

/** Replaces who is on the booking. Needs the guest permission, and every guest must belong to this hotel. */
async function writeGuests(db: Db, actor: Actor, bookingId: string, hotelId: string, guests: NonNullable<BookingData["guests"]>): Promise<void> {
  if (!actor.permissions.has("guest.edit")) throw new ForbiddenError("You need the guest permission to change who is on a booking.");
  const [{ n: found } = { n: 0 }] = guests.length ? await db.select({ n: count() }).from(guestsTable).where(inArray(guestsTable.id, guests.map((g) => g.guestId))) : [];
  if (found !== guests.length) throw new AppError("One of the guests is not in this hotel.");
  await db.delete(bookingGuests).where(eq(bookingGuests.bookingId, bookingId));
  // The main guest goes in first, so the one-main rule is never broken part way.
  if (guests.length) await db.insert(bookingGuests).values([...guests].sort((a, b) => Number(b.main) - Number(a.main)).map((g) => ({ bookingId, guestId: g.guestId, hotelId, isMain: g.main })));
}

/**
 * Saves a booking made or changed by a person or a device: the one place the booking rules live.
 * A new booking is created with its nights. A changed one is merged field by field (see
 * docs/sync-rules.md). The room rule is checked here for a friendly answer and again by the
 * database's unique index, which is what makes two bookings at the same moment safe.
 */
export async function saveBooking(
  db: Db, actor: Actor, input: unknown, base?: Record<string, unknown>,
): Promise<{ conflicts: FieldConflict[]; created: boolean }> {
  const hotel = viewer(actor);
  const parsed = bookingSchema.safeParse(input);
  if (!parsed.success) throw new AppError(parsed.error.issues[0]?.message ?? "That booking is not valid.");
  const mine = parsed.data;
  const shape = checkShape(mine);
  if (shape) throw new AppError(shape);
  await assertRoomsExist(db, mine);
  const guestProblem = checkGuests(mine.guests);
  if (guestProblem) throw new AppError(guestProblem);
  const cancelling = (s: string) => s === "cancelled" || s === "no_show";

  const [existing] = await loadBookings(db, eq(bookings.id, mine.id));
  if (existing && existing.hotelId !== hotel.id) throw new ForbiddenError();

  if (!existing) {
    if (cancelling(mine.status) && !actor.permissions.has("booking.cancel")) throw new ForbiddenError();
    await assertRoomsFree(db, mine);
    const made = await db.insert(bookings).values({
        id: mine.id, hotelId: hotel.id, status: mine.status, guestName: mine.guestName, guestPhone: mine.guestPhone,
        guestAddress: mine.guestAddress, checkIn: dateOf(mine.checkIn), checkOut: dateOf(mine.checkOut),
        checkedInAt: mine.checkedInAt ? new Date(mine.checkedInAt) : null, checkedOutAt: mine.checkedOutAt ? new Date(mine.checkedOutAt) : null,
        charges: (mine.charges ?? []) as never,
    }).onConflictDoNothing(); // an id that is already taken is skipped, never shown
    if (made.rowCount !== 1) throw new ForbiddenError();
    await insertNights(db, mine, hotel.id);
    if (mine.guests) await writeGuests(db, actor, mine.id, hotel.id, mine.guests);
    await recordAudit(db, { actorId: actor.userId, hotelId: hotel.id, action: "booking.create", entityType: "booking", entityId: mine.id, after: pick(mine) });
    return { conflicts: [], created: true };
  }

  const server = toBooking(existing);
  const { apply, conflicts } = mergeFields(base && pick(base), pick(server), pick(mine));
  const final: BookingData = { ...server, ...(apply as Partial<BookingData>) };
  if (!Object.keys(apply).length) return { conflicts, created: false };
  if ("guests" in apply) {
    const problem = checkGuests(final.guests);
    if (problem) throw new AppError(problem);
  }

  const problem = checkShape(final);
  if (problem) throw new NeedsAttention(`These dates were changed on another device first. ${problem}`, [{ label: "Dismiss" }]);
  if ("status" in apply && cancelling(String(apply.status)) && !actor.permissions.has("booking.cancel")) throw new ForbiddenError();
  if ("status" in apply && cancelling(final.status) && !(final.cancelReason ?? "").trim()) throw new AppError("Give a reason.");
  if ("status" in apply && final.status === "no_show" && !noShowAllowed(final.checkIn, hotelDay(new Date(), hotel.timeZone))) {
    throw new AppError("A no-show can only be marked after the check-in date.");
  }
  if ("status" in apply && !canTransition(server.status, final.status)) {
    throw new NeedsAttention(`This booking is already ${server.status.replace("_", " ")}, so it cannot be changed to ${final.status.replace("_", " ")}.`, [{ label: "Dismiss" }]);
  }

  const nightsChanged = "nights" in apply || "checkIn" in apply || "checkOut" in apply;
  if (nightsChanged || ("status" in apply && holdsRoom(final.status) && !holdsRoom(server.status))) await assertRoomsFree(db, final);

  const scalars = Object.keys(apply).filter((k) => k !== "nights" && k !== "guests");
  try {
    const changed = await db.update(bookings).set({
        ...("status" in apply ? { status: final.status } : {}),
        ...("guestName" in apply ? { guestName: final.guestName } : {}),
        ...("guestPhone" in apply ? { guestPhone: final.guestPhone } : {}),
        ...("guestAddress" in apply ? { guestAddress: final.guestAddress } : {}),
        ...("checkIn" in apply ? { checkIn: dateOf(final.checkIn) } : {}),
        ...("checkOut" in apply ? { checkOut: dateOf(final.checkOut) } : {}),
        ...("checkedInAt" in apply ? { checkedInAt: final.checkedInAt ? new Date(final.checkedInAt) : null } : {}),
        ...("checkedOutAt" in apply ? { checkedOutAt: final.checkedOutAt ? new Date(final.checkedOutAt) : null } : {}),
        ...("cancelReason" in apply ? { cancelReason: final.cancelReason ?? "" } : {}),
        ...("charges" in apply ? { charges: (final.charges ?? []) as never } : {}),
        updatedAt: new Date(),
    }).where(and(eq(bookings.id, mine.id), eq(bookings.hotelId, hotel.id)));
    if (changed.rowCount !== 1) throw new ForbiddenError();
  } catch (error) {
    // Putting a cancelled booking back takes its room again, which the database checks.
    if (isClash(error)) throw await clashError(db, final, "The room was taken by another booking at the same moment.");
    throw error;
  }
  if (nightsChanged) {
    await db.delete(bookingNights).where(eq(bookingNights.bookingId, mine.id));
    await insertNights(db, final, hotel.id);
  }
  if ("status" in apply && final.status === "checked_out" && server.status !== "checked_out") {
    // A guest who arrived and left on the same day is still billed that night, but it no longer holds the room.
    const left = final.checkedOutAt ? hotelDay(new Date(final.checkedOutAt), hotel.timeZone) : null;
    if (left) await db.update(bookingNights).set({ active: false }).where(and(eq(bookingNights.bookingId, mine.id), gte(bookingNights.night, dateOf(left))));
    const last = [...server.nights].sort((a, b) => a.date.localeCompare(b.date)).pop();
    if (last) await markDirtyAfterCheckout(db, actor, last.roomId);
  }
  if ("guests" in apply && final.guests) await writeGuests(db, actor, mine.id, hotel.id, final.guests);
  await recordAudit(db, {
    actorId: actor.userId, hotelId: hotel.id, action: "booking.update", entityType: "booking", entityId: mine.id,
    before: Object.fromEntries(Object.keys(apply).map((k) => [k, (server as Record<string, unknown>)[k]])),
    after: { ...apply, fields: scalars },
  });
  return { conflicts, created: false };
}

registerSyncTable("bookings", {
  permission: "booking.edit",
  async apply(db, actor, change: SyncChange) {
    if (change.op === "delete") throw new AppError("A booking is never erased. Cancel it instead.");
    const { conflicts } = await saveBooking(db, actor, { ...(change.record ?? {}), id: change.recordId }, change.base);
    return { conflicts };
  },
});

// ------------------------------------------------------------------------------ online helpers

/** Books one room for dates, pricing each night from the room and the hotel's settings as they are now. */
export async function createBooking(
  actor: Actor,
  input: { id: string; roomId: string; checkIn: Day; checkOut: Day; guestName: string; guestPhone: string; guestAddress?: string; chargedPaise?: number },
): Promise<BookingData> {
  viewer(actor);
  if (!actor.permissions.has("booking.edit")) throw new ForbiddenError();
  const [rooms, profile] = await Promise.all([listRooms(actor), getProfile(actor)]);
  const room = rooms.find((r) => r.id === input.roomId);
  if (!room) throw new AppError("Choose a room.");
  const data: BookingData = {
    id: input.id, status: "booked", guestName: input.guestName, guestPhone: input.guestPhone, guestAddress: input.guestAddress ?? "",
    checkIn: input.checkIn, checkOut: input.checkOut,
    nights: buildNights({ room, settings: profile, checkIn: input.checkIn, checkOut: input.checkOut, chargedPaise: input.chargedPaise }),
  };
  if (!data.nights.length) throw new AppError("Checkout must be after check-in.");
  await withDb(scopeOf(actor), (db) => saveBooking(db, actor, data));
  return data;
}

export { nightsBetween };
