import { z } from "zod";
import { gstinProblem } from "./hotel-profile";

export const DEFAULT_APP_NAME = "Hotel management";
/** The largest logo, in bytes, and the picture types that are kept. */
export const MAX_LOGO_BYTES = 150_000;
export const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;

export interface AppSettings {
  name: string; email: string | null; gstin: string | null; address: string | null; phone: string | null;
  /** A small picture as a data URL, or null. */
  logo: string | null;
}

const blank = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const optional = (max: number, label: string) => z.preprocess(blank, z.string().trim().max(max, `The ${label} is too long.`).optional());

export const appSettingsSchema = z.object({
  name: z.string().trim().min(1, "Enter the name of the app.").max(80, "The name is too long (80 letters at most)."),
  email: z.preprocess(blank, z.string().trim().max(120).email("Enter a valid mail address, such as hello@example.com.").optional()),
  gstin: z.preprocess((v) => (typeof v === "string" ? blank(v.trim().toUpperCase()) : v), z.string().optional()).superRefine((v, ctx) => {
    const problem = v ? gstinProblem(v) : null;
    if (problem) ctx.addIssue({ code: "custom", message: problem });
  }),
  address: optional(300, "address"),
  phone: z.preprocess(blank, z.string().trim().regex(/^[0-9+\-() ]{7,20}$/, "Enter a phone number with 7 to 20 digits.").optional()),
});
export type AppSettingsInput = z.infer<typeof appSettingsSchema>;

/** The picture type of the first bytes of a file, or null when it is not a PNG, JPEG or WebP picture. */
export function logoTypeOf(bytes: Uint8Array): (typeof LOGO_TYPES)[number] | null {
  if (bytes.length > 12 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length > 12 && String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF" && String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP") return "image/webp";
  return null;
}
