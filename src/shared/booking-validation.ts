import { FOREIGN_FIELDS, isForeign, type ForeignKey } from "./foreign-guest";
import { ID_TYPE_VALUES, idNumberProblem, type IdType } from "./guest-id";
import { parseRupees } from "./money";

/** Messages by field. The key is `<guest key>.<field>` for a guest's fields, or the name of the booking field. */
export type FieldErrors = Record<string, string>;

export interface GuestInput {
  key: string;
  name: string;
  phone: string;
  address: string;
  nationality: string;
  foreign: Partial<Record<ForeignKey, string>>;
  idType: string;
  idTypeOther: string;
  /** What was typed, or the passport number for a foreign guest whose ID is the passport. */
  idNumber: string;
  /** Photos picked in this form. */
  photosPicked: number;
}

export interface BookingInput {
  guests: GuestInput[];
  mainKey: string;
  /** Whoever may save guests gives their ID. Without that permission the ID part is not in the form. */
  canGuests: boolean;
  /** The main guest's ID is asked for (a new booking, or an old one whose guests or ID changed). */
  askId: boolean;
  /** What is already saved for the main guest: the last 4 of the number, and the photos saved or waiting. */
  mainSavedLast4: string;
  mainSavedPhotos: number;
  /** ID photos cannot be saved yet (the hotel's Google Drive is not connected): no photo is asked for. */
  photosOff: boolean;
  checkIn: string;
  checkOut: string;
  /** The earliest check-in that may be chosen: today, for a new booking or one whose check-in date is being moved. Not asked of an old booking left as it is. */
  earliestCheckIn?: string;
  /** A room must be chosen (not a stay that moves between rooms), and the one chosen is free. */
  needsRoom: boolean;
  roomFree: boolean;
  /** The price typed per night; empty means the listed price. Only asked when a room is chosen. */
  priceTyped: string;
  priceAsked: boolean;
  /** What was typed as paid now, whether it is asked at all, and the booking total once it is known. */
  paidNow: string;
  paidAsked: boolean;
  totalPaise: number | null;
  advanceOk: boolean;
  signature: boolean;
  signatureConsent: boolean;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const validDay = (text: string): boolean => DAY.test(text) && !Number.isNaN(Date.parse(`${text}T00:00:00Z`)) && new Date(`${text}T00:00:00Z`).toISOString().slice(0, 10) === text;

/** A name: at least one letter, only letters, spaces and . ' - (any language), not only digits or symbols. */
export function nameProblem(raw: string, who = "the guest"): string | null {
  const name = raw.trim().replace(/\s+/g, " ");
  if (!name) return `Enter ${who}'s name.`;
  if (name.length < 2) return "The name needs at least 2 letters.";
  if (name.length > 120) return "The name can have at most 120 characters.";
  if (!/^[\p{L}\p{M}][\p{L}\p{M} .'’-]*$/u.test(name)) return "The name can only have letters, spaces and . ' -";
  return null;
}

/** A phone number: 7 to 15 digits, with an optional leading + and spaces, dashes or brackets between them. */
export function phoneProblem(raw: string): string | null {
  const phone = raw.trim();
  if (!phone) return "Enter the phone number.";
  if (!/^\+?[\d\s()-]+$/.test(phone)) return "The phone number can only have digits, spaces, + ( ) and -.";
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) return "A phone number has 7 to 15 digits.";
  return null;
}

/** Everything wrong in the booking form, by field. Empty when the booking can be saved. */
export function validateBooking(input: BookingInput): FieldErrors {
  const errors: FieldErrors = {};
  const ordinal = (i: number) => (i === 0 ? "the guest" : `guest ${i + 1}`);

  input.guests.forEach((g, i) => {
    const nameBad = nameProblem(g.name, ordinal(i));
    if (nameBad) errors[`${g.key}.name`] = nameBad;
    const phoneBad = phoneProblem(g.phone);
    if (phoneBad) errors[`${g.key}.phone`] = phoneBad;
    if (g.address.length > 300) errors[`${g.key}.address`] = "The address can have at most 300 characters.";
    if (!g.nationality.trim()) errors[`${g.key}.nationality`] = "Enter the nationality.";

    if (isForeign(g.nationality)) {
      for (const f of FOREIGN_FIELDS) {
        const value = (g.foreign[f.key] ?? "").trim();
        if (!value) { if (f.required) errors[`${g.key}.${f.key}`] = `Enter the ${f.label.toLowerCase()} (needed for Form C).`; continue; }
        if (f.kind === "date" && !validDay(value)) errors[`${g.key}.${f.key}`] = `${f.label} must be a date.`;
        else if (value.length > f.max) errors[`${g.key}.${f.key}`] = `${f.label} can have at most ${f.max} characters.`;
      }
    }

    if (!input.canGuests) return;
    const typed = g.idNumber.trim();
    if (typed) {
      // A number that was typed must be right for its type, for any guest.
      const bad = idNumberProblem(g.idType, g.idTypeOther, g.idNumber);
      if (bad) errors[!ID_TYPE_VALUES.includes(g.idType as IdType) ? `${g.key}.idType` : g.idType === "other" && !g.idTypeOther.trim() ? `${g.key}.idTypeOther` : `${g.key}.idNumber`] = bad;
    } else if (g.idType === "other" && !g.idTypeOther.trim() && g.idType) {
      errors[`${g.key}.idTypeOther`] = "Type the name of the ID, like Voter ID.";
    }
  });

  // The main guest's ID is asked for as a whole: type, number and a photo.
  const main = input.guests.find((g) => g.key === input.mainKey) ?? input.guests[0];
  if (main && input.canGuests && input.askId) {
    if (!ID_TYPE_VALUES.includes(main.idType as IdType)) errors[`${main.key}.idType`] ??= "Choose the type of the guest's ID.";
    else if (main.idType === "other" && !main.idTypeOther.trim()) errors[`${main.key}.idTypeOther`] ??= "Type the name of the guest's ID, like Voter ID.";
    if (!main.idNumber.trim() && !input.mainSavedLast4 && ID_TYPE_VALUES.includes(main.idType as IdType)) errors[`${main.key}.idNumber`] ??= "Enter the guest's ID number.";
    if (main.photosPicked + input.mainSavedPhotos < 1 && !input.photosOff) errors[`${main.key}.photos`] = "Add at least one photo of the guest's ID.";
  }

  if (!input.checkIn) errors.checkIn = "Choose the check-in date.";
  else if (!validDay(input.checkIn)) errors.checkIn = "The check-in date is not a date.";
  else if (input.earliestCheckIn && input.checkIn < input.earliestCheckIn) errors.checkIn = "Check-in cannot be before today.";
  if (!input.checkOut) errors.checkOut = "Choose the checkout date.";
  else if (!validDay(input.checkOut)) errors.checkOut = "The checkout date is not a date.";
  else if (!errors.checkIn && input.checkOut <= input.checkIn) errors.checkOut = "Checkout must be after check-in.";

  if (input.needsRoom && !errors.checkIn && !errors.checkOut) {
    if (!input.roomFree) errors.room = "Choose a room that is free on those dates.";
  }

  if (input.priceAsked && input.priceTyped.trim() !== "") {
    const price = parseRupees(input.priceTyped);
    if (price === null) errors.price = "Enter the price as rupees, like 1500 or 1500.50.";
  }

  if (input.paidAsked && input.paidNow.trim() !== "") {
    const paid = parseRupees(input.paidNow);
    if (paid === null) errors.paidNow = "Enter what was paid as rupees, like 500 or 500.50.";
    else if (input.totalPaise !== null && paid > input.totalPaise && !input.advanceOk) errors.advanceOk = "The payment is more than the total. Tick the box to record the extra as an advance.";
  }

  if (input.signature && !input.signatureConsent) errors.signatureConsent = "Tick that the guest agrees to the signature being kept, or clear the signature.";
  return errors;
}

/** The field to take the person to first: the one that comes first in `order`, else the first in the list of errors. */
export function firstInvalid(errors: FieldErrors, order: string[]): string | null {
  return order.find((key) => errors[key]) ?? Object.keys(errors)[0] ?? null;
}
