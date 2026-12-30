import type { LocalDb } from "./db";
import { PHOTO_QUALITY, PHOTO_SIDE } from "@/shared/id-photos";
import { newId } from "./ids";

/**
 * Shrinks a picture taken with the phone camera to something light enough to send: WebP where the browser can make one
 * (Safari cannot, and gets JPEG). Drawing it again also drops the location the camera wrote into it. The server checks and
 * cleans it again, and stores it as WebP.
 */
export async function shrinkPhoto(file: Blob): Promise<Uint8Array> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, PHOTO_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const quality = PHOTO_QUALITY / 100;
  let blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/webp", quality));
  // A browser that cannot make WebP answers with a PNG, which is much larger: use JPEG then.
  if (!blob || blob.type !== "image/webp") blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", quality));
  if (!blob) throw new Error("The photo could not be read.");
  return new Uint8Array(await blob.arrayBuffer());
}

const toBase64 = (bytes: Uint8Array) => {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
};

/**
 * Keeps a photo on the device, sealed with the rest of the local data, until the next sync sends it. It lives only
 * in the waiting change, so it is gone from the device once the server has it.
 */
export async function queueIdPhoto(db: LocalDb, guestId: string, bytes: Uint8Array): Promise<void> {
  await db.outbox.add({
    changeId: newId(), table: "idPhotos", recordId: newId(), op: "put",
    record: { guestId, data: toBase64(bytes), consent: true }, createdAt: new Date().toISOString(),
  });
}

/**
 * Keeps a booking's signature on the device, sealed with the rest of the local data, until the next sync sends it. Like a
 * photo, it lives only in the waiting change and is gone from the device once the server has it.
 */
export async function queueSignature(db: LocalDb, bookingId: string, bytes: Uint8Array): Promise<void> {
  const now = new Date().toISOString();
  await db.outbox.add({
    changeId: newId(), table: "signatures", recordId: newId(), op: "put",
    record: { bookingId, data: toBase64(bytes), consent: true, signedAt: now }, createdAt: now,
  });
}

/** How many photos of a guest are waiting to be sent. */
export async function pendingPhotos(db: LocalDb, guestId: string): Promise<number> {
  const waiting = await db.outbox.where("table").equals("idPhotos").toArray();
  return waiting.filter((w) => (w.record as { guestId?: string }).guestId === guestId).length;
}
