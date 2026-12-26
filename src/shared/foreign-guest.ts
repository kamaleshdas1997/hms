/**
 * What a hotel records for a foreign guest so that the manager can fill in Form C (the report of a foreign guest's stay
 * that Indian hotels must make). The fields follow the Form C the hotel files online; they must be compared with the
 * current official form before launch, because the Bureau of Immigration changes it from time to time.
 */
export interface ForeignField { key: ForeignKey; label: string; kind: "text" | "date"; required: boolean; max: number }

export const FOREIGN_KEYS = [
  "dateOfBirth", "passportNo", "passportIssueDate", "passportExpiry", "passportIssuePlace",
  "visaNo", "visaType", "visaIssueDate", "visaExpiry", "visaIssuePlace",
  "arrivedIndiaOn", "arrivalPort", "purposeOfVisit", "nextDestination", "addressAbroad",
] as const;
export type ForeignKey = (typeof FOREIGN_KEYS)[number];

export const FOREIGN_FIELDS: ForeignField[] = [
  { key: "dateOfBirth", label: "Date of birth", kind: "date", required: true, max: 10 },
  { key: "addressAbroad", label: "Permanent address abroad", kind: "text", required: true, max: 300 },
  { key: "passportNo", label: "Passport number", kind: "text", required: true, max: 30 },
  { key: "passportIssueDate", label: "Passport issue date", kind: "date", required: true, max: 10 },
  { key: "passportExpiry", label: "Passport expiry date", kind: "date", required: true, max: 10 },
  { key: "passportIssuePlace", label: "Passport place of issue", kind: "text", required: true, max: 80 },
  { key: "visaNo", label: "Visa number", kind: "text", required: true, max: 30 },
  { key: "visaType", label: "Visa type", kind: "text", required: true, max: 40 },
  { key: "visaIssueDate", label: "Visa issue date", kind: "date", required: false, max: 10 },
  { key: "visaExpiry", label: "Visa expiry date", kind: "date", required: true, max: 10 },
  { key: "visaIssuePlace", label: "Visa place of issue", kind: "text", required: false, max: 80 },
  { key: "arrivedIndiaOn", label: "Date of arrival in India", kind: "date", required: true, max: 10 },
  { key: "arrivalPort", label: "Port of arrival in India", kind: "text", required: true, max: 80 },
  { key: "purposeOfVisit", label: "Purpose of visit", kind: "text", required: true, max: 80 },
  { key: "nextDestination", label: "Next destination", kind: "text", required: false, max: 120 },
];

export const FORM_C_NOTICE =
  "This app only collects and exports the details for Form C. It does not file Form C. The manager must file it on the official portal (the Bureau of Immigration's Form C) within the time the rules allow.";

export const isForeign = (nationality: string | undefined): boolean => {
  const n = (nationality ?? "").trim().toLowerCase();
  return n !== "" && n !== "indian" && n !== "india";
};

/** The first thing missing or wrong for a foreign guest, or null when the details are complete. Indian guests need nothing. */
export function foreignProblem(g: { nationality?: string } & Partial<Record<ForeignKey, string>>): string | null {
  if (!isForeign(g.nationality)) return null;
  for (const f of FOREIGN_FIELDS) {
    const value = (g[f.key] ?? "").trim();
    if (!value) { if (f.required) return `Enter the guest's ${f.label.toLowerCase()} (needed for Form C).`; continue; }
    if (f.kind === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(value)) return `${f.label} must be a date.`;
  }
  return null;
}
