import { getRetentionDays } from "./retention";
import { loadPlanAccess } from "./plan-state";
import { assertReady, scopeOf, type Actor } from "./auth";
import { withDb } from "./db";
import { AppError } from "./errors";
import { getProfile } from "./hotel-profile";
import { listBrackets } from "./gst";
import { listBills } from "./bills";
import { listCreditNotes } from "./credit-notes";
import { listBookings } from "./bookings";
import { listGuests } from "./guests";
import { listPayments } from "./payments";
import { listRoomStatuses } from "./room-status";
import { listRoomTypes, listRooms } from "./rooms";
import { keepWindow, type Snapshot } from "@/shared/offline";

/**
 * The selected hotel's working data for a device. Later tasks add their tables here (rooms,
 * bookings, prices, GST brackets) and must keep to the window: this is what is kept offline.
 */
/** When the plan ends and how many days of grace follow, for the device. */
async function planTerms(actor: Actor): Promise<{ endsOn: string | null; graceDays: number }> {
  const a = await loadPlanAccess(actor);
  const sub = actor.hotel ? await withDb(scopeOf(actor), (db) => db.subscription.findUnique({ where: { hotelId: actor.hotel!.id }, include: { plan: { select: { graceDays: true } } } })) : null;
  return { endsOn: a?.endsOn ?? null, graceDays: sub?.plan.graceDays ?? 7 };
}

export async function buildSnapshot(actor: Actor, now = new Date(), deviceId?: string): Promise<Snapshot> {
  assertReady(actor);
  const hotel = actor.hotel;
  if (!hotel) throw new AppError("Choose a hotel first.");
  const profile = await getProfile(actor);
  const gst = await listBrackets(actor);
  const [roomTypes, rooms, bookings, guests, payments, roomStatus, bills, creditNotes] = await Promise.all([
    listRoomTypes(actor), listRooms(actor), listBookings(actor, keepWindow(now, hotel.timeZone)), listGuests(actor), listPayments(actor), listRoomStatuses(actor), listBills(actor), listCreditNotes(actor),
  ]);
  // The bill series of the device asking, so it can number bills offline.
  const series = deviceId ? await withDb(scopeOf(actor), (db) => db.device.findUnique({ where: { id: deviceId }, select: { billSeries: true } })) : null;
  const own = { hotelId: hotel.id, updatedAt: now.toISOString() };
  const takenAt = now.toISOString();
  return {
    takenAt,
    hotel: { id: hotel.id, name: hotel.name, timeZone: hotel.timeZone },
    user: { id: actor.userId, name: actor.name, role: actor.isSuperUser ? "super" : hotel.role },
    permissions: [...actor.permissions].sort(),
    roomTypes: roomTypes.map((t) => ({ ...t, ...own })),
    rooms: rooms.map((r) => ({ ...r, ...own })),
    bookings: bookings.map((b) => ({ ...b })),
    guests: guests.map((g) => ({ ...g })),
    payments: payments.map((p) => ({ ...p })),
    roomStatus: roomStatus.map((r) => ({ ...r })),
    bills: bills.map((b) => ({ ...b })),
    creditNotes: creditNotes.map((c) => ({ ...c })),
    prices: [],
    // Devices keep the brackets with their start dates, so an offline bill uses the rate of its day.
    gstBrackets: gst.brackets.map((b) => ({ ...b, hotelId: hotel.id, updatedAt: takenAt })),
    settings: [
      { key: "timeZone", value: hotel.timeZone },
      { key: "profile", value: profile },
      { key: "gstRule", value: gst.rule },
      { key: "billSeries", value: series?.billSeries ?? null },
      // So that a device knows the plan has ended even when it is offline.
      { key: "plan", value: await planTerms(actor) },
      // So that a device can erase ID photos still waiting on it once the period has passed.
      { key: "photoRetention", value: { days: await getRetentionDays(actor) } },
    ],
  };
}
