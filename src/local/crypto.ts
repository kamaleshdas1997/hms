import { gcm } from "@noble/ciphers/aes.js";

/**
 * Encryption for what the device keeps.
 *
 * The data is sealed with AES-256-GCM using a synchronous library, because the browser's own
 * (asynchronous) crypto cannot run inside a database transaction: the transaction would close
 * first. The PIN is turned into a key with the browser's PBKDF2, outside any transaction.
 */
export const PIN_ITERATIONS = 310_000;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function toBase64(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
}
export function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const raw = atob(text);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

export const randomBytes = (n: number): Uint8Array<ArrayBuffer> => crypto.getRandomValues(new Uint8Array(new ArrayBuffer(n)));

/** The key that seals the device's data. It is kept only locked by the PIN, and in memory while unlocked. */
export const newDataKey = (): Uint8Array => randomBytes(32);

export function seal(key: Uint8Array, bytes: Uint8Array): string {
  const iv = randomBytes(12);
  const sealed = gcm(key, iv).encrypt(bytes);
  const out = new Uint8Array(iv.length + sealed.length);
  out.set(iv);
  out.set(sealed, iv.length);
  return toBase64(out);
}

/** Throws if the key is wrong or the data was changed. */
export function open(key: Uint8Array, text: string): Uint8Array {
  const bytes = fromBase64(text);
  return gcm(key, bytes.slice(0, 12)).decrypt(bytes.slice(12));
}

export const sealJson = (key: Uint8Array, value: unknown) => seal(key, encoder.encode(JSON.stringify(value)));
export const openJson = <T>(key: Uint8Array, text: string): T => JSON.parse(decoder.decode(open(key, text))) as T;

/** A key made from the PIN. Slow on purpose, so that guessing PINs from a copy of the data is slow. */
export async function keyFromPin(pin: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<Uint8Array> {
  const material = await crypto.subtle.importKey("raw", encoder.encode(pin), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations, hash: "SHA-256" }, material, 256));
}

/** The data key, locked with the PIN's key, to be kept next to the data. */
export const wrapDataKey = (dataKey: Uint8Array, pinKey: Uint8Array): string => seal(pinKey, dataKey);
export const unwrapDataKey = (wrapped: string, pinKey: Uint8Array): Uint8Array => open(pinKey, wrapped);
