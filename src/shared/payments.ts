import { z } from "zod";
import type { Paise } from "./money";

export const METHODS = ["cash", "upi", "card"] as const;
export type Method = (typeof METHODS)[number];
export const METHOD_LABEL: Record<Method, string> = { cash: "Cash", upi: "UPI", card: "Card" };

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

/** One line of a booking's money. It is never edited or removed; a mistake is undone by a reversal. */
export const paymentSchema = z.object({
  id: uuid,
  bookingId: uuid,
  kind: z.enum(["payment", "refund", "reversal"]),
  amountPaise: z.number().int().min(1).max(1_000_000_000),
  method: z.enum(METHODS),
  paidOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  note: z.string().trim().max(200).default(""),
  reason: z.string().trim().max(200).default(""),
  reversesId: uuid.nullable().optional(),
  recordedByName: z.string().max(120).default(""),
});
export type PaymentData = z.infer<typeof paymentSchema>;
export interface PaymentRecord extends PaymentData {
  hotelId: string;
  updatedAt: string;
  recordedBy?: string;
  createdAt?: string;
}

export type PaymentStatus = "unpaid" | "partly_paid" | "paid" | "overpaid";
export const STATUS_LABEL: Record<PaymentStatus, string> = {
  unpaid: "Unpaid", partly_paid: "Partly paid", paid: "Paid", overpaid: "Paid in advance (more than the total)",
};

/** What an entry does to the money received: a payment adds, a refund takes away, a reversal undoes its entry. */
export function effect(entry: Pick<PaymentData, "id" | "kind" | "amountPaise" | "reversesId">, all: Pick<PaymentData, "id" | "kind" | "amountPaise" | "reversesId">[]): Paise {
  if (entry.kind === "payment") return entry.amountPaise;
  if (entry.kind === "refund") return -entry.amountPaise;
  const original = all.find((e) => e.id === entry.reversesId);
  return original ? -effect(original, all) : 0;
}

export interface Balance {
  /** Money received, less refunds, with reversals applied. */
  netPaidPaise: Paise;
  /** What is still due. Negative means the guest has paid more than the total. */
  duePaise: Paise;
  status: PaymentStatus;
  /** Money paid beyond the total. */
  advancePaise: Paise;
}

/** Always worked out from the entries, never typed. */
export function balance(totalPaise: Paise, entries: Pick<PaymentData, "id" | "kind" | "amountPaise" | "reversesId">[]): Balance {
  const netPaidPaise = entries.reduce((sum, e) => sum + effect(e, entries), 0);
  const duePaise = totalPaise - netPaidPaise;
  const status: PaymentStatus = netPaidPaise <= 0 ? "unpaid" : duePaise > 0 ? "partly_paid" : duePaise === 0 ? "paid" : "overpaid";
  return { netPaidPaise, duePaise, status, advancePaise: Math.max(0, -duePaise) };
}

/** Whether an entry can still be reversed: not a reversal itself, and not already reversed. */
export const canReverse = (entry: Pick<PaymentData, "id" | "kind">, all: Pick<PaymentData, "reversesId">[]): boolean =>
  entry.kind !== "reversal" && !all.some((e) => e.reversesId === entry.id);
