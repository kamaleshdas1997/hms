import type { Day } from "./offline";

/** GST invoice numbers may be at most 16 characters. Ours are series, financial year and serial: "B-2627-000123". */
export const MAX_NUMBER_LENGTH = 16;
export const MAX_SERIAL = 999_999;
const SHAPE = /^([A-Z]{1,3})-(\d{4})-(\d{6})$/;
/** A device clock further from the last time known to be right than this is flagged. */
export const CLOCK_TOLERANCE_MINUTES = 10;

/** The financial year of a day, April to March: 2026-11-05 and 2027-02-01 are both "2627". */
export function financialYear(day: Day): string {
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7));
  const start = month >= 4 ? year : year - 1;
  return `${String(start % 100).padStart(2, "0")}${String((start + 1) % 100).padStart(2, "0")}`;
}

export function formatBillNumber(series: string, fy: string, seq: number): string {
  if (!/^[A-Z]{1,3}$/.test(series)) throw new RangeError("A bill series is one to three capital letters.");
  if (!/^\d{4}$/.test(fy)) throw new RangeError("A financial year is four digits, like 2627.");
  if (!Number.isInteger(seq) || seq < 1 || seq > MAX_SERIAL) throw new RangeError("This series has used up its serial numbers for the year.");
  const number = `${series}-${fy}-${String(seq).padStart(6, "0")}`;
  if (number.length > MAX_NUMBER_LENGTH) throw new RangeError("A bill number is at most 16 characters.");
  return number;
}

export function parseBillNumber(number: string): { series: string; fy: string; seq: number } | null {
  const m = SHAPE.exec(number);
  return m ? { series: m[1]!, fy: m[2]!, seq: Number(m[3]) } : null;
}

export interface ClockFacts {
  /** The device's time now, in milliseconds. */
  now: number;
  /** The server's time at the last sync, which the device clock cannot be earlier than. */
  lastServerTime?: string | null;
  /** The time of the last bill this device issued, which the next one cannot precede. */
  lastIssuedAt?: string | null;
}

/** Why the device clock looks wrong, or null. A clock set back would put a bill in the wrong financial year and out of order. */
export function clockProblem(facts: ClockFacts): string | null {
  const slack = CLOCK_TOLERANCE_MINUTES * 60_000;
  for (const [label, known] of [["the last time this device talked to the server", facts.lastServerTime], ["the last bill it issued", facts.lastIssuedAt]] as const) {
    if (known && facts.now < new Date(known).getTime() - slack) {
      return `This device's clock is earlier than ${label}. Fix the date and time on the device before issuing a bill, because the bill date decides its number and financial year.`;
    }
  }
  return null;
}
