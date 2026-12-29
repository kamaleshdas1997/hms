import { addDays, bookingTotals, nightTotals, nightsBetween, type BookingRecord, type NightRecord, type RoomBlock } from "./bookings";
import type { Paise } from "./money";
import type { Day } from "./offline";
import { balance, effect, METHODS, type Method, type PaymentRecord } from "./payments";

export const MAX_REPORT_DAYS = 3 * 366;

export type RangeKind = "day" | "week" | "month" | "year" | "custom";
export interface Range { from: Day; to: Day }

const parts = (day: Day) => day.split("-").map(Number) as [number, number, number];
const pad = (n: number) => String(n).padStart(2, "0");
const lastOfMonth = (y: number, m: number): Day => new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);

/** The first and last day of the period that holds `anchor`. Weeks run Monday to Sunday; the year is the financial year. */
export function rangeFor(kind: Exclude<RangeKind, "custom">, anchor: Day): Range {
  const [y, m] = parts(anchor);
  if (kind === "day") return { from: anchor, to: anchor };
  if (kind === "week") {
    const weekday = (new Date(`${anchor}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday is 0
    const from = addDays(anchor, -weekday);
    return { from, to: addDays(from, 6) };
  }
  if (kind === "month") return { from: `${y}-${pad(m)}-01`, to: lastOfMonth(y, m) };
  const start = m >= 4 ? y : y - 1;
  return { from: `${start}-04-01`, to: `${start + 1}-03-31` };
}

/** Why a period cannot be used, or null. */
export function rangeProblem(range: Range): string | null {
  const real = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && addDays(d, 0) === d;
  if (!real(range.from) || !real(range.to)) return "Choose a first and a last day.";
  if (range.to < range.from) return "The last day cannot be before the first day.";
  if (daysIn(range) > MAX_REPORT_DAYS) return "Choose a period of up to 3 years.";
  return null;
}

export const daysIn = (r: Range): number => Math.round((Date.parse(`${r.to}T00:00:00Z`) - Date.parse(`${r.from}T00:00:00Z`)) / 86_400_000) + 1;
const inRange = (day: Day, r: Range) => day >= r.from && day <= r.to;

export interface ReportInput {
  range: Range;
  bookings: Pick<BookingRecord, "id" | "status" | "guestName" | "checkIn" | "checkOut" | "nights" | "charges">[];
  payments: Pick<PaymentRecord, "id" | "bookingId" | "kind" | "amountPaise" | "method" | "paidOn" | "reversesId">[];
  rooms: { id: string; number: string; roomTypeId: string; hidden: boolean }[];
  roomTypes: { id: string; name: string }[];
  /** Nights a room is under repair, which cannot be sold. */
  blocks?: RoomBlock[];
  /** Guest names for bookings that have money in the period but are not in `bookings`. */
  names?: Record<string, string>;
}

/** One money entry of the period, for the list behind "money received". */
export interface ReceivedLine {
  id: string; bookingId: string; guestName: string; kind: string; method: Method; paidOn: Day;
  /** What it did to the money received: negative for a refund. */
  effectPaise: Paise;
}

export interface Money { revenuePaise: Paise; deductionsPaise: Paise; netIncomePaise: Paise; gstPaise: Paise }
export interface RoomLine extends Money { roomId: string; number: string; typeId: string; typeName: string; nights: number }
export interface TypeLine extends Money { typeId: string; typeName: string; nights: number }
export interface BookingLine extends Money {
  id: string; guestName: string; checkIn: Day; checkOut: Day; status: string; nights: number;
  /** What the guest still owes on the whole booking, for the dues figure. */
  duePaise: Paise;
}
export interface ReportData extends Money {
  range: Range;
  days: number;
  nightsStayed: number;
  nightsAvailable: number;
  /** Occupancy in basis points (10,000 is full), or null when no nights could be sold. */
  occupancyBp: number | null;
  bookedNotStayedPaise: Paise;
  received: { totalPaise: Paise; byMethod: Record<Method, Paise>; entries: number; lines: ReceivedLine[] };
  dues: { totalPaise: Paise; bookings: { bookingId: string; guestName: string; duePaise: Paise }[] };
  byRoom: RoomLine[];
  byType: TypeLine[];
  /** The bookings behind the figures, each with what it adds. */
  bookings: BookingLine[];
}

const STAYED = new Set(["checked_in", "checked_out"]);
const zero = (): Money => ({ revenuePaise: 0, deductionsPaise: 0, netIncomePaise: 0, gstPaise: 0 });
const add = (a: Money, b: Money) => { a.revenuePaise += b.revenuePaise; a.deductionsPaise += b.deductionsPaise; a.netIncomePaise += b.netIncomePaise; a.gstPaise += b.gstPaise; };
const moneyOf = (n: NightRecord): Money => {
  const t = nightTotals(n);
  return { revenuePaise: t.basePaise, deductionsPaise: t.deductionsPaise, netIncomePaise: t.netIncomePaise, gstPaise: t.gstPaise };
};

/** The day an extra charge belongs to: checkout, or check-in when the booking did not go ahead. */
const chargeDay = (b: Pick<ReportInput["bookings"][number], "status" | "checkIn" | "checkOut">): Day =>
  b.status === "cancelled" || b.status === "no_show" ? b.checkIn : b.checkOut;

/** Every figure of a period, worked out from the saved bookings and money entries. See docs/reports.md. */
export function buildReport(input: ReportInput): ReportData {
  const { range } = input;
  const rooms = new Map(input.rooms.map((r) => [r.id, r]));
  const types = new Map(input.roomTypes.map((t) => [t.id, t.name]));
  const total = zero();
  const byRoom = new Map<string, RoomLine>();
  const lines: BookingLine[] = [];
  let nightsStayed = 0;
  let bookedNotStayedPaise = 0;

  const entriesByBooking = new Map<string, typeof input.payments>();
  for (const p of input.payments) entriesByBooking.set(p.bookingId, [...(entriesByBooking.get(p.bookingId) ?? []), p]);
  const dues: ReportData["dues"] = { totalPaise: 0, bookings: [] };

  for (const b of input.bookings) {
    const mine = zero();
    let stayed = 0;
    for (const n of b.nights) {
      if (!inRange(n.date, range)) continue;
      if (b.status === "booked") { bookedNotStayedPaise += moneyOf(n).revenuePaise; continue; }
      if (!STAYED.has(b.status)) continue;
      const m = moneyOf(n);
      add(mine, m);
      stayed++;
      const room = rooms.get(n.roomId);
      const line = byRoom.get(n.roomId) ?? { ...zero(), roomId: n.roomId, number: room?.number ?? "?", typeId: room?.roomTypeId ?? "", typeName: types.get(room?.roomTypeId ?? "") ?? "", nights: 0 };
      add(line, m);
      line.nights++;
      byRoom.set(n.roomId, line);
    }
    // Extra charges are revenue of their own day. They are in no room.
    if (inRange(chargeDay(b), range)) {
      for (const c of b.charges ?? []) {
        const t = bookingTotals([], [c]);
        add(mine, { revenuePaise: t.basePaise, deductionsPaise: 0, netIncomePaise: t.basePaise, gstPaise: t.gstPaise });
      }
    }
    nightsStayed += stayed;
    add(total, mine);

    // Dues: bookings with a night in the period that were stayed in, or kept a charge.
    const touches = b.nights.some((n) => inRange(n.date, range)) || ((b.charges?.length ?? 0) > 0 && inRange(chargeDay(b), range));
    let duePaise = 0;
    if (touches && (STAYED.has(b.status) || (b.charges?.length ?? 0) > 0)) {
      const whole = STAYED.has(b.status) ? bookingTotals(b.nights, b.charges ?? []) : bookingTotals([], b.charges ?? []);
      duePaise = Math.max(0, balance(whole.totalPaise, entriesByBooking.get(b.id) ?? []).duePaise);
      if (duePaise > 0) { dues.totalPaise += duePaise; dues.bookings.push({ bookingId: b.id, guestName: b.guestName, duePaise }); }
    }
    if (mine.revenuePaise || mine.deductionsPaise || stayed || duePaise) {
      lines.push({ ...mine, id: b.id, guestName: b.guestName, checkIn: b.checkIn, checkOut: b.checkOut, status: b.status, nights: stayed, duePaise });
    }
  }

  // Money received, by the day it was paid.
  const all = input.payments;
  const nameOf = (id: string) => input.bookings.find((b) => b.id === id)?.guestName ?? input.names?.[id] ?? "";
  const received: ReportData["received"] = { totalPaise: 0, byMethod: Object.fromEntries(METHODS.map((m) => [m, 0])) as Record<Method, Paise>, entries: 0, lines: [] };
  for (const p of all) {
    if (!inRange(p.paidOn, range)) continue;
    const e = effect(p, all);
    received.totalPaise += e;
    received.byMethod[p.method as Method] += e;
    received.entries++;
    received.lines.push({ id: p.id, bookingId: p.bookingId, guestName: nameOf(p.bookingId), kind: p.kind, method: p.method as Method, paidOn: p.paidOn, effectPaise: e });
  }

  // Nights that could have been sold.
  const active = input.rooms.filter((r) => !r.hidden);
  const days = daysIn(range);
  let repairNights = 0;
  for (const block of input.blocks ?? []) {
    if (!active.some((r) => r.id === block.roomId)) continue;
    repairNights += nightsBetween(block.from, block.to).filter((d) => inRange(d, range)).length;
  }
  const nightsAvailable = Math.max(0, active.length * days - repairNights);

  const byType = new Map<string, TypeLine>();
  for (const r of byRoom.values()) {
    const line = byType.get(r.typeId) ?? { ...zero(), typeId: r.typeId, typeName: r.typeName, nights: 0 };
    add(line, r);
    line.nights += r.nights;
    byType.set(r.typeId, line);
  }
  const byNumber = (a: { number: string }, b: { number: string }) => a.number.localeCompare(b.number, undefined, { numeric: true });
  received.lines.sort((a, b) => a.paidOn.localeCompare(b.paidOn) || a.id.localeCompare(b.id));
  return {
    ...total, range, days, nightsStayed, nightsAvailable,
    occupancyBp: nightsAvailable > 0 ? Math.round((nightsStayed * 10_000) / nightsAvailable) : null,
    bookedNotStayedPaise, received, dues,
    byRoom: [...byRoom.values()].sort(byNumber),
    byType: [...byType.values()].sort((a, b) => a.typeName.localeCompare(b.typeName)),
    bookings: lines.sort((a, b) => a.checkIn.localeCompare(b.checkIn) || a.guestName.localeCompare(b.guestName)),
  };
}

/**
 * What a manager sees of a period: how full the hotel was, what was collected and what is still owed, and the stays, with
 * no revenue, deductions, income, GST, expenses or profit. The server builds this and sends only this to a manager, so
 * the missing figures are never on their device.
 */
export interface LimitedReport {
  range: Range;
  days: number;
  nightsStayed: number;
  nightsAvailable: number;
  occupancyBp: number | null;
  received: { totalPaise: Paise; byMethod: Record<Method, Paise>; entries: number };
  dues: { totalPaise: Paise; bookings: { bookingId: string; guestName: string; duePaise: Paise }[] };
  /** Nights stayed in each room type, without money. */
  byType: { typeId: string; typeName: string; nights: number }[];
  /** The stays of the period, without money except what is still owed on each. */
  bookings: { id: string; guestName: string; checkIn: Day; checkOut: Day; status: string; nights: number; duePaise: Paise }[];
}

export function limitReport(report: ReportData): LimitedReport {
  return {
    range: report.range, days: report.days, nightsStayed: report.nightsStayed, nightsAvailable: report.nightsAvailable, occupancyBp: report.occupancyBp,
    received: { totalPaise: report.received.totalPaise, byMethod: report.received.byMethod, entries: report.received.entries },
    dues: report.dues,
    byType: report.byType.map((t) => ({ typeId: t.typeId, typeName: t.typeName, nights: t.nights })),
    bookings: report.bookings.map((b) => ({ id: b.id, guestName: b.guestName, checkIn: b.checkIn, checkOut: b.checkOut, status: b.status, nights: b.nights, duePaise: b.duePaise })),
  };
}
