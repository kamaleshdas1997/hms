import { randomBytes } from "node:crypto";
import sharp from "sharp";
import { and, desc, asc, eq, inArray, isNull } from "drizzle-orm";
import { recordAudit } from "./audit";
import { assertReady, type Actor } from "./auth";
import type { Db } from "./db";
import { AppError, ForbiddenError } from "./errors";
import { decrypt, encrypt } from "./id-photos";
import { photoStore } from "./photo-store";
import { bookingSignatures, bookings } from "./schema";
import { registerSyncTable } from "./sync";

/** A signature is a few lines on a small canvas. This is far more than one needs and far less than a photo. */
const MAX_SIGNATURE_BYTES = 1024 * 1024;
const MAX_WIDTH = 600;
const MAX_HEIGHT = 300;

/** Checks the bytes are really a picture, and makes a small, plain PNG of it: scaled down, no metadata. */
export async function cleanSignature(bytes: Uint8Array): Promise<Buffer> {
  if (bytes.length === 0) throw new AppError("The signature is empty.");
  if (bytes.length > MAX_SIGNATURE_BYTES) throw new AppError("The signature is too large.");
  try {
    return await sharp(bytes, { failOn: "error", limitInputPixels: 8_000_000 })
      .resize({ width: MAX_WIDTH, height: MAX_HEIGHT, fit: "inside", withoutEnlargement: true })
      .png({ compressionLevel: 9, palette: true })
      .toBuffer();
  } catch {
    throw new AppError("That is not a picture the app can read.");
  }
}

/**
 * Saves a booking's signature: cleaned, encrypted, and put in the private bucket at a random path inside the hotel's folder.
 * Optional, and needs the guest's agreement. Sent twice, it is stored once.
 */
export async function storeSignature(
  db: Db, actor: Actor, input: { id: string; bookingId: string; bytes: Uint8Array; consent: boolean; signedAt: string },
): Promise<void> {
  assertReady(actor);
  const hotel = actor.hotel;
  if (!hotel || !actor.permissions.has("booking.edit")) throw new ForbiddenError();
  if (!input.consent) throw new AppError("The guest must agree to the signature being kept before it is saved.");
  const when = new Date(input.signedAt);
  if (Number.isNaN(when.getTime())) throw new AppError("The time of the signature is not valid.");
  const [booking] = await db.select({ id: bookings.id, hotelId: bookings.hotelId }).from(bookings).where(eq(bookings.id, input.bookingId)).limit(1);
  if (!booking || booking.hotelId !== hotel.id) throw new AppError("That booking is not in this hotel.");
  const [done] = await db.select({ hotelId: bookingSignatures.hotelId }).from(bookingSignatures).where(eq(bookingSignatures.id, input.id)).limit(1);
  if (done) {
    if (done.hotelId !== hotel.id) throw new ForbiddenError();
    return;
  }
  const clean = await cleanSignature(input.bytes);
  const path = `${hotel.id}/sig-${randomBytes(24).toString("hex")}`;
  const stored = await photoStore(db).put(path, encrypt(clean));
  try {
    const made = await db.insert(bookingSignatures)
      .values({ id: input.id, hotelId: hotel.id, bookingId: input.bookingId, storagePath: stored, mime: "image/png", bytes: clean.length, consentAt: new Date(), signedAt: when, createdBy: actor.userId })
      .onConflictDoNothing();
    if (made.rowCount !== 1) throw new ForbiddenError();
  } catch (error) {
    await photoStore(db).remove(stored).catch(() => {}); // no file is left behind without a record
    throw error;
  }
  await recordAudit(db, { actorId: actor.userId, hotelId: hotel.id, action: "signature.add", entityType: "booking", entityId: input.bookingId, after: { fileId: input.id } });
}

/** The newest signature of each booking that has one, as clear PNG bytes, for the police report. Reads the list in one query. */
export async function readSignatures(db: Db, bookingIds: string[]): Promise<Map<string, Uint8Array>> {
  if (!bookingIds.length) return new Map();
  const rows = await db.select({ bookingId: bookingSignatures.bookingId, storagePath: bookingSignatures.storagePath }).from(bookingSignatures)
    .where(and(inArray(bookingSignatures.bookingId, bookingIds), isNull(bookingSignatures.deletedAt))).orderBy(desc(bookingSignatures.createdAt), asc(bookingSignatures.id));
  const newest = new Map<string, string>();
  for (const r of rows) if (!newest.has(r.bookingId)) newest.set(r.bookingId, r.storagePath);
  const out = new Map<string, Uint8Array>();
  const store = photoStore(db); // made once: it reads the hotel's setting once, not once per file
  const entries = [...newest];
  // A few files at a time: each is one request to storage, not one to the database.
  for (let i = 0; i < entries.length; i += 8) {
    await Promise.all(entries.slice(i, i + 8).map(async ([bookingId, path]) => {
      try { out.set(bookingId, decrypt(await store.get(path))); } catch { /* a signature that cannot be read is left out of the report */ }
    }));
  }
  return out;
}

registerSyncTable("signatures", {
  permission: "booking.edit",
  async apply(db, actor, change) {
    if (change.op === "delete") throw new AppError("A signature can only be erased by the retention rules.");
    const r = change.record ?? {};
    if (typeof r.bookingId !== "string" || typeof r.data !== "string") throw new AppError("That is not a signature.");
    await storeSignature(db, actor, {
      id: change.recordId, bookingId: r.bookingId, bytes: Buffer.from(r.data, "base64"), consent: r.consent === true,
      signedAt: typeof r.signedAt === "string" ? r.signedAt : new Date().toISOString(),
    });
  },
});
