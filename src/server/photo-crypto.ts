import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { env } from "./env";

/** The key that encrypts photos before they leave the server: 32 random bytes, base64. Kept apart from the database. */
export function photoKey(): Buffer {
  const raw = Buffer.from(env("PHOTO_ENCRYPTION_KEY"), "base64");
  if (raw.length !== 32) throw new Error("PHOTO_ENCRYPTION_KEY must be 32 bytes, base64 encoded.");
  return raw;
}

export function encrypt(plain: Uint8Array): Uint8Array {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", photoKey(), iv);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]);
}

export function decrypt(sealed: Uint8Array): Uint8Array {
  const buf = Buffer.from(sealed);
  const decipher = createDecipheriv("aes-256-gcm", photoKey(), buf.subarray(0, 12));
  decipher.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]);
}

/** A secret kept in the database as text, such as a hotel's Google token. Only this server can read it back. */
export const sealText = (plain: string): string => Buffer.from(encrypt(Buffer.from(plain, "utf8"))).toString("base64");
export const openText = (sealed: string): string => Buffer.from(decrypt(Buffer.from(sealed, "base64"))).toString("utf8");
