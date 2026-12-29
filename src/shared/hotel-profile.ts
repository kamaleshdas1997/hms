import { z } from "zod";

/** States and union territories, as written on a GSTIN's state code list. */
export const STATES = [
  "Andaman and Nicobar Islands", "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chandigarh",
  "Chhattisgarh", "Dadra and Nagar Haveli and Daman and Diu", "Delhi", "Goa", "Gujarat", "Haryana",
  "Himachal Pradesh", "Jammu and Kashmir", "Jharkhand", "Karnataka", "Kerala", "Ladakh", "Lakshadweep",
  "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram", "Nagaland", "Odisha", "Puducherry",
  "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu", "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand",
  "West Bengal",
] as const;

export const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
/**
 * Why a GSTIN is not valid, in words, or null when it is. A GSTIN is 15 characters: 2 digits (state), 5 letters and
 * 4 digits and 1 letter (the PAN), 1 letter or digit, the letter Z, and 1 letter or digit (check character).
 */
export function gstinProblem(value: string): string | null {
  if (GSTIN_PATTERN.test(value)) return null;
  const example = "Example: 29ABCDE1234F1Z5.";
  if (value.length !== 15) return `That is not a valid GSTIN: it has ${value.length} characters and needs 15. ${example}`;
  if (!/^[0-9A-Z]+$/.test(value)) return `That is not a valid GSTIN: use only capital letters and numbers. ${example}`;
  const parts: [RegExp, string][] = [
    [/^[0-9]{2}/, "the first 2 characters must be numbers (the state code)"],
    [/^.{2}[A-Z]{5}/, "characters 3 to 7 must be letters"],
    [/^.{7}[0-9]{4}/, "characters 8 to 11 must be numbers"],
    [/^.{11}[A-Z]/, "character 12 must be a letter"],
    [/^.{12}[1-9A-Z]/, "character 13 must be a letter or a number from 1 to 9"],
    [/^.{13}Z/, "character 14 must be the letter Z"],
  ];
  const broken = parts.find(([pattern]) => !pattern.test(value));
  return `That is not a valid GSTIN: ${broken ? broken[1] : "check each character"}. ${example}`;
}

const TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const blank = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const optional = (max: number, label: string) =>
  z.preprocess(blank, z.string().trim().max(max, `The ${label} is too long.`).optional());

export function isTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

export const hotelProfileSchema = z
  .object({
    name: z.string().trim().min(1, "Enter the hotel name.").max(120, "The hotel name is too long."),
    address: optional(300, "address"),
    state: z.preprocess(blank, z.enum(STATES, "Choose a state from the list.").optional()),
    gstRegistered: z.boolean(),
    gstin: z.preprocess(
      (v) => (typeof v === "string" ? (v.trim() === "" ? undefined : v.trim().toUpperCase()) : v),
      z.string().superRefine((value, context) => {
        const problem = gstinProblem(value);
        if (problem) context.addIssue({ code: "custom", message: problem });
      }).optional(),
    ),
    website: z.preprocess(
      blank,
      z.url({ protocol: /^https?$/, error: "Enter a web address starting with http:// or https://." }).max(200).optional(),
    ),
    contactEmail: z.preprocess(blank, z.email("Enter a valid email address.").max(254).optional()),
    currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Use a 3 letter currency code, like INR."),
    timeZone: z.string().trim().refine(isTimeZone, "Choose a time zone from the list, like Asia/Kolkata."),
    checkInTime: z.string().regex(TIME, "Enter the check-in time as hours and minutes."),
    checkOutTime: z.string().regex(TIME, "Enter the checkout time as hours and minutes."),
    pricesIncludeGst: z.boolean(),
  })
  .superRefine((value, context) => {
    if (value.gstRegistered && !value.gstin) {
      context.addIssue({ code: "custom", path: ["gstin"], message: "Enter the GSTIN, because the hotel is GST registered." });
    }
  });

export type HotelProfile = z.infer<typeof hotelProfileSchema>;

export const DEFAULT_PROFILE = {
  currency: "INR", timeZone: "Asia/Kolkata", checkInTime: "14:00", checkOutTime: "11:00",
  gstRegistered: false, pricesIncludeGst: false,
} as const;
