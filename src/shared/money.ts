/**
 * Money, GST and income: one calculation used by rooms, bookings, bills and reports, on the device
 * and on the server, so an offline bill matches the server's.
 *
 * Rules (the tests in tests/money.test.ts repeat each one):
 * - All money is a whole number of paise. No floating point is ever used for money.
 * - Rates are in basis points: 5% is 500, 18% is 1800.
 * - Rounding: every amount worked out from a percentage is rounded to the nearest paisa, with exactly
 *   half going up. It is done once per amount, never on an amount that was already rounded.
 * - GST is worked out on the price before GST. CGST is half the GST, rounded down; SGST is the rest,
 *   so CGST + SGST is always exactly the GST (an odd paisa goes to SGST).
 * - A percentage deduction is taken from the price before GST, never from the GST.
 * - GST is never income: net income = price before GST minus deduction.
 * - A hotel that is not GST registered always has zero GST. Its price is the price.
 */
export type Paise = number;

export type Deduction = { kind: "percent"; bp: number } | { kind: "fixed"; paise: Paise };

export interface PriceInput {
  /** The quoted price of the room for one night, or the amount a bill line is for. */
  pricePaise: Paise;
  /** Whether the quoted price already contains GST (a hotel setting). */
  pricesIncludeGst: boolean;
  /** The GST rate to use, in basis points. Ignored when the hotel is not GST registered. */
  gstRateBp: number;
  gstRegistered: boolean;
  deduction?: Deduction;
}

export interface PriceBreakdown {
  /** The price before GST. */
  basePaise: Paise;
  gstPaise: Paise;
  cgstPaise: Paise;
  sgstPaise: Paise;
  /** What the guest pays: price before GST plus GST. */
  totalPaise: Paise;
  deductionPaise: Paise;
  /** What the hotel keeps: price before GST minus the deduction. GST is not in it. */
  netIncomePaise: Paise;
}

function assertWhole(name: string, value: number, min = 0): void {
  if (!Number.isSafeInteger(value) || value < min) throw new RangeError(`${name} must be a whole number of at least ${min}.`);
}

/** value × bp / 10,000, rounded to the nearest paisa with half going up. Whole numbers only. */
export function percentOf(valuePaise: Paise, bp: number): Paise {
  assertWhole("amount", valuePaise);
  assertWhole("rate", bp);
  const product = BigInt(valuePaise) * BigInt(bp);
  return Number((product * 2n + 10_000n) / 20_000n);
}

export function breakdown(input: PriceInput): PriceBreakdown {
  assertWhole("price", input.pricePaise);
  assertWhole("GST rate", input.gstRateBp);
  const rate = input.gstRegistered ? input.gstRateBp : 0;

  let basePaise = input.pricePaise;
  let gstPaise: Paise;
  if (rate === 0) {
    gstPaise = 0;
  } else if (input.pricesIncludeGst) {
    // price = base + base × rate, so base = price ÷ (1 + rate). The GST is what is left, so the total is the price.
    basePaise = Number((BigInt(input.pricePaise) * 20_000n + BigInt(10_000 + rate)) / (2n * BigInt(10_000 + rate)));
    gstPaise = input.pricePaise - basePaise;
  } else {
    gstPaise = percentOf(basePaise, rate);
  }
  const cgstPaise = Math.floor(gstPaise / 2);
  const sgstPaise = gstPaise - cgstPaise;

  const wanted = input.deduction;
  let deductionPaise = 0;
  if (wanted?.kind === "percent") deductionPaise = percentOf(basePaise, wanted.bp);
  if (wanted?.kind === "fixed") {
    assertWhole("deduction", wanted.paise);
    deductionPaise = wanted.paise;
  }
  deductionPaise = Math.min(deductionPaise, basePaise); // never more than the price

  return {
    basePaise, gstPaise, cgstPaise, sgstPaise,
    totalPaise: basePaise + gstPaise,
    deductionPaise,
    netIncomePaise: basePaise - deductionPaise,
  };
}

// --- the usual GST rate ----------------------------------------------------------------------

/**
 * The usual GST on a room per night: 5% up to and including ₹7,500, 18% above. The owner types the rate of each room, so
 * this only fills in the form and warns on a bill. It never sets or changes a rate by itself.
 */
export const USUAL_GST = { thresholdPaise: 750_000, belowBp: 500, aboveBp: 1800 } as const;

/** The rate to suggest for a room's price per night. The owner may type another. */
export function usualGstRateBp(pricePaise: Paise): number {
  assertWhole("price", pricePaise);
  return pricePaise <= USUAL_GST.thresholdPaise ? USUAL_GST.belowBp : USUAL_GST.aboveBp;
}

export const rupees = (paise: Paise): string =>
  `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

/** "1,250.50" → 125050 paise. Whole paise only, no floating point. NaN-safe: returns null if it is not money. */
export function parseRupees(text: string): Paise | null {
  const match = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(text.replace(/[,\s₹]/g, ""));
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0") || 0);
}

/** "12.5" → 1250 basis points. Up to two decimals. */
export function parsePercentBp(text: string): number | null {
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(text.trim().replace(/%$/, ""));
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0") || 0);
}
