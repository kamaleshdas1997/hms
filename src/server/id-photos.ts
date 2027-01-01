import { randomBytes, randomUUID } from "node:crypto";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import sharp from "sharp";
import { recordAudit } from "./audit";
import { assertReady, type Actor } from "./auth";
import type { Db } from "./db";
import { AppError, ForbiddenError } from "./errors";
import { decrypt, encrypt, photoKey } from "./photo-crypto";
import { photoStore } from "./photo-store";
import { guests, idPhotos } from "./schema";
import { registerSyncTable } from "./sync";
import { MAX_PHOTO_BYTES, PHOTO_QUALITY, PHOTO_SIDE } from "@/shared/id-photos";

const ALLOWED = { jpeg: "image/jpeg", png: "image/png", webp: "image/webp" } as const;
/** Long side in pixels: enough to read an ID card, small enough to keep storage and downloads light. */
const MAX_SIDE = PHOTO_SIDE;
export const STORED_MIME = "image/webp";

export { encrypt, decrypt };

/**
 * Checks the bytes are really a picture, not only named like one, and returns a clean copy: turned the right way
 * up, resized, compressed to WebP, and with every piece of metadata (including the location) left out.
 */
export async function cleanPhoto(bytes: Uint8Array): Promise<{ data: Buffer; mime: string }> {
  if (bytes.length === 0) throw new AppError("The photo is empty.");
  if (bytes.length > MAX_PHOTO_BYTES) throw new AppError("The photo is larger than 10 MB. Take it again at a lower quality.");
  try {
    const image = sharp(bytes, { failOn: "error", limitInputPixels: 80_000_000 });
    const meta = await image.metadata();
    const format = meta.format as keyof typeof ALLOWED | undefined;
    if (!format || !(format in ALLOWED)) throw new Error("format");
    // rotate() applies the camera's orientation, and sharp writes no metadata unless asked to.
    const pipeline = image.rotate().resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true });
    // Every photo is stored as WebP, which is much smaller than a phone's JPEG or a PNG. Browsers open it directly.
    const data = await pipeline.webp({ quality: PHOTO_QUALITY }).toBuffer();
    return { data, mime: STORED_MIME };
  } catch {
    throw new AppError("That file is not a photo. Use a JPEG, PNG or WebP picture.");
  }
}

/**
 * Stores a guest's ID photo: checked, cleaned, encrypted, and put in the private bucket under a random path
 * inside the hotel's folder.
 */
export async function storeIdPhoto(
  db: Db, actor: Actor, input: { id: string; guestId: string; bytes: Uint8Array },
): Promise<void> {
  assertReady(actor);
  const hotel = actor.hotel;
  if (!hotel || !actor.permissions.has("guest.edit")) throw new ForbiddenError();
  const [guest] = await db.select({ id: guests.id, hotelId: guests.hotelId }).from(guests).where(eq(guests.id, input.guestId)).limit(1);
  if (!guest || guest.hotelId !== hotel.id) throw new AppError("That guest is not in this hotel.");
  const [done] = await db.select({ hotelId: idPhotos.hotelId }).from(idPhotos).where(eq(idPhotos.id, input.id)).limit(1);
  if (done) {
    if (done.hotelId !== hotel.id) throw new ForbiddenError();
    return; // sent twice: already stored
  }
  await db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"photo:" + input.guestId}, 0))`);
  const taken = new Set((await db.select({ slot: idPhotos.slot }).from(idPhotos).where(and(eq(idPhotos.guestId, input.guestId), isNull(idPhotos.deletedAt)))).map((p) => p.slot));
  const slot = [1, 2].find((s) => !taken.has(s));
  if (!slot) throw new AppError("This guest already has 2 ID photos.");

  const clean = await cleanPhoto(input.bytes);
  const path = `${hotel.id}/${randomBytes(24).toString("hex")}`;
  const sealed = encrypt(clean.data);
  const stored = await photoStore(db).put(path, sealed); // where it went: the path, or the hotel's Google Drive file
  try {
    const made = await db.insert(idPhotos)
      .values({ id: input.id, hotelId: hotel.id, guestId: input.guestId, slot, storagePath: stored, mime: clean.mime, bytes: clean.data.length, createdBy: actor.userId })
      .onConflictDoNothing();
    if (made.rowCount !== 1) throw new ForbiddenError();
  } catch (error) {
    await photoStore(db).remove(stored).catch(() => {}); // no file is left behind without a record
    throw error;
  }
  await recordAudit(db, { actorId: actor.userId, hotelId: hotel.id, action: "id_photo.add", entityType: "guest", entityId: input.guestId, after: { fileId: input.id, slot } });
}

registerSyncTable("idPhotos", {
  permission: "guest.edit",
  async apply(db, actor, change) {
    if (change.op === "delete") throw new AppError("An ID photo can only be erased by the retention rules.");
    const r = change.record ?? {};
    if (typeof r.guestId !== "string" || typeof r.data !== "string") throw new AppError("That is not an ID photo.");
    await storeIdPhoto(db, actor, { id: change.recordId, guestId: r.guestId, bytes: Buffer.from(r.data, "base64") });
  },
});

export const newPhotoId = () => randomUUID();

// ------------------------------------------------------------------------------ viewing

import { createHmac, timingSafeEqual } from "node:crypto";
import { scopeOf } from "./auth";
import { withDb } from "./db";

export const VIEW_LINK_MINUTES = 5;

function sign(parts: string): string {
  return createHmac("sha256", photoKey()).update(`view:${parts}`).digest("base64url");
}

function viewer(actor: Actor) {
  assertReady(actor);
  if (!actor.hotel || !actor.permissions.has("guest.view_id")) throw new ForbiddenError("You do not have permission to view ID photos.");
  return actor.hotel;
}

/** The photos a guest has, without the pictures. Needs the view permission. */
export async function listGuestPhotos(actor: Actor, guestId: string): Promise<{ id: string; slot: number; mime: string }[]> {
  viewer(actor);
  const rows = await withDb(scopeOf(actor), (db) =>
    db.select({ id: idPhotos.id, slot: idPhotos.slot, mime: idPhotos.mime }).from(idPhotos).where(and(eq(idPhotos.guestId, guestId), isNull(idPhotos.deletedAt))).orderBy(asc(idPhotos.slot)),
  );
  return rows;
}

/** A link that opens one photo for this person only, for a few minutes. */
export async function viewLink(actor: Actor, photoId: string, now = new Date()): Promise<{ url: string; expiresAt: string }> {
  const hotel = viewer(actor);
  const [found] = await withDb(scopeOf(actor), (db) => db.select({ id: idPhotos.id, deletedAt: idPhotos.deletedAt }).from(idPhotos).where(eq(idPhotos.id, photoId)).limit(1), { retry: true });
  if (!found || found.deletedAt) throw new AppError("That photo is not available.");
  const exp = now.getTime() + VIEW_LINK_MINUTES * 60_000;
  const body = `${photoId}.${hotel.id}.${actor.userId}.${exp}`;
  return { url: `/api/id-photos/${Buffer.from(body).toString("base64url")}.${sign(body)}`, expiresAt: new Date(exp).toISOString() };
}

/** Opens a link: it must be genuine, unexpired, for this person and this hotel. The view is written to the audit log. */
export async function openPhoto(actor: Actor, token: string, now = new Date()): Promise<{ mime: string; bytes: Uint8Array }> {
  const hotel = viewer(actor);
  const [encoded, signature] = token.split(".");
  const body = encoded ? Buffer.from(encoded, "base64url").toString() : "";
  const expected = sign(body);
  const ok = signature && signature.length === expected.length && timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
  const [photoId, hotelId, userId, exp] = body.split(".");
  if (!ok || !photoId || hotelId !== hotel.id || userId !== actor.userId) throw new ForbiddenError("This link is not valid.");
  if (Number(exp) < now.getTime()) throw new AppError("This link has expired. Open the photo again.");
  return withDb(scopeOf(actor), async (db) => {
    const [photo] = await db.select().from(idPhotos).where(eq(idPhotos.id, photoId)).limit(1);
    if (!photo || photo.deletedAt) throw new AppError("That photo is not available.");
    const bytes = decrypt(await photoStore(db).get(photo.storagePath));
    await recordAudit(db, { actorId: actor.userId, hotelId: hotel.id, action: "id_photo.view", entityType: "guest", entityId: photo.guestId, after: { fileId: photoId, at: now.toISOString() } });
    return { mime: photo.mime, bytes };
  });
}
