import { z } from "zod";
import { holdsRoom, bookingTotals, type BookingData, type NightRecord, type NightTotals } from "./bookings";
import { rateOn, type GstBracket, type Paise, type SuggestionRule } from "./money";

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

export const BILL_STATUSES = ["draft", "issued", "void", "cancelled"] as const;
export type BillStatus = (typeof BILL_STATUSES)[number];

/** The SAC (service accounting code) for hotel accommodation. */
export const HOTEL_SAC = "996311";

/** What a device adds when it issues a bill: the number it took from its own series and what the bill said. */
export const issueSchema = z.object({
  number: z.string().min(1).max(16),
  series: z.string().min(1).max(3),
  fy: z.string().length(4),
  seq: z.number().int().min(1).max(999_999),
  issuedAt: z.iso.datetime(),
  snapshot: z.record(z.string(), z.unknown()),
});
export type IssueData = z.infer<typeof issueSchema>;

/** What a device sends for a bill: the choices, never the amounts, which are always worked out from the booking. */
export const billSchema = z.object({
  id: uuid,
  bookingId: uuid,
  /** GST is charged unless this is turned off. A hotel that is not GST registered never charges it, whatever this says. */
  gstApplied: z.boolean().default(true),
  /** Why GST was taken off. Needed whenever `gstApplied` is false for a GST registered hotel. */
  gstRemovedReason: z.string().trim().max(300).default(""),
  /** Present when the device issues the bill. Issuing makes the bill final. */
  issue: issueSchema.optional(),
});
export type BillData = z.infer<typeof billSchema>;

export interface BillRecord extends BillData {
  hotelId: string;
  updatedAt: string;
  status: BillStatus;
  gstRemovedByName: string;
  gstRemovedAt: string | null;
  number?: string | null;
  series?: string | null;
  fy?: string | null;
  seq?: number | null;
  issuedAt?: string | null;
  issuedByName?: string;
  snapshot?: BillSnapshot | null;
  /** Whether the server's own GST check agreed with the issued bill. */
  gstCheck?: "ok" | "differs" | null;
  gstDifference?: { issued: BillTotalsLine; expected: BillTotalsLine } | null;
  issueNote?: string;
}

export interface BillTotalsLine { basePaise: Paise; gstPaise: Paise; cgstPaise: Paise; sgstPaise: Paise; totalPaise: Paise }

/** The bill as it was issued. It is kept whole, so it can be shown and printed later whatever happens to the booking. */
export interface BillSnapshot {
  number: string;
  issuedAt: string;
  hotel: { name: string; address: string; state: string; gstin: string; gstRegistered: boolean; timeZone?: string };
  guest: { name: string; phone: string; address: string };
  stay: { checkIn: string; checkOut: string };
  /** Whether GST is charged on this bill. */
  gstCharged: boolean;
  gstRemoval: { reason: string; byName: string; at: string | null } | null;
  sac: string;
  lines: BillLine[];
  totals: BillTotalsLine;
}

/** Freezes what the bill says at the moment it is issued. */
export function buildBillSnapshot(args: {
  number: string; issuedAt: string;
  hotel: { name: string; address?: string | null; state?: string | null; gstin?: string | null; gstRegistered: boolean; timeZone?: string };
  booking: Pick<BookingData, "guestName" | "guestPhone" | "guestAddress" | "checkIn" | "checkOut" | "status" | "nights" | "charges">;
  bill: Pick<BillRecord, "gstApplied" | "gstRemovedReason" | "gstRemovedByName" | "gstRemovedAt">;
  roomNumber: (roomId: string) => string;
}): BillSnapshot {
  const { hotel, booking, bill } = args;
  const charge = chargesGst(hotel.gstRegistered, bill);
  const t = billTotals(booking, charge);
  return {
    number: args.number, issuedAt: args.issuedAt,
    hotel: { name: hotel.name, address: hotel.address ?? "", state: hotel.state ?? "", gstin: hotel.gstRegistered ? hotel.gstin ?? "" : "", gstRegistered: hotel.gstRegistered, ...(hotel.timeZone ? { timeZone: hotel.timeZone } : {}) },
    guest: { name: booking.guestName, phone: booking.guestPhone, address: booking.guestAddress ?? "" },
    stay: { checkIn: booking.checkIn, checkOut: booking.checkOut },
    gstCharged: charge,
    gstRemoval: hotel.gstRegistered && !bill.gstApplied ? { reason: bill.gstRemovedReason, byName: bill.gstRemovedByName, at: bill.gstRemovedAt } : null,
    sac: HOTEL_SAC,
    lines: billLines(booking, charge, args.roomNumber),
    totals: { basePaise: t.basePaise, gstPaise: t.gstPaise, cgstPaise: t.cgstPaise, sgstPaise: t.sgstPaise, totalPaise: t.totalPaise },
  };
}

export const GST_DUTY_REMINDER =
  "Taking GST off this bill does not remove the legal duty to pay it. The hotel may still owe the tax to the government.";

/** Whether this bill charges GST: the hotel must be registered and the box ticked. */
export const chargesGst = (hotelRegistered: boolean, bill: Pick<BillData, "gstApplied">): boolean => hotelRegistered && bill.gstApplied;

/** The words of a refusal, or null when the choice is fine. */
export function gstChoiceProblem(hotelRegistered: boolean, bill: Pick<BillData, "gstApplied" | "gstRemovedReason">, canRemove: boolean): string | null {
  if (!hotelRegistered || bill.gstApplied) return null;
  if (!canRemove) return "You do not have permission to take GST off a bill.";
  if (!bill.gstRemovedReason.trim()) return "Give a reason for taking GST off this bill.";
  return null;
}

type Stay = Pick<BookingData, "status" | "nights" | "charges">;

/** The nights and extras of the stay, with GST switched off for the whole bill when it is not charged. */
function taxed(stay: Stay, charge: boolean) {
  const nights = holdsRoom(stay.status) ? stay.nights : [];
  const off = <T extends { gstRegistered: boolean }>(x: T): T => (charge ? x : { ...x, gstRegistered: false });
  return { nights: nights.map(off), charges: (stay.charges ?? []).map(off) };
}

/** The money on the bill, from the prices and GST rates saved on the booking. */
export function billTotals(stay: Stay, charge: boolean): NightTotals {
  const t = taxed(stay, charge);
  return bookingTotals(t.nights, t.charges);
}

export interface BillLine {
  description: string;
  quantity: number;
  /** Price of one, before GST. */
  unitPaise: Paise;
  basePaise: Paise;
  gstRateBp: number;
  gstPaise: Paise;
  totalPaise: Paise;
}

/** One line per run of nights in the same room at the same price and rate, then one per extra charge. */
export function billLines(stay: Stay, charge: boolean, roomNumber: (roomId: string) => string): BillLine[] {
  const t = taxed(stay, charge);
  const lines: BillLine[] = [];
  const key = (n: NightRecord) => `${n.roomId}|${n.pricePaise}|${n.gstRateBp}|${n.pricesIncludeGst}|${n.gstRegistered}`;
  const sorted = [...t.nights].sort((a, b) => a.date.localeCompare(b.date));
  const groups = new Map<string, NightRecord[]>();
  for (const n of sorted) groups.set(key(n), [...(groups.get(key(n)) ?? []), n]);
  for (const nights of groups.values()) {
    const first = nights[0]!;
    const sum = bookingTotals(nights);
    lines.push({
      description: `Room ${roomNumber(first.roomId)}, ${nights.length === 1 ? first.date : `${nights[0]!.date} to ${nights[nights.length - 1]!.date}`}`,
      quantity: nights.length, unitPaise: Math.round(sum.basePaise / nights.length), basePaise: sum.basePaise,
      gstRateBp: first.gstRegistered ? first.gstRateBp : 0, gstPaise: sum.gstPaise, totalPaise: sum.totalPaise,
    });
  }
  for (const c of t.charges) {
    const sum = bookingTotals([], [c]);
    lines.push({ description: c.name, quantity: 1, unitPaise: sum.basePaise, basePaise: sum.basePaise, gstRateBp: c.gstRegistered ? c.gstRateBp : 0, gstPaise: sum.gstPaise, totalPaise: sum.totalPaise });
  }
  return lines;
}

export interface RateWarning {
  nights: number;
  chargedPaise: Paise;
  currentRateBp: number;
  suggestedRateBp: number;
  bracketName: string;
}

/**
 * Nights charged above the threshold (₹7,500 unless the hotel's rule says otherwise) that carry the lower rate.
 * The bill still uses the rates saved on the booking: this only warns, and says what the higher bracket charges.
 */
export function rateWarnings(stay: Stay, rule: SuggestionRule | undefined, brackets: Pick<GstBracket, "id" | "name" | "rates">[]): RateWarning[] {
  if (!rule || !holdsRoom(stay.status)) return [];
  const above = brackets.find((b) => b.id === rule.aboveBracketId);
  if (!above) return [];
  const found = new Map<string, RateWarning>();
  for (const n of stay.nights) {
    if (!n.gstRegistered || n.pricePaise <= rule.thresholdPaise) continue;
    let suggested: number;
    try { suggested = rateOn(above, n.date); } catch { continue; }
    if (suggested === n.gstRateBp) continue;
    const k = `${n.pricePaise}|${n.gstRateBp}|${suggested}`;
    const prev = found.get(k);
    found.set(k, prev ? { ...prev, nights: prev.nights + 1 } : { nights: 1, chargedPaise: n.pricePaise, currentRateBp: n.gstRateBp, suggestedRateBp: suggested, bracketName: above.name });
  }
  return [...found.values()];
}
