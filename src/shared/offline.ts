/** How much booking history and future the device keeps. Easy to change. */
export const KEEP_DAYS_BACK = 30;
export const KEEP_DAYS_AHEAD = 365;

/** Things that need the internet, because they change who may use the hotel or its money. */
export const ONLINE_ONLY = [
  "First login",
  "Password reset",
  "Hotel onboarding",
  "Staff",
  "Permissions",
  "Plans",
  "Credit notes",
  "Exports",
] as const;

/** Dates are kept as "YYYY-MM-DD", the hotel's own calendar day. */
export type Day = string;

export interface Room {
  id: string;
  hotelId: string;
  updatedAt: string;
  [field: string]: unknown;
}
export interface Booking extends Room {
  checkIn: Day;
  checkOut: Day;
}

/** What the server sends a device after login: the selected hotel's working data. */
export interface Snapshot {
  takenAt: string;
  hotel: { id: string; name: string; timeZone: string };
  user: { id: string; name: string; role: "owner" | "manager" | "super" };
  permissions: string[];
  roomTypes: Room[];
  rooms: Room[];
  bookings: Booking[];
  guests: Room[];
  payments: Room[];
  roomStatus: Room[];
  bills: Room[];
  creditNotes: Room[];
  prices: Room[];
  settings: { key: string; value: unknown }[];
  /** How many days the device may work offline without a sync. */
  offlineDays?: number;
  /** The hotel's data version when this snapshot was read. A device asks for the current one before it downloads again. */
  dataVersion?: number;
}

export const DATA_TABLES = ["roomTypes", "rooms", "bookings", "guests", "payments", "roomStatus", "bills", "creditNotes", "prices"] as const;
export type DataTable = (typeof DATA_TABLES)[number];

/** The day, in the hotel's time zone, `offset` days from `now`. */
export function dayOf(now: Date, timeZone: string, offset = 0): Day {
  const moved = new Date(now.getTime() + offset * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(moved);
}

export function keepWindow(now: Date, timeZone: string): { from: Day; to: Day } {
  return { from: dayOf(now, timeZone, -KEEP_DAYS_BACK), to: dayOf(now, timeZone, KEEP_DAYS_AHEAD) };
}

export function inWindow(booking: Pick<Booking, "checkIn" | "checkOut">, window: { from: Day; to: Day }): boolean {
  return booking.checkOut >= window.from && booking.checkIn <= window.to;
}
