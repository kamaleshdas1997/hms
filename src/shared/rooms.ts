import { breakdown, percentOf, type Paise, type PriceBreakdown } from "./money";

export interface DeductionRecord {
  id: string;
  name: string;
  kind: "percent" | "fixed";
  /** Basis points for "percent", paise for "fixed". */
  value: number;
}

export interface RoomRecord {
  id: string;
  number: string;
  roomTypeId: string;
  pricePaise: Paise;
  /** The GST rate the owner typed for this room, in basis points: 5% is 500. */
  gstRateBp: number;
  checkInTime: string | null;
  checkOutTime: string | null;
  hidden: boolean;
  deductions: DeductionRecord[];
}

export interface RoomTypeRecord {
  id: string;
  name: string;
  defaultPricePaise: Paise | null;
  hidden: boolean;
}

export const describeDeduction = (d: Pick<DeductionRecord, "kind" | "value">) =>
  d.kind === "percent" ? `${d.value / 100}%` : `₹${(d.value / 100).toLocaleString("en-IN")}`;

export function deductionPaise(basePaise: Paise, d: Pick<DeductionRecord, "kind" | "value">): Paise {
  return d.kind === "percent" ? percentOf(basePaise, d.value) : d.value;
}

export interface Economics {
  price: PriceBreakdown;
  deductions: { id: string; name: string; paise: Paise }[];
  totalDeductionPaise: Paise;
  /** What the room really earns per night: price before GST minus every deduction. GST is not income. */
  netIncomePaise: Paise;
}

/** Price, GST, each deduction and net income for one night. Deductions come off the price before GST. */
export function roomEconomics(
  room: Pick<RoomRecord, "pricePaise" | "deductions" | "gstRateBp">,
  settings: { gstRegistered: boolean; pricesIncludeGst: boolean },
): Economics {
  const price = breakdown({ pricePaise: room.pricePaise, gstRegistered: settings.gstRegistered, pricesIncludeGst: settings.pricesIncludeGst, gstRateBp: room.gstRateBp });
  const deductions = room.deductions.map((d) => ({ id: d.id, name: d.name, paise: deductionPaise(price.basePaise, d) }));
  const totalDeductionPaise = deductions.reduce((sum, d) => sum + d.paise, 0);
  return { price, deductions, totalDeductionPaise, netIncomePaise: price.basePaise - totalDeductionPaise };
}

/** Room numbers typed or pasted as a list, separated by commas, semicolons or new lines. Empty entries are dropped. */
export function parseRoomNumbers(text: string): string[] {
  return text.split(/[,;\r\n]+/).map((n) => n.trim()).filter(Boolean);
}
