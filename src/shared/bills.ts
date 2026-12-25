import { z } from "zod";
import { holdsRoom, bookingTotals, type BookingData, type NightRecord, type NightTotals } from "./bookings";
import { rateOn, type GstBracket, type Paise, type SuggestionRule } from "./money";

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

export const BILL_STATUSES = ["draft", "issued", "void"] as const;
export type BillStatus = (typeof BILL_STATUSES)[number];

/** What a device sends for a bill: the choices, never the amounts, which are always worked out from the booking. */
export const billSchema = z.object({
  id: uuid,
  bookingId: uuid,
  /** GST is charged unless this is turned off. A hotel that is not GST registered never charges it, whatever this says. */
  gstApplied: z.boolean().default(true),
  /** Why GST was taken off. Needed whenever `gstApplied` is false for a GST registered hotel. */
  gstRemovedReason: z.string().trim().max(300).default(""),
});
export type BillData = z.infer<typeof billSchema>;

export interface BillRecord extends BillData {
  hotelId: string;
  updatedAt: string;
  status: BillStatus;
  gstRemovedByName: string;
  gstRemovedAt: string | null;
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
