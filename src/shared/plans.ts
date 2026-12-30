import { z } from "zod";
import type { Paise } from "./money";

/** What a plan can switch on besides its limits. The codes are checked by the database too. */
export const PLAN_FEATURES = [
  { code: "csv_export", label: "Export reports to Excel" },
  { code: "audit_history", label: "History of changes for the owner" },
] as const;
export type PlanFeature = (typeof PLAN_FEATURES)[number]["code"];

export interface PlanRecord {
  code: string; name: string;
  /** Per month, in paise. Null for a plan that is priced by agreement. */
  pricePaise: Paise | null;
  trialDays: number | null;
  /** Null means no limit. */
  roomLimit: number | null; staffLimit: number | null;
  /** How many months back reports can look. Null means all of it. */
  reportMonths: number | null;
  features: string[];
  /** Days after the plan ends before the hotel becomes read-only. */
  graceDays: number;
}

/** What a hotel gets: its plan, with the agreed price and limits of an Enterprise hotel taking the plan's place. */
export interface Terms {
  planCode: string; planName: string;
  pricePaise: Paise | null; roomLimit: number | null; staffLimit: number | null; reportMonths: number | null;
  features: string[];
  /** True when the hotel has its own price or limits. */
  custom: boolean;
}

export interface Overrides { pricePaise: Paise | null; roomLimit: number | null; staffLimit: number | null; reportMonths: number | null }
export const NO_OVERRIDES: Overrides = { pricePaise: null, roomLimit: null, staffLimit: null, reportMonths: null };

export function termsOf(plan: PlanRecord, o: Overrides = NO_OVERRIDES): Terms {
  return {
    planCode: plan.code, planName: plan.name,
    pricePaise: o.pricePaise ?? plan.pricePaise, roomLimit: o.roomLimit ?? plan.roomLimit,
    staffLimit: o.staffLimit ?? plan.staffLimit, reportMonths: o.reportMonths ?? plan.reportMonths,
    features: plan.features,
    custom: o.pricePaise !== null || o.roomLimit !== null || o.staffLimit !== null || o.reportMonths !== null,
  };
}

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date.");
const limit = z.number().int("Enter a whole number.").min(1, "A limit is at least 1.").max(100_000).nullable();
const price = z.number().int("Enter the price in whole paise.").min(0, "A price cannot be negative.").max(100_000_000_00).nullable();

export const updatePlanSchema = z.object({
  code: z.string().min(1),
  name: z.string().transform((v) => v.trim()).pipe(z.string().min(1, "Enter a name for the plan.").max(40, "The plan name is too long.")),
  pricePaise: price, trialDays: limit, roomLimit: limit, staffLimit: limit, reportMonths: limit,
  features: z.array(z.enum(PLAN_FEATURES.map((f) => f.code) as [string, ...string[]])),
  graceDays: z.number().int("Enter whole days.").min(0, "Grace days cannot be negative.").max(90, "Grace days are at most 90.").default(7),
});
export type UpdatePlan = z.infer<typeof updatePlanSchema>;

export const setHotelPlanSchema = z.object({
  hotelId: z.uuid(),
  planCode: z.string().min(1),
  startsOn: day,
  endsOn: day.nullable(),
  overrides: z.object({ pricePaise: price, roomLimit: limit, staffLimit: limit, reportMonths: limit }).default(NO_OVERRIDES),
  note: z.string().max(300).default(""),
});
export type SetHotelPlan = z.infer<typeof setHotelPlanSchema>;

export const createInvoiceSchema = z.object({
  id: z.uuid(), hotelId: z.uuid(), periodStart: day, periodEnd: day,
  /** Leave out to use the hotel's price for a month; it is copied into the invoice. */
  amountPaise: z.number().int().min(0).max(100_000_000_00).optional(),
});
export const payInvoiceSchema = z.object({ id: z.uuid(), paidOn: day, note: z.string().max(200).default("") });

/** Plans a hotel can be moved to; an Enterprise hotel is the only one that can have its own limits and price. */
export const CUSTOM_TERMS_PLAN = "enterprise";
