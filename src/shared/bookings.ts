import { z } from "zod";
import { breakdown, type Paise } from "./money";
import { deductionPaise, type RoomRecord } from "./rooms";
import { FOREIGN_KEYS, type ForeignKey } from "./foreign-guest";
import type { Day } from "./offline";

export const BOOKING_STATUSES = ["booked", "checked_in", "checked_out", "cancelled", "no_show"] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

/** Cancelled and no-show bookings free the room. The others hold it. */
export const holdsRoom = (status: BookingStatus): boolean => status !== "cancelled" && status !== "no_show";

/**
 * Whether the booking holds the room on the night `date`. Cancelled and no-show bookings hold nothing. A guest who checked out
 * keeps the nights they stayed, but a night that is the day of checkout or later (a guest who arrived and left on the same day)
 * is still paid for and no longer holds the room, so the room can be booked again that night. The day of checkout is read in
 * the hotel's own time zone; without one, the night stays held.
 */
export function nightHolds(b: { status: BookingStatus; checkedOutAt?: string | null }, date: string, timeZone?: string): boolean {
  if (!holdsRoom(b.status)) return false;
  if (b.status === "checked_out" && b.checkedOutAt && timeZone) {
    const left = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(b.checkedOutAt));
    if (date >= left) return false;
  }
  return true;
}

export const MAX_STAY_NIGHTS = 366;
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const paise = z.number().int().min(0).max(1_000_000_000);
const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

export const nightSchema = z.object({
  date: day,
  roomId: uuid,
  /** What was charged for this night, as entered: before GST or including it, as `pricesIncludeGst` says. */
  pricePaise: paise,
  /** The room's listed price on the day it was booked, so a changed charge still shows the list price. */
  listedPricePaise: paise,
  pricesIncludeGst: z.boolean(),
  gstRegistered: z.boolean(),
  gstRateBp: z.number().int().min(0).max(10_000),
  deductions: z
    .array(z.object({ name: z.string().min(1).max(60), kind: z.enum(["percent", "fixed"]), value: paise, paise }))
    .max(20),
});
export type NightRecord = z.infer<typeof nightSchema>;

/** An extra on the stay, such as a late checkout or an unused night kept as a charge. Priced and taxed as saved. */
export const chargeSchema = z.object({
  id: uuid,
  name: z.string().trim().min(1).max(80),
  pricePaise: paise,
  pricesIncludeGst: z.boolean(),
  gstRegistered: z.boolean(),
  gstRateBp: z.number().int().min(0).max(10_000),
});
export type ChargeRecord = z.infer<typeof chargeSchema>;

/** What a booking is, on a device and on the wire. The nights carry the room and the saved prices. */
export const bookingSchema = z.object({
  id: uuid,
  status: z.enum(BOOKING_STATUSES),
  guestName: z.string().trim().min(1, "Enter the guest's name.").max(120),
  guestPhone: z.string().trim().min(1, "Enter the guest's phone number.").max(30),
  guestAddress: z.string().trim().max(300).default(""),
  checkIn: day,
  checkOut: day,
  nights: z.array(nightSchema).min(1).max(MAX_STAY_NIGHTS),
  /** The people on the booking. Optional for bookings made before guests were kept as records. */
  guests: z.array(z.object({ guestId: uuid, main: z.boolean() })).min(1).max(20).optional(),
  /** When the guest really arrived and left, as the device recorded it. */
  checkedInAt: z.iso.datetime().nullable().optional(),
  checkedOutAt: z.iso.datetime().nullable().optional(),
  charges: z.array(chargeSchema).max(50).optional(),
  /** Why it was cancelled or marked a no-show. */
  cancelReason: z.string().trim().max(200).optional(),
});
export type BookingData = z.infer<typeof bookingSchema>;

/** What is wrong with a booking's guest list, or nothing: one main guest, nobody twice. */
export function checkGuests(guests: BookingGuestLink[] | undefined): string | null {
  if (!guests) return null;
  if (new Set(guests.map((g) => g.guestId)).size !== guests.length) return "A guest is on this booking twice.";
  if (guests.filter((g) => g.main).length !== 1) return "Choose one main guest. The main guest is on the bill.";
  return null;
}

export type BookingGuestLink = { guestId: string; main: boolean };

/** A person who stays. Kept in the hotel, so a returning guest's details can be reused there. */
export const guestSchema = z.object({
  id: uuid,
  name: z.string().trim().min(1, "Enter the guest's name.").max(120),
  phone: z.string().trim().min(1, "Enter the guest's phone number.").max(30),
  address: z.string().trim().max(300).default(""),
  /** "Indian" unless said otherwise. A foreign guest also needs the passport and visa details of Form C. */
  nationality: z.string().trim().min(1).max(60).default("Indian"),
  /** The ID the guest showed: its type (and for "other" its name) and, when typed now, its number. The number is only ever sent to the server, which keeps it encrypted: it is not in a snapshot. */
  idType: z.enum(["", "aadhaar", "driving_licence", "passport", "other"]).default(""),
  idTypeOther: z.string().trim().max(40).default(""),
  idNumber: z.string().trim().max(40).optional(),
  ...Object.fromEntries(FOREIGN_KEYS.map((k) => [k, z.string().trim().max(300).default("")])) as Record<ForeignKey, z.ZodDefault<z.ZodString>>,
});
export type GuestData = z.infer<typeof guestSchema>;
export interface GuestRecord extends GuestData {
  hotelId: string;
  updatedAt: string;
  /** How many ID photos are saved. The photos themselves never travel with the list. */
  idPhotos?: number;
  /** How many ID photos were erased by the retention rules. The guest and bookings stay. */
  idPhotosErased?: number;
  /** The last 4 characters of the saved ID number, for showing it masked. Empty when there is none. */
  idLast4?: string;
}

/** Guests of this hotel matching what was typed: part of the name, or digits of the phone. */
export function findGuests<G extends Pick<GuestData, "name" | "phone">>(guests: G[], query: string, limit = 8): G[] {
  const text = query.trim().toLowerCase();
  if (text.length < 2) return [];
  const digits = text.replace(/\D/g, "");
  return guests
    .filter((g) => g.name.toLowerCase().includes(text) || (digits.length >= 3 && g.phone.replace(/\D/g, "").includes(digits)))
    .slice(0, limit);
}

export interface BookingRecord extends BookingData {
  hotelId: string;
  updatedAt: string;
  /** The guest's signature is saved for this booking. Set by the server when the list is read; the picture never travels with it. */
  signed?: boolean;
}

export function addDays(value: Day, days: number): Day {
  const [y, m, d] = value.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** The nights of a stay: check-in day up to, but not including, checkout day. */
export function nightsBetween(checkIn: Day, checkOut: Day): Day[] {
  const out: Day[] = [];
  for (let d = checkIn; d < checkOut && out.length <= MAX_STAY_NIGHTS; d = addDays(d, 1)) out.push(d);
  return out;
}

/** A valid real calendar date, such as 2027-02-28 but not 2027-02-30. */
export const isRealDay = (value: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(value) && addDays(value, 0) === value;

/** Says what is wrong with a booking's dates and nights, or nothing. */
export function checkShape(b: Pick<BookingData, "checkIn" | "checkOut" | "nights">): string | null {
  if (!isRealDay(b.checkIn) || !isRealDay(b.checkOut)) return "Enter real check-in and checkout dates.";
  if (b.checkOut <= b.checkIn) return "Checkout must be after check-in.";
  const wanted = nightsBetween(b.checkIn, b.checkOut);
  if (wanted.length > MAX_STAY_NIGHTS) return `A stay can be at most ${MAX_STAY_NIGHTS} nights.`;
  const have = b.nights.map((n) => n.date).sort();
  if (have.length !== wanted.length || have.some((d, i) => d !== wanted[i])) return "The nights do not match the check-in and checkout dates.";
  return null;
}

export interface PricingSettings {
  gstRegistered: boolean;
  pricesIncludeGst: boolean;
}

/**
 * The nights of a new stay in one room, with the room's price, GST rate and deductions of each night
 * saved. `chargedPaise` is a price agreed for this booking only; the listed price is kept beside it.
 * Later changes to the room never touch a booking made from this.
 */
export function buildNights(args: {
  room: Pick<RoomRecord, "id" | "pricePaise" | "deductions" | "gstRateBp">;
  settings: PricingSettings;
  checkIn: Day;
  checkOut: Day;
  chargedPaise?: Paise;
}): NightRecord[] {
  return buildNightsFor({ ...args, dates: nightsBetween(args.checkIn, args.checkOut) });
}

/** The same for any list of dates, such as the nights added to a stay that was made longer. */
export function buildNightsFor(args: {
  room: Pick<RoomRecord, "id" | "pricePaise" | "deductions" | "gstRateBp">;
  settings: PricingSettings;
  dates: Day[];
  chargedPaise?: Paise;
}): NightRecord[] {
  const { room, settings } = args;
  const charged = args.chargedPaise ?? room.pricePaise;
  const gstRateBp = room.gstRateBp;
  return args.dates.map((date) => {
    const base = breakdown({ pricePaise: charged, gstRegistered: settings.gstRegistered, pricesIncludeGst: settings.pricesIncludeGst, gstRateBp }).basePaise;
    return {
      date,
      roomId: room.id,
      pricePaise: charged,
      listedPricePaise: room.pricePaise,
      pricesIncludeGst: settings.pricesIncludeGst,
      gstRegistered: settings.gstRegistered,
      gstRateBp,
      deductions: room.deductions.map((d) => ({ name: d.name, kind: d.kind, value: d.value, paise: Math.min(deductionPaise(base, d), base) })),
    };
  });
}

export interface NightTotals {
  basePaise: Paise;
  gstPaise: Paise;
  cgstPaise: Paise;
  sgstPaise: Paise;
  totalPaise: Paise;
  deductionsPaise: Paise;
  netIncomePaise: Paise;
}

export function nightTotals(n: NightRecord): NightTotals {
  const b = breakdown({ pricePaise: n.pricePaise, gstRegistered: n.gstRegistered, pricesIncludeGst: n.pricesIncludeGst, gstRateBp: n.gstRateBp });
  const deductionsPaise = n.deductions.reduce((sum, d) => sum + d.paise, 0);
  return { basePaise: b.basePaise, gstPaise: b.gstPaise, cgstPaise: b.cgstPaise, sgstPaise: b.sgstPaise, totalPaise: b.totalPaise, deductionsPaise, netIncomePaise: b.basePaise - deductionsPaise };
}

const chargeAsNight = (c: ChargeRecord): NightRecord => ({ date: "", roomId: "", listedPricePaise: c.pricePaise, deductions: [], ...c });

/** The whole stay: the sum of its nights, each priced as it was saved. */
export function bookingTotals(nights: NightRecord[], charges: ChargeRecord[] = []): NightTotals {
  const sum: NightTotals = { basePaise: 0, gstPaise: 0, cgstPaise: 0, sgstPaise: 0, totalPaise: 0, deductionsPaise: 0, netIncomePaise: 0 };
  for (const n of [...nights, ...charges.map(chargeAsNight)]) {
    const t = nightTotals(n);
    for (const k of Object.keys(sum) as (keyof NightTotals)[]) sum[k] += t[k];
  }
  return sum;
}

/** The room of the first night, which is where the guest starts. */
export const firstRoomId = (b: Pick<BookingData, "nights">): string =>
  [...b.nights].sort((a, c) => a.date.localeCompare(c.date))[0]!.roomId;

/**
 * Rooms that nobody holds on every night of the stay. Works on the device's own copy, so it also
 * works offline. The booking being edited does not block itself.
 */
export function freeRooms<R extends Pick<RoomRecord, "id" | "hidden">>(
  rooms: R[], bookings: Pick<BookingData, "id" | "status" | "nights" | "checkedOutAt">[], checkIn: Day, checkOut: Day, ignoreBookingId?: string, blocks: RoomBlock[] = [], timeZone?: string,
): R[] {
  const wanted = new Set(nightsBetween(checkIn, checkOut));
  const taken = new Set<string>();
  for (const block of blocks) if (nightsBetween(block.from, block.to).some((d) => wanted.has(d))) taken.add(block.roomId);
  for (const b of bookings) {
    if (b.id === ignoreBookingId || !holdsRoom(b.status)) continue;
    for (const n of b.nights) if (wanted.has(n.date) && nightHolds(b, n.date, timeZone)) taken.add(n.roomId);
  }
  return rooms.filter((r) => !r.hidden && !taken.has(r.id));
}

/**
 * Bookings matching what the person typed: part of the guest's name or phone number, or a room number.
 * Phone numbers match on their digits, so "98765 43210" finds "9876543210".
 */
export function searchBookings<B extends Pick<BookingData, "guestName" | "guestPhone" | "nights">>(
  bookings: B[], roomNumbers: ReadonlyMap<string, string>, query: string,
): B[] {
  const text = query.trim().toLowerCase();
  if (!text) return bookings;
  const digits = text.replace(/\D/g, "");
  return bookings.filter(
    (b) =>
      b.guestName.toLowerCase().includes(text) ||
      (digits.length >= 3 && b.guestPhone.replace(/\D/g, "").includes(digits)) ||
      b.nights.some((n) => (roomNumbers.get(n.roomId) ?? "").toLowerCase() === text),
  );
}

/** The room every night is in, or null when the stay moves between rooms. */
export function singleRoomId(nights: Pick<NightRecord, "roomId">[]): string | null {
  const ids = new Set(nights.map((n) => n.roomId));
  return ids.size === 1 ? [...ids][0]! : null;
}

/**
 * The nights of an edited stay. A night that stays keeps what was saved for it, so changing the dates never
 * reprices the nights already agreed. Nights that are new are priced by `fresh`, which is given the new
 * nights' dates. A different room for the whole stay reprices every night.
 */
export function reshapeNights(
  existing: NightRecord[], checkIn: Day, checkOut: Day, fresh: (dates: Day[]) => NightRecord[], keepSaved = true,
): NightRecord[] {
  const dates = nightsBetween(checkIn, checkOut);
  const saved = new Map(keepSaved ? existing.map((n) => [n.date, n]) : []);
  const added = fresh(dates.filter((d) => !saved.has(d)));
  const addedByDate = new Map(added.map((n) => [n.date, n]));
  return dates.map((d) => saved.get(d) ?? addedByDate.get(d)!);
}

// ------------------------------------------------------------------------------ calendar

/** A stretch of nights when a room cannot be booked, such as repairs (set from #40). */
export interface RoomBlock {
  roomId: string;
  /** First night and the day it ends (not a night), like a stay. */
  from: Day;
  to: Day;
  kind: "repair";
}

export type CalendarState = "free" | "booked" | "checked_in" | "checked_out" | "repair";
export interface CalendarSegment {
  state: CalendarState;
  /** Index of the first day shown, and how many days it covers. */
  start: number;
  length: number;
  bookingId?: string;
  label: string;
  /** A night that is shown as history but no longer holds the room: it can be booked again. Always one night long. */
  released?: boolean;
}
export interface CalendarRow<R> {
  room: R;
  segments: CalendarSegment[];
}

const STATE_OF: Record<BookingStatus, CalendarState | null> = {
  booked: "booked", checked_in: "checked_in", checked_out: "checked_out", cancelled: null, no_show: null,
};
export const STATE_LABEL: Record<CalendarState, string> = {
  free: "Free", booked: "Booked", checked_in: "Checked in", checked_out: "Checked out", repair: "Under repair",
};

/**
 * Rooms as rows and `days` days from `from` as columns. Each booking becomes one segment spanning its
 * nights, cut at the edges of what is shown. Free nights are merged into one segment per run, with
 * `start` telling which day a person chose. Cancelled and no-show bookings do not appear: they freed the room.
 */
export function buildCalendar<R extends Pick<RoomRecord, "id">>(
  rooms: R[],
  bookings: Pick<BookingData, "id" | "status" | "guestName" | "nights" | "checkedOutAt">[],
  blocks: RoomBlock[],
  from: Day,
  days: number,
  timeZone?: string,
): CalendarRow<R>[] {
  const dates = Array.from({ length: days }, (_, i) => addDays(from, i));
  const index = new Map(dates.map((d, i) => [d, i]));
  const byRoom = new Map<string, ({ state: CalendarState; bookingId?: string; label: string; released?: boolean } | undefined)[]>();
  const cellsOf = (roomId: string) => {
    let cells = byRoom.get(roomId);
    if (!cells) byRoom.set(roomId, (cells = new Array(days).fill(undefined)));
    return cells;
  };
  for (const b of bookings) {
    const state = STATE_OF[b.status];
    if (!state) continue;
    for (const n of b.nights) {
      const i = index.get(n.date);
      // The history stays on the calendar, like a past meeting; a night that no longer holds the room is marked, so it can be booked again.
      if (i !== undefined) cellsOf(n.roomId)[i] = { state, bookingId: b.id, label: b.guestName, released: !nightHolds(b, n.date, timeZone) || undefined };
    }
  }
  for (const block of blocks) {
    for (const date of nightsBetween(block.from, block.to)) {
      const i = index.get(date);
      if (i !== undefined) cellsOf(block.roomId)[i] = { state: "repair", label: STATE_LABEL.repair };
    }
  }
  return rooms.map((room) => {
    const cells = byRoom.get(room.id) ?? new Array(days).fill(undefined);
    const segments: CalendarSegment[] = [];
    for (let i = 0; i < days; i++) {
      const cell = cells[i];
      const last = segments[segments.length - 1];
      const same = last && last.start + last.length === i && last.state === (cell?.state ?? "free") && last.bookingId === cell?.bookingId && !last.released && !cell?.released;
      if (same) last.length++;
      else segments.push({ state: cell?.state ?? "free", start: i, length: 1, bookingId: cell?.bookingId, label: cell?.label ?? STATE_LABEL.free, released: cell?.released });
    }
    return { room, segments };
  });
}

// ------------------------------------------------------------------------------ check-in and checkout

const NEXT: Record<BookingStatus, BookingStatus[]> = {
  booked: ["checked_in", "cancelled", "no_show"],
  checked_in: ["checked_out"],
  checked_out: [],
  // A cancellation or no-show can be taken back, which takes the room again if it is still free.
  cancelled: ["booked"],
  no_show: ["booked"],
};
/** Only these status changes are possible. The same status again is not a change. */
export const canTransition = (from: BookingStatus, to: BookingStatus): boolean => from === to || NEXT[from].includes(to);

export interface TodayView<B> {
  arrivals: B[];
  departures: B[];
  staying: B[];
}

/** Who arrives today, who leaves today, and who is in the hotel. */
export function todayView<B extends Pick<BookingData, "status" | "checkIn" | "checkOut">>(bookings: B[], today: Day): TodayView<B> {
  return {
    arrivals: bookings.filter((b) => b.status === "booked" && b.checkIn <= today && b.checkOut > today),
    departures: bookings.filter((b) => b.status === "checked_in" && b.checkOut <= today),
    staying: bookings.filter((b) => b.status === "checked_in" && b.checkOut > today),
  };
}

export type EarlyCharge = "nights-stayed" | "all-nights";

/**
 * Checkout on `today`. If the booking was to run longer, the unused nights are given up, which frees the room, and
 * staff choose whether the guest pays only for the nights stayed or for all the booked nights (each unused night
 * then becomes a charge with the price and GST it had).
 */
export function checkOutPatch(
  booking: Pick<BookingData, "checkIn" | "checkOut" | "nights" | "charges">, today: Day, nowIso: string, early: EarlyCharge = "nights-stayed",
  newId: () => string = () => crypto.randomUUID(),
): Pick<BookingData, "status" | "checkOut" | "nights" | "charges" | "checkedOutAt"> {
  const leaves = today < booking.checkOut && today > booking.checkIn ? today : today <= booking.checkIn ? addDays(booking.checkIn, 1) : booking.checkOut;
  const kept = booking.nights.filter((n) => n.date < leaves);
  const unused = booking.nights.filter((n) => n.date >= leaves);
  const charges = [...(booking.charges ?? [])];
  if (leaves < booking.checkOut && early === "all-nights") {
    for (const n of unused) {
      charges.push({ id: newId(), name: `Unused night ${n.date}`, pricePaise: n.pricePaise, pricesIncludeGst: n.pricesIncludeGst, gstRegistered: n.gstRegistered, gstRateBp: n.gstRateBp });
    }
  }
  return { status: "checked_out", checkOut: leaves, nights: kept, charges, checkedOutAt: nowIso };
}

/** A same-day checkout is not early. */
export const isEarlyCheckout = (booking: Pick<BookingData, "checkOut" | "checkIn">, today: Day): boolean => today < booking.checkOut && today > booking.checkIn;

// ------------------------------------------------------------------------------ extending and moving a stay

interface PricingContext {
  room: Pick<RoomRecord, "id" | "pricePaise" | "deductions" | "gstRateBp">;
  settings: PricingSettings;
  /** A price agreed for the new nights. Without it the room's current price is used. */
  chargedPaise?: Paise;
}

/**
 * The stay with more nights at the end, in `ctx.room`. Earlier nights keep the price they were saved with; the added
 * nights use the room's current price unless staff set another.
 */
export function extendStay(booking: Pick<BookingData, "checkIn" | "checkOut" | "nights">, newCheckOut: Day, ctx: PricingContext): Pick<BookingData, "checkOut" | "nights"> {
  if (newCheckOut <= booking.checkOut) throw new RangeError("The new checkout must be after the current one.");
  const added = buildNightsFor({ ...ctx, dates: nightsBetween(booking.checkOut, newCheckOut) });
  return { checkOut: newCheckOut, nights: [...booking.nights, ...added] };
}

/**
 * The nights from `fromDay` on move to another room and are priced from it. Nights already spent keep their room and price.
 */
export function moveRoom(booking: Pick<BookingData, "checkIn" | "checkOut" | "nights">, fromDay: Day, ctx: PricingContext): Pick<BookingData, "nights"> {
  if (fromDay < booking.checkIn || fromDay >= booking.checkOut) throw new RangeError("Choose a night of the stay.");
  const kept = booking.nights.filter((n) => n.date < fromDay);
  const moved = buildNightsFor({ ...ctx, dates: booking.nights.filter((n) => n.date >= fromDay).map((n) => n.date) });
  return { nights: [...kept, ...moved] };
}

/**
 * What the guest owes for the booking. A cancelled booking or a no-show is only worth what staff chose to keep as a
 * charge; its nights no longer count.
 */
export function totalsOf(b: Pick<BookingData, "status" | "nights" | "charges">): NightTotals {
  return bookingTotals(holdsRoom(b.status) ? b.nights : [], b.charges ?? []);
}

/** A no-show can only be marked after the check-in date has passed. */
export const noShowAllowed = (checkIn: Day, today: Day): boolean => today > checkIn;

/** The change for cancelling, or marking a no-show, with an optional part of the money kept as a charge. */
export function cancelPatch(
  booking: Pick<BookingData, "charges" | "nights">, status: "cancelled" | "no_show", reason: string, keepPaise: Paise,
  newId: () => string = () => crypto.randomUUID(),
): Pick<BookingData, "status" | "cancelReason" | "charges"> {
  const charges = [...(booking.charges ?? [])];
  if (keepPaise > 0) {
    const n = booking.nights[0]!;
    charges.push({
      id: newId(), name: status === "cancelled" ? "Cancellation charge" : "No-show charge", pricePaise: keepPaise,
      pricesIncludeGst: n.pricesIncludeGst, gstRegistered: n.gstRegistered, gstRateBp: n.gstRateBp,
    });
  }
  return { status, cancelReason: reason.trim(), charges };
}
