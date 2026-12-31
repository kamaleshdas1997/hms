import { addDays, freeRooms, nightsBetween, type BookingData, type RoomBlock } from "./bookings";
import type { Day } from "./offline";
import type { RoomRecord, RoomTypeRecord } from "./rooms";

type Held = Pick<BookingData, "id" | "status" | "nights" | "checkedOutAt">;
type RoomLike = Pick<RoomRecord, "id" | "hidden" | "roomTypeId">;
type TypeLike = Pick<RoomTypeRecord, "id" | "name" | "hidden">;

export interface TypeAvailability<R> { typeId: string; name: string; free: R[]; total: number }

/** For the dates asked: how many rooms of each type are free, and which. Types with no rooms are left out. */
export function availabilityByType<R extends RoomLike>(
  rooms: R[], types: TypeLike[], bookings: Held[], checkIn: Day, checkOut: Day, blocks: RoomBlock[] = [], ignoreBookingId?: string, timeZone?: string,
): TypeAvailability<R>[] {
  const free = freeRooms(rooms, bookings, checkIn, checkOut, ignoreBookingId, blocks, timeZone);
  return types
    .filter((t) => !t.hidden)
    .map((t) => ({ typeId: t.id, name: t.name, free: free.filter((r) => r.roomTypeId === t.id), total: rooms.filter((r) => !r.hidden && r.roomTypeId === t.id).length }))
    .filter((t) => t.total > 0);
}

export interface Suggestion { kind: "other-type" | "shorter-stay"; typeId: string; typeName: string; checkIn: Day; checkOut: Day; nights: number }

/**
 * What to offer when no room of the wanted type is free for the whole stay: other types free for all of it, and the
 * wanted type for the longest run of nights from the check-in date (at most 3 offers, best first).
 */
export function suggestAlternatives<R extends RoomLike>(
  rooms: R[], types: TypeLike[], bookings: Held[], wantedTypeId: string, checkIn: Day, checkOut: Day, blocks: RoomBlock[] = [], ignoreBookingId?: string, timeZone?: string,
): Suggestion[] {
  const all = nightsBetween(checkIn, checkOut).length;
  if (all === 0) return [];
  const out: Suggestion[] = [];
  for (const t of availabilityByType(rooms, types, bookings, checkIn, checkOut, blocks, ignoreBookingId, timeZone)) {
    if (t.typeId !== wantedTypeId && t.free.length > 0) out.push({ kind: "other-type", typeId: t.typeId, typeName: t.name, checkIn, checkOut, nights: all });
  }
  const wanted = types.find((t) => t.id === wantedTypeId);
  if (wanted) {
    for (let n = all - 1; n >= 1; n--) {
      const until = addDays(checkIn, n);
      if (availabilityByType(rooms, [wanted], bookings, checkIn, until, blocks, ignoreBookingId, timeZone)[0]?.free.length) {
        out.push({ kind: "shorter-stay", typeId: wanted.id, typeName: wanted.name, checkIn, checkOut: until, nights: n });
        break;
      }
    }
  }
  return out.slice(0, 3);
}

/** A warning for a room that cannot be used as it is on the day the stay starts, or null. Later arrivals are not warned: the room is usually ready by then. */
export function roomWarning(status: "clean" | "dirty" | "repair" | undefined, checkIn: Day, today: Day): string | null {
  if (checkIn > today) return null;
  if (status === "dirty") return "dirty, not cleaned yet";
  if (status === "repair") return "under repair";
  return null;
}
