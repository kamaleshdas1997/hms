import type { Prisma } from "@/generated/prisma/client";
import { recordAudit } from "./audit";
import { assertReady, scopeOf, type Actor } from "./auth";
import { mergeFields, NeedsAttention } from "./conflicts";
import { withDb, type Db } from "./db";
import { AppError, ForbiddenError } from "./errors";
import { getProfile } from "./hotel-profile";
import { listRooms } from "./rooms";
import { markDirtyAfterCheckout } from "./room-status";
import { registerSyncTable } from "./sync";
import {
  bookingSchema, buildNights, canTransition, noShowAllowed, checkGuests, checkShape, holdsRoom, nightsBetween,
  type BookingData, type BookingRecord, type NightRecord,
} from "@/shared/bookings";
import { dayOf as hotelDay, type Day } from "@/shared/offline";
import type { Choice, FieldConflict, SyncChange } from "@/shared/sync";

const dateOf = (value: Day) => new Date(`${value}T00:00:00Z`);
const dayOf = (value: Date): Day => value.toISOString().slice(0, 10);

type BookingRow = Prisma.BookingGetPayload<{ include: { nights: true; guests: true } }>;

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
  const rows = await withDb(scopeOf(actor), (db) =>
    db.booking.findMany({
      where: window ? { checkOut: { gte: dateOf(window.from) }, checkIn: { lte: dateOf(window.to) } } : {},
      // The signatures come in the same query: one row at most each, to tell that there is one.
      include: { nights: true, guests: true, signatures: { where: { deletedAt: null }, select: { id: true }, take: 1 } },
      orderBy: [{ checkIn: "asc" }, { id: "asc" }],
    }),
  );
  return rows.map((r) => ({ ...toBooking(r), hotelId: hotel.id, updatedAt: r.updatedAt.toISOString(), ...(r.signatures.length ? { signed: true } : {}) }));
}

const isClash = (error: unknown) =>
  typeof error === "object" && error !== null &&
  ((error as { code?: string }).code === "P2002" || /booking_nights_one_active_per_room|duplicate key/i.test((error as Error).message ?? ""));

/** Rooms nobody holds on any night of the stay, as the database sees it right now. */
async function freeRoomIds(db: Db, nights: Day[], ignoreBookingId: string): Promise<string[]> {
  const rooms = await db.room.findMany({ where: { hiddenAt: null }, select: { id: true, number: true } });
  const taken = await db.bookingNight.findMany({
    where: { active: true, bookingId: { not: ignoreBookingId }, night: { in: nights.map(dateOf) } },
    select: { roomId: true },
    distinct: ["roomId"],
  });
  const repairs = await db.roomStatus.findMany({ where: { status: "repair" } });
  const busy = new Set([
    ...taken.map((t) => t.roomId),
    ...repairs.filter((r) => r.repairFrom && r.repairTo && nights.some((d) => d >= dayOf(r.repairFrom!) && d < dayOf(r.repairTo!))).map((r) => r.roomId),
  ]);
  return rooms.filter((r) => !busy.has(r.id)).sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true })).map((r) => r.id);
}

/** A room under repair cannot be booked for the nights of the repair. */
async function assertNoRepairs(db: Db, data: BookingData): Promise<void> {
  const repairs = await db.roomStatus.findMany({ where: { status: "repair", roomId: { in: [...new Set(data.nights.map((n) => n.roomId))] } }, include: { room: { select: { number: true } } } });
  for (const r of repairs) {
    const hit = data.nights.find((n) => n.roomId === r.roomId && r.repairFrom && r.repairTo && n.date >= dayOf(r.repairFrom) && n.date < dayOf(r.repairTo));
    if (hit) throw await clashError(db, data, `Room ${r.room.number} is under repair on ${hit.date}.`);
  }
}

/** Refuses with the ways out when a room is already held on one of the nights. */
async function assertRoomsFree(db: Db, data: BookingData): Promise<void> {
  if (!holdsRoom(data.status)) return;
  await assertNoRepairs(db, data);
  const clash = await db.bookingNight.findMany({
    where: { active: true, bookingId: { not: data.id }, OR: data.nights.map((n) => ({ roomId: n.roomId, night: dateOf(n.date) })) },
    include: { room: { select: { number: true } } },
    orderBy: { night: "asc" },
  });
  if (!clash.length) return;
  throw await clashError(db, data, `Room ${clash[0]!.room.number} is already booked on ${dayOf(clash[0]!.night)}.`);
}

async function clashError(db: Db, data: BookingData, message: string): Promise<NeedsAttention> {
  const free = await freeRoomIds(db, data.nights.map((n) => n.date), data.id);
  const rooms = await db.room.findMany({ where: { id: { in: free.slice(0, 8) } }, select: { id: true, number: true } });
  const choices: Choice[] = free.slice(0, 8).map((id) => ({
    label: `Move to room ${rooms.find((r) => r.id === id)!.number}`,
    patch: { nights: data.nights.map((n) => ({ ...n, roomId: id })) },
  }));
  return new NeedsAttention(message, [...choices, { label: "Dismiss" }]);
}

async function assertRoomsExist(db: Db, data: BookingData): Promise<void> {
  const ids = [...new Set(data.nights.map((n) => n.roomId))];
  const found = await db.room.count({ where: { id: { in: ids } } });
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
    await db.bookingNight.createMany({
      data: data.nights.map((n) => ({
        bookingId: data.id, hotelId, night: dateOf(n.date), roomId: n.roomId, active: holdsRoom(data.status),
        pricePaise: n.pricePaise, listedPricePaise: n.listedPricePaise, pricesIncludeGst: n.pricesIncludeGst,
        gstRegistered: n.gstRegistered, gstRateBp: n.gstRateBp, deductions: n.deductions as never,
      })),
    });
  } catch (error) {
    if (isClash(error)) throw new NeedsAttention("The room was taken by another booking at the same moment.", [{ label: "Dismiss" }]);
    throw error;
  }
}

/** Replaces who is on the booking. Needs the guest permission, and every guest must belong to this hotel. */
async function writeGuests(db: Db, actor: Actor, bookingId: string, hotelId: string, guests: NonNullable<BookingData["guests"]>): Promise<void> {
  if (!actor.permissions.has("guest.edit")) throw new ForbiddenError("You need the guest permission to change who is on a booking.");
  const found = await db.guest.count({ where: { id: { in: guests.map((g) => g.guestId) } } });
  if (found !== guests.length) throw new AppError("One of the guests is not in this hotel.");
  await db.bookingGuest.deleteMany({ where: { bookingId } });
  // The main guest goes in first, so the one-main rule is never broken part way.
  await db.bookingGuest.createMany({
    data: [...guests].sort((a, b) => Number(b.main) - Number(a.main)).map((g) => ({ bookingId, guestId: g.guestId, hotelId, isMain: g.main })),
  });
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

  const existing = await db.booking.findUnique({ where: { id: mine.id }, include: { nights: true, guests: true } });
  if (existing && existing.hotelId !== hotel.id) throw new ForbiddenError();

  if (!existing) {
    if (cancelling(mine.status) && !actor.permissions.has("booking.cancel")) throw new ForbiddenError();
    await assertRoomsFree(db, mine);
    const made = await db.booking.createMany({
      skipDuplicates: true, // an id another hotel already holds is skipped, never shown
      data: {
        id: mine.id, hotelId: hotel.id, status: mine.status, guestName: mine.guestName, guestPhone: mine.guestPhone,
        guestAddress: mine.guestAddress, checkIn: dateOf(mine.checkIn), checkOut: dateOf(mine.checkOut),
        checkedInAt: mine.checkedInAt ? new Date(mine.checkedInAt) : null, checkedOutAt: mine.checkedOutAt ? new Date(mine.checkedOutAt) : null,
        charges: (mine.charges ?? []) as never,
      },
    });
    if (made.count !== 1) throw new ForbiddenError();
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
    const changed = await db.booking.updateMany({
      where: { id: mine.id, hotelId: hotel.id },
      data: {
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
      },
    });
    if (changed.count !== 1) throw new ForbiddenError();
  } catch (error) {
    // Putting a cancelled booking back takes its room again, which the database checks.
    if (isClash(error)) throw await clashError(db, final, "The room was taken by another booking at the same moment.");
    throw error;
  }
  if (nightsChanged) {
    await db.bookingNight.deleteMany({ where: { bookingId: mine.id } });
    await insertNights(db, final, hotel.id);
  }
  if ("status" in apply && final.status === "checked_out" && server.status !== "checked_out") {
    // A guest who arrived and left on the same day is still billed that night, but it no longer holds the room.
    const left = final.checkedOutAt ? hotelDay(new Date(final.checkedOutAt), hotel.timeZone) : null;
    if (left) await db.bookingNight.updateMany({ where: { bookingId: mine.id, night: { gte: dateOf(left) } }, data: { active: false } });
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
