import { and, count, eq, isNull, sql } from "drizzle-orm";
import { assertReady, scopeOf, type Actor } from "./auth";
import { withDb, type Db } from "./db";
import { AppError } from "./errors";
import { readSubscription } from "./plans";
import { hotelMembers, rooms } from "./schema";
import { historyMessage, overLimitMessage, reportsFrom, todayIn, type Usage } from "@/shared/limits";
import type { Terms } from "@/shared/plans";
import type { Range } from "@/shared/reports";

async function termsOf(db: Db, hotelId: string): Promise<Terms> {
  const sub = await readSubscription(db, hotelId);
  if (!sub) throw new AppError("This hotel has no plan. Contact the app owner.");
  return sub.terms;
}

/** Rooms that count: those not hidden. Taking a room out of service does not free a place for ever. */
const countRooms = async (db: Db) => (await db.select({ n: count() }).from(rooms).where(isNull(rooms.hiddenAt)))[0]!.n;
/** Managers who still work here. The owner is not counted as staff. */
const countStaff = async (db: Db) => (await db.select({ n: count() }).from(hotelMembers).where(and(eq(hotelMembers.role, "manager"), isNull(hotelMembers.removedAt))))[0]!.n;

/** Refuses adding rooms past the plan's limit. Call it inside the transaction that adds them, after the rooms lock. */
export async function assertRoomsFit(db: Db, hotelId: string, adding: number): Promise<void> {
  const terms = await termsOf(db, hotelId);
  if (terms.roomLimit === null) return;
  const used = await countRooms(db);
  if (used + adding > terms.roomLimit) throw new AppError(overLimitMessage("rooms", used, terms.roomLimit, adding, terms.planName));
}

/** Refuses adding a manager past the plan's limit. Serialised per hotel so that two at once cannot both fit. */
export async function assertStaffFits(db: Db, hotelId: string, adding = 1): Promise<void> {
  await db.execute(sql`select pg_advisory_xact_lock(hashtext(${`staff:${hotelId}`}))`);
  const terms = await termsOf(db, hotelId);
  if (terms.staffLimit === null) return;
  const used = await countStaff(db);
  if (used + adding > terms.staffLimit) throw new AppError(overLimitMessage("staff", used, terms.staffLimit, adding, terms.planName));
}

/** What the plan allows of reports for this hotel: the earliest start day and whether export to Excel is on. */
export async function reportAllowance(actor: Actor): Promise<{ from: string | null; months: number | null; planName: string; csvExport: boolean }> {
  assertReady(actor);
  const hotel = actor.hotel;
  if (!hotel) throw new AppError("Choose a hotel first.");
  const terms = await withDb(scopeOf(actor), (db) => termsOf(db, hotel.id));
  return { from: reportsFrom(terms, todayIn(hotel.timeZone)), months: terms.reportMonths, planName: terms.planName, csvExport: terms.features.includes("csv_export") };
}

/** Refuses a report period that starts before the plan's history allows. */
export async function assertHistoryAllowed(actor: Actor, range: Range): Promise<void> {
  const a = await reportAllowance(actor);
  if (a.from && a.months !== null && range.from < a.from) throw new AppError(historyMessage(a.months, a.from, a.planName));
}

export async function assertCsvAllowed(actor: Actor): Promise<void> {
  const a = await reportAllowance(actor);
  if (!a.csvExport) throw new AppError(`Exporting to Excel is not part of the ${a.planName} plan. Move to the Growth plan or a bigger one to export.`);
}

/** The owner's view of what is used against what the plan allows. */
export async function getUsage(actor: Actor): Promise<Usage> {
  assertReady(actor);
  const hotel = actor.hotel;
  if (!hotel) throw new AppError("Choose a hotel first.");
  return withDb(scopeOf(actor), async (db) => {
    const terms = await termsOf(db, hotel.id);
    return {
      planName: terms.planName,
      rooms: { used: await countRooms(db), limit: terms.roomLimit },
      staff: { used: await countStaff(db), limit: terms.staffLimit },
      reportMonths: terms.reportMonths, reportsFrom: reportsFrom(terms, todayIn(hotel.timeZone)),
      csvExport: terms.features.includes("csv_export"),
    };
  });
}
