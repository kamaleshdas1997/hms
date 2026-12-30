import type { Day } from "./offline";
import { idTypeLabel } from "./guest-id";

/** A month's police report is made in parts of this many bookings, so that no file grows past what Excel and email take. */
export const ROWS_PER_PART = 100;
/** The side, in pixels, of the ID pictures in the file. The stored pictures are larger and stay in the app. */
export const REPORT_PICTURE_SIDE = 480;

/** "2027-04" as a first and last day, or null when it is not a month. */
export function monthRange(month: string): { from: Day; to: Day } | null {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
  if (!m) return null;
  const year = Number(m[1]);
  const mon = Number(m[2]);
  const last = new Date(Date.UTC(year, mon, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
}

export const monthName = (month: string): string => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, 1)).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
};

export const partCount = (bookings: number): number => Math.max(1, Math.ceil(bookings / ROWS_PER_PART));

/** What the report needs to know of a guest. The ID number is the whole number, which only the server has. */
export interface PoliceGuest {
  id: string; name: string; phone: string; address: string; nationality: string;
  idType: string; idTypeOther: string; idNumber: string; passportNo: string; visaNo: string; visaType: string;
}

export interface PoliceBooking {
  id: string; guestName: string; guestPhone: string; guestAddress: string; checkIn: Day; checkOut: Day;
  nights: { roomId: string }[]; guests: { guestId: string; main: boolean }[];
}

/** One row of the report: one booking, with its main guest. */
export interface PoliceRow {
  no: number; booking: string; bookingId: string; guestId: string | null; rooms: string; checkIn: Day; checkOut: Day; nights: number;
  name: string; phone: string; address: string; nationality: string; idType: string; idNumber: string; others: string;
  passportNo: string; visaNo: string; visaType: string;
}

/** The main guest of a booking, or the first, or null for a booking made before guests were kept as records. */
const mainOf = (b: PoliceBooking) => b.guests.find((g) => g.main) ?? b.guests[0] ?? null;

/** The rows of the report, in the order given. `first` is the number of the first row, for the S. No. column. */
export function policeRows(bookings: PoliceBooking[], guests: Map<string, PoliceGuest>, roomNumber: (roomId: string) => string, first = 1): PoliceRow[] {
  return bookings.map((b, i) => {
    const link = mainOf(b);
    const guest = link ? guests.get(link.guestId) : undefined;
    const others = b.guests.filter((g) => g.guestId !== link?.guestId).map((g) => guests.get(g.guestId)?.name).filter((n): n is string => Boolean(n));
    return {
      no: first + i,
      booking: b.id.slice(-8).toUpperCase(),
      bookingId: b.id,
      guestId: guest?.id ?? null,
      rooms: [...new Set(b.nights.map((n) => roomNumber(n.roomId)))].join(", "),
      checkIn: b.checkIn,
      checkOut: b.checkOut,
      nights: b.nights.length,
      name: guest?.name ?? b.guestName,
      phone: guest?.phone ?? b.guestPhone,
      address: guest?.address ?? b.guestAddress,
      nationality: guest?.nationality ?? "Indian",
      idType: guest?.idType ? idTypeLabel(guest.idType, guest.idTypeOther) : "",
      idNumber: guest?.idNumber ?? "",
      others: others.join(", "),
      passportNo: guest?.passportNo ?? "",
      visaNo: guest?.visaNo ?? "",
      visaType: guest?.visaType ?? "",
    };
  });
}

export const POLICE_COLUMNS = [
  { key: "no", header: "S. No.", width: 6 },
  { key: "booking", header: "Booking", width: 12 },
  { key: "rooms", header: "Room", width: 10 },
  { key: "checkIn", header: "Check-in", width: 12 },
  { key: "checkOut", header: "Check-out", width: 12 },
  { key: "nights", header: "Nights", width: 8 },
  { key: "name", header: "Guest name", width: 24 },
  { key: "phone", header: "Phone", width: 16 },
  { key: "address", header: "Address", width: 34 },
  { key: "nationality", header: "Nationality", width: 14 },
  { key: "idType", header: "ID type", width: 16 },
  { key: "idNumber", header: "ID number", width: 20 },
  { key: "passportNo", header: "Passport no.", width: 16 },
  { key: "visaNo", header: "Visa no.", width: 16 },
  { key: "visaType", header: "Visa type", width: 12 },
  { key: "others", header: "Other guests", width: 28 },
] as const;

/** The three picture columns that follow the text ones: the guest's ID photos and the signature. */
export const PICTURE_COLUMNS = [
  { header: "ID photo 1", width: 24 },
  { header: "ID photo 2", width: 24 },
  { header: "Signature", width: 24 },
] as const;

export function policeFilename(hotelName: string, month: string, part: number, parts: number): string {
  const safe = hotelName.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "hotel";
  return `police-register-${safe}-${month}${parts > 1 ? `-part-${part}-of-${parts}` : ""}.xlsx`;
}
