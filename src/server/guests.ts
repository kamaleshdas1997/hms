import { and, count, desc, asc, eq, isNotNull, isNull } from "drizzle-orm";
import { recordAudit } from "./audit";
import { assertReady, scopeOf, type Actor } from "./auth";
import { mergeFields } from "./conflicts";
import { withDb, type Db } from "./db";
import { AppError, ForbiddenError } from "./errors";
import { guests, idPhotos } from "./schema";
import { registerSyncTable } from "./sync";
import { guestSchema, type GuestData, type GuestRecord } from "@/shared/bookings";
import { FOREIGN_KEYS, foreignProblem, type ForeignKey } from "@/shared/foreign-guest";
import { idNumberProblem, lastFour, normaliseIdNumber } from "@/shared/guest-id";
import { openText, sealText } from "./id-secret";
import type { FieldConflict } from "@/shared/sync";

function viewer(actor: Actor) {
  assertReady(actor);
  if (!actor.hotel) throw new AppError("Choose a hotel first.");
  return actor.hotel;
}

const toGuest = (g: { id: string; name: string; phone: string; address: string; nationality: string; idType: string; idTypeOther: string } & Record<ForeignKey, string>): GuestData => ({
  id: g.id, name: g.name, phone: g.phone, address: g.address, nationality: g.nationality, idType: g.idType as GuestData["idType"], idTypeOther: g.idTypeOther,
  ...(Object.fromEntries(FOREIGN_KEYS.map((k) => [k, g[k]])) as Record<ForeignKey, string>),
});
const foreignData = (g: GuestData) => Object.fromEntries(FOREIGN_KEYS.map((k) => [k, g[k]])) as Record<ForeignKey, string>;

/** The hotel's guests, newest first. Another hotel's guests are never visible: the database filters them. */
export async function listGuests(actor: Actor): Promise<GuestRecord[]> {
  const hotel = viewer(actor);
  // One after the other: a transaction has one connection, which can run one query at a time.
  const [rows, counts, gone] = await withDb(scopeOf(actor), async (db) => [
    await db.select().from(guests).orderBy(desc(guests.createdAt), asc(guests.id)),
    // Only how many photos, never the photos: they do not appear in lists.
    await db.select({ guestId: idPhotos.guestId, n: count() }).from(idPhotos).where(isNull(idPhotos.deletedAt)).groupBy(idPhotos.guestId),
    await db.select({ guestId: idPhotos.guestId, n: count() }).from(idPhotos).where(isNotNull(idPhotos.deletedAt)).groupBy(idPhotos.guestId),
  ] as const, { retry: true });
  const photos = new Map(counts.map((c) => [c.guestId, c.n]));
  const erased = new Map(gone.map((c) => [c.guestId, c.n]));
  return rows.map((g) => ({
    ...toGuest(g), hotelId: hotel.id, updatedAt: g.updatedAt.toISOString(),
    idLast4: g.idLast4, idPhotos: photos.get(g.id) ?? 0, idPhotosErased: erased.get(g.id) ?? 0,
  }));
}

/** Adds a guest, or changes one field by field. A guest is never erased: taking one off a booking only removes the link. */
export async function saveGuest(
  db: Db, actor: Actor, input: unknown, base?: Record<string, unknown>,
): Promise<{ conflicts: FieldConflict[] }> {
  const hotel = viewer(actor);
  if (!actor.permissions.has("guest.edit")) throw new ForbiddenError();
  const parsed = guestSchema.safeParse(input);
  if (!parsed.success) throw new AppError(parsed.error.issues[0]?.message ?? "That guest is not valid.");
  // The number is handled apart: it is sealed, and neither merged field by field nor written to the audit log.
  const { idNumber, ...mine } = parsed.data;
  const problem = foreignProblem(mine);
  if (problem) throw new AppError(problem);
  if (mine.idType === "other" && !mine.idTypeOther) throw new AppError("Type the name of the ID, like Voter ID.");
  if (idNumber?.trim()) {
    const bad = idNumberProblem(mine.idType, mine.idTypeOther, idNumber);
    if (bad) throw new AppError(bad);
  }
  const sealed = idNumber?.trim() ? normaliseIdNumber(mine.idType, idNumber) : null;
  const secret = sealed ? { idNumberEnc: sealText(sealed), idLast4: lastFour(sealed) } : {};
  const [existing] = await db.select().from(guests).where(eq(guests.id, mine.id)).limit(1);
  if (existing && existing.hotelId !== hotel.id) throw new ForbiddenError();
  if (!existing) {
    const made = await db.insert(guests)
      .values({ id: mine.id, hotelId: hotel.id, name: mine.name, phone: mine.phone, address: mine.address, nationality: mine.nationality, idType: mine.idType, idTypeOther: mine.idTypeOther, ...secret, ...foreignData(mine) })
      .onConflictDoNothing(); // an id that is already taken is skipped, never shown
    if (made.rowCount !== 1) throw new ForbiddenError();
    await recordAudit(db, { actorId: actor.userId, hotelId: hotel.id, action: "guest.create", entityType: "guest", entityId: mine.id, after: { name: mine.name } });
    return { conflicts: [] };
  }
  const { apply, conflicts } = mergeFields(base, toGuest(existing), mine);
  if (Object.keys(apply).length || sealed) {
    const final = { ...toGuest(existing), ...apply } as GuestData;
    const incomplete = foreignProblem(final);
    if (incomplete) throw new AppError(incomplete);
    const changed = await db.update(guests)
      .set({ name: final.name, phone: final.phone, address: final.address, nationality: final.nationality, idType: final.idType, idTypeOther: final.idTypeOther, ...secret, ...foreignData(final), updatedAt: new Date() })
      .where(and(eq(guests.id, mine.id), eq(guests.hotelId, hotel.id)));
    if (changed.rowCount !== 1) throw new ForbiddenError();
    await recordAudit(db, {
      actorId: actor.userId, hotelId: hotel.id, action: "guest.update", entityType: "guest", entityId: mine.id,
      before: Object.fromEntries(Object.keys(apply).map((k) => [k, (toGuest(existing) as Record<string, unknown>)[k]])),
      after: { ...apply, ...(sealed ? { idNumber: "changed" } : {}) }, // what the number is stays out of the log
    });
  }
  return { conflicts };
}

/**
 * The guest's full ID number. Only for people who may view ID photos, and each look is written to the audit log (without the
 * number). Lists and snapshots never carry it: they show the last 4 characters.
 */
export async function revealIdNumber(actor: Actor, guestId: string): Promise<{ type: string; typeOther: string; number: string }> {
  viewer(actor);
  if (!actor.permissions.has("guest.view_id")) throw new ForbiddenError();
  return withDb(scopeOf(actor), async (db) => {
    const [guest] = await db.select({ id: guests.id, hotelId: guests.hotelId, idType: guests.idType, idTypeOther: guests.idTypeOther, idNumberEnc: guests.idNumberEnc }).from(guests).where(eq(guests.id, guestId)).limit(1);
    if (!guest?.idNumberEnc) throw new AppError("There is no saved ID number for this guest.");
    await recordAudit(db, { actorId: actor.userId, hotelId: guest.hotelId, action: "guest.id_number_viewed", entityType: "guest", entityId: guest.id });
    return { type: guest.idType, typeOther: guest.idTypeOther, number: openText(guest.idNumberEnc) };
  });
}

registerSyncTable("guests", {
  permission: "guest.edit",
  async apply(db, actor, change) {
    if (change.op === "delete") throw new AppError("A guest is never erased. Take the guest off the booking instead.");
    return saveGuest(db, actor, { ...(change.record ?? {}), id: change.recordId }, change.base);
  },
});
