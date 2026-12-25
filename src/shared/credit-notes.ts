import { z } from "zod";
import type { BillSnapshot } from "./bills";
import { HOTEL_SAC } from "./bills";
import type { Paise } from "./money";

export const CREDIT_NOTE_PREFIX = "CN";
const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

/** What a person asks for. Without an amount, the credit note covers all that is left of the bill. */
export const creditNoteRequestSchema = z.object({
  id: uuid,
  billId: uuid,
  amountPaise: z.number().int().min(1).max(1_000_000_000).optional(),
  reason: z.string().trim().min(3, "Give a reason for the credit note.").max(300),
});
export type CreditNoteRequest = z.infer<typeof creditNoteRequestSchema>;

export interface CreditAmounts { basePaise: Paise; cgstPaise: Paise; sgstPaise: Paise; totalPaise: Paise }

export interface CreditNoteSnapshot {
  number: string;
  issuedAt: string;
  hotel: BillSnapshot["hotel"];
  guest: BillSnapshot["guest"];
  /** The bill this note cancels, in whole or in part. */
  bill: { number: string; issuedAt: string; totalPaise: Paise };
  reason: string;
  gstCharged: boolean;
  sac: string;
  amounts: CreditAmounts;
  /** Whether this note, with the earlier ones, covers the whole bill. */
  coversAll: boolean;
}

export interface CreditNoteRecord {
  id: string;
  hotelId: string;
  updatedAt: string;
  billId: string;
  number: string;
  reason: string;
  basePaise: Paise;
  cgstPaise: Paise;
  sgstPaise: Paise;
  totalPaise: Paise;
  coversAll: boolean;
  issuedAt: string;
  issuedByName: string;
  snapshot: CreditNoteSnapshot;
}

/** What is still to be credited: the bill's total less the notes already made. */
export const creditLeft = (billTotalPaise: Paise, earlier: Pick<CreditAmounts, "totalPaise">[]): Paise =>
  billTotalPaise - earlier.reduce((sum, n) => sum + n.totalPaise, 0);

/**
 * The money of a credit note, with the GST in the same proportion as on the bill. The note that takes the last of the
 * bill takes the last of its GST too, so all the notes together add up to the bill to the paisa.
 * Throws if the amount is more than what is left.
 */
export function splitCredit(
  bill: Pick<CreditAmounts, "totalPaise"> & { gstPaise: Paise }, earlier: CreditAmounts[], amountPaise?: Paise,
): CreditAmounts & { coversAll: boolean } {
  const left = creditLeft(bill.totalPaise, earlier);
  if (left <= 0) throw new RangeError("This bill has already been credited in full.");
  const amount = amountPaise ?? left;
  if (!Number.isInteger(amount) || amount < 1) throw new RangeError("The credit note must be for at least one paisa.");
  if (amount > left) throw new RangeError("A credit note cannot be more than what is left of the bill.");
  const gstLeft = bill.gstPaise - earlier.reduce((sum, n) => sum + n.cgstPaise + n.sgstPaise, 0);
  const gst =
    amount === left
      ? gstLeft
      : Math.min(gstLeft, amount, Number((BigInt(bill.gstPaise) * BigInt(amount) * 2n + BigInt(bill.totalPaise)) / (2n * BigInt(bill.totalPaise))));
  const cgstPaise = Math.floor(gst / 2);
  return { basePaise: amount - gst, cgstPaise, sgstPaise: gst - cgstPaise, totalPaise: amount, coversAll: amount === left };
}

export function buildCreditNoteSnapshot(args: {
  number: string; issuedAt: string; bill: BillSnapshot; reason: string; amounts: CreditAmounts; coversAll: boolean;
}): CreditNoteSnapshot {
  const { bill } = args;
  return {
    number: args.number, issuedAt: args.issuedAt, hotel: bill.hotel, guest: bill.guest,
    bill: { number: bill.number, issuedAt: bill.issuedAt, totalPaise: bill.totals.totalPaise },
    reason: args.reason, gstCharged: bill.gstCharged, sac: HOTEL_SAC, amounts: args.amounts, coversAll: args.coversAll,
  };
}
