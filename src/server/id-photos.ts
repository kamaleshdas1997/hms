import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import sharp from "sharp";
import { recordAudit } from "./audit";
import { assertReady, type Actor } from "./auth";
import type { Db } from "./db";
import { env } from "./env";
import { AppError, ForbiddenError } from "./errors";
import { photoStore } from "./photo-store";
import { registerSyncTable } from "./sync";
import { MAX_PHOTO_BYTES, PHOTO_QUALITY, PHOTO_SIDE } from "@/shared/id-photos";

const ALLOWED = { jpeg: "image/jpeg", png: "image/png", webp: "image/webp" } as const;
/** Long side in pixels: enough to read an ID card, small enough to keep storage and downloads light. */
const MAX_SIDE = PHOTO_SIDE;
export const STORED_MIME = "image/webp";

/** The key that encrypts photos before they leave the server: 32 random bytes, base64. Kept apart from the database. */
function key(): Buffer {
  const raw = Buffer.from(env("PHOTO_ENCRYPTION_KEY"), "base64");
  if (raw.length !== 32) throw new Error("PHOTO_ENCRYPTION_KEY must be 32 bytes, base64 encoded.");
  return raw;
}

export function encrypt(plain: Uint8Array): Uint8Array {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]);
}

export function decrypt(sealed: Uint8Array): Uint8Array {
  const buf = Buffer.from(sealed);
  const decipher = createDecipheriv("aes-256-gcm", key(), buf.subarray(0, 12));
  decipher.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]);
}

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
 * inside the hotel's folder. The guest's consent and its time are saved with the guest.
 */
export async function storeIdPhoto(
  db: Db, actor: Actor, input: { id: string; guestId: string; bytes: Uint8Array; consent: boolean },
): Promise<void> {
  assertReady(actor);
  const hotel = actor.hotel;
  if (!hotel || !actor.permissions.has("guest.edit")) throw new ForbiddenError();
  if (!input.consent) throw new AppError("The guest must agree to the ID photo being kept before it is saved.");
  const guest = await db.guest.findUnique({ where: { id: input.guestId }, select: { id: true, hotelId: true, consentAt: true } });
  if (!guest || guest.hotelId !== hotel.id) throw new AppError("That guest is not in this hotel.");
  const done = await db.idPhoto.findUnique({ where: { id: input.id }, select: { hotelId: true } });
  if (done) {
    if (done.hotelId !== hotel.id) throw new ForbiddenError();
    return; // sent twice: already stored
  }
  await db.$executeRaw`select pg_advisory_xact_lock(hashtextextended(${"photo:" + input.guestId}, 0))`;
  const taken = new Set((await db.idPhoto.findMany({ where: { guestId: input.guestId, deletedAt: null }, select: { slot: true } })).map((p) => p.slot));
  const slot = [1, 2].find((s) => !taken.has(s));
  if (!slot) throw new AppError("This guest already has 2 ID photos.");

  const clean = await cleanPhoto(input.bytes);
  const path = `${hotel.id}/${randomBytes(24).toString("hex")}`;
  const sealed = encrypt(clean.data);
  await photoStore().put(path, sealed);
  try {
    const made = await db.idPhoto.createMany({
      skipDuplicates: true,
      data: { id: input.id, hotelId: hotel.id, guestId: input.guestId, slot, storagePath: path, mime: clean.mime, bytes: clean.data.length, createdBy: actor.userId },
    });
    if (made.count !== 1) throw new ForbiddenError();
    if (!guest.consentAt) await db.guest.updateMany({ where: { id: guest.id, hotelId: hotel.id }, data: { consentAt: new Date() } });
  } catch (error) {
    await photoStore().remove(path).catch(() => {}); // no file is left behind without a record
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
    await storeIdPhoto(db, actor, { id: change.recordId, guestId: r.guestId, bytes: Buffer.from(r.data, "base64"), consent: r.consent === true });
  },
});

export const newPhotoId = () => randomUUID();

// ------------------------------------------------------------------------------ viewing

import { createHmac, timingSafeEqual } from "node:crypto";
import { scopeOf } from "./auth";
import { withDb } from "./db";

export const VIEW_LINK_MINUTES = 5;

function sign(parts: string): string {
  return createHmac("sha256", key()).update(`view:${parts}`).digest("base64url");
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
    db.idPhoto.findMany({ where: { guestId, deletedAt: null }, select: { id: true, slot: true, mime: true }, orderBy: { slot: "asc" } }),
  );
  return rows;
}

/** A link that opens one photo for this person only, for a few minutes. */
export async function viewLink(actor: Actor, photoId: string, now = new Date()): Promise<{ url: string; expiresAt: string }> {
  const hotel = viewer(actor);
  const found = await withDb(scopeOf(actor), (db) => db.idPhoto.findUnique({ where: { id: photoId }, select: { id: true, deletedAt: true } }), { retry: true });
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
    const photo = await db.idPhoto.findUnique({ where: { id: photoId } });
    if (!photo || photo.deletedAt) throw new AppError("That photo is not available.");
    const bytes = decrypt(await photoStore().get(photo.storagePath));
    await recordAudit(db, { actorId: actor.userId, hotelId: hotel.id, action: "id_photo.view", entityType: "guest", entityId: photo.guestId, after: { fileId: photoId, at: now.toISOString() } });
    return { mime: photo.mime, bytes };
  });
}
