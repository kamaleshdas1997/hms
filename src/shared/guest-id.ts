/** The kinds of ID a guest shows. "other" also needs the name of the ID, typed by the person. */
export const ID_TYPES = [
  { value: "aadhaar", label: "Aadhaar" },
  { value: "driving_licence", label: "Driving licence" },
  { value: "passport", label: "Passport" },
  { value: "other", label: "Others" },
] as const;
export type IdType = (typeof ID_TYPES)[number]["value"];
/** "" is a guest with no ID type yet, such as an older guest record. */
export type IdTypeOrNone = IdType | "";

export const ID_TYPE_VALUES = ID_TYPES.map((t) => t.value) as readonly IdType[];

export const idTypeLabel = (type: string, other = ""): string =>
  type === "other" ? other.trim() || "Other ID" : ID_TYPES.find((t) => t.value === type)?.label ?? "";

/** The number as it is kept: no spaces or dashes in an Aadhaar number, capital letters everywhere. */
export function normaliseIdNumber(type: string, raw: string): string {
  const text = raw.trim().toUpperCase();
  return type === "aadhaar" ? text.replace(/[\s-]/g, "") : text.replace(/\s+/g, " ");
}

/** The last 4 characters, which are all a list or a search ever shows. */
export const lastFour = (number: string): string => number.slice(-4);

/** 1234 as it is shown when the whole number is hidden. */
export const maskedId = (last4: string): string => (last4 ? `•••• ${last4}` : "");

/** What is wrong with an ID number for its type, in words, or null when it is fine. */
export function idNumberProblem(type: string, other: string, rawNumber: string): string | null {
  if (!ID_TYPE_VALUES.includes(type as IdType)) return "Choose the type of ID.";
  if (type === "other" && !other.trim()) return "Type the name of the ID, like Voter ID.";
  const number = normaliseIdNumber(type, rawNumber);
  if (!number) return "Enter the ID number.";
  if (type === "aadhaar" && !/^[0-9]{12}$/.test(number)) return "An Aadhaar number has 12 digits.";
  if (type === "passport" && !/^[A-Z0-9]{6,12}$/.test(number)) return "A passport number has 6 to 12 letters and digits.";
  if (type === "driving_licence" && !/^[A-Z0-9 /-]{8,20}$/.test(number)) return "A driving licence number has 8 to 20 letters and digits.";
  if (type === "other" && !/^[A-Z0-9 /-]{3,30}$/.test(number)) return "The ID number has 3 to 30 letters and digits.";
  return null;
}

/**
 * What a booking still needs from its main guest: the type, the number (typed now, or already saved: `savedLast4`) and at
 * least one ID photo (`photos` saved and chosen). Null when nothing is missing. `photosOff` is a hotel whose photos cannot be
 * saved yet (its Google Drive is not connected): the photo is then not asked for.
 */
export function mainGuestIdProblem(g: { idType: string; idTypeOther: string; idNumber: string; savedLast4: string; photos: number; photosOff?: boolean }): string | null {
  if (!ID_TYPE_VALUES.includes(g.idType as IdType)) return "Choose the type of the guest's ID.";
  if (g.idType === "other" && !g.idTypeOther.trim()) return "Type the name of the guest's ID, like Voter ID.";
  if (g.idNumber.trim()) {
    const problem = idNumberProblem(g.idType, g.idTypeOther, g.idNumber);
    if (problem) return problem;
  } else if (!g.savedLast4) {
    return "Enter the guest's ID number.";
  }
  if (g.photos < 1 && !g.photosOff) return "Add at least one photo of the guest's ID.";
  return null;
}
