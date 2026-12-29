import Dexie, { type EntityTable } from "dexie";
import { PIN_ITERATIONS, fromBase64, keyFromPin, newDataKey, randomBytes, toBase64, unwrapDataKey, wrapDataKey } from "./crypto";
import { LocalDb } from "./db";
import { newId } from "./ids";

/** A person who may work offline on this device. Kept in the clear: nothing here is private data. */
export interface VaultUser {
  userId: string;
  name: string;
  hotelId: string;
  deviceId: string;
  /** Proves the device to the server without a login. See src/server/devices.ts. */
  deviceSecret: string;
  /** The data key, locked with the PIN. Absent until the person sets a PIN. */
  pin?: { salt: string; iterations: number; wrapped: string };
  /**
   * OFFLINE MODE IS OFF: without a PIN the data key is kept as it is, so the device opens by itself. The data on the
   * device is then not protected by a PIN. Turn offline mode on (src/shared/features.ts) to use PINs again.
   */
  plainKey?: string;
  wrongTries: number;
  lockedUntil: string | null;
  lastOnlineAt: string | null;
  offlineDays: number;
  /** Changes waiting to sync, kept here so that logging out can warn without the PIN. */
  pending: number;
}

export const MAX_WRONG_TRIES = 5;
export const LOCK_MINUTES = 15;
export const PIN_PATTERN = /^\d{6}$/;
export const PIN_HELP = "Use 6 digits.";

export class WrongPinError extends Error {
  constructor(readonly triesLeft: number) {
    super(triesLeft > 0 ? `Wrong PIN. ${triesLeft} ${triesLeft === 1 ? "try" : "tries"} left.` : `Wrong PIN. Locked for ${LOCK_MINUTES} minutes.`);
  }
}
export class LockedOutError extends Error {
  constructor(readonly until: Date) {
    super(`Too many wrong PINs. Try again at ${until.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.`);
  }
}
export class AccessExpiredError extends Error {
  constructor(days: number) {
    super(`This device has not synced for ${days} days, so offline access has ended. Log in with the internet on.`);
  }
}

class Registry extends Dexie {
  users!: EntityTable<VaultUser, "userId">;
  constructor(name: string) {
    super(name);
    this.version(1).stores({ users: "userId" });
  }
}

let registry: Registry | undefined;
const reg = () => (registry ??= new Registry("hms-vault"));
/** For tests: use a registry of their own. */
export function useRegistryNamed(name: string): void {
  registry?.close();
  registry = new Registry(name);
}

export const dataDbName = (userId: string) => `hms-local-${userId}`;

// --- who is unlocked -------------------------------------------------------------------------
let open: { userId: string; db: LocalDb } | null = null; // `open` below is the unlocked database
let version = 0;
const listeners = new Set<() => void>();
const changed = () => {
  version++;
  listeners.forEach((l) => l());
};
export const subscribeVault = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));
export const vaultVersion = () => version;

/** The unlocked person and their database, or null. */
export const unlocked = () => open;

/** What screens use to read and save. It throws if nobody has unlocked the device. */
export function localDb(): LocalDb {
  if (!open) throw new Error("The device is locked. Enter the PIN first.");
  return open.db;
}

export function lock(): void {
  open?.db.close();
  open = null;
  changed();
}

// --- people on this device -------------------------------------------------------------------
export const listUsers = () => reg().users.toArray();
export const getUser = (userId: string) => reg().users.get(userId);

export function isExpired(user: VaultUser, now = new Date()): boolean {
  if (!user.lastOnlineAt) return false; // never synced: nothing old to protect, and it needs the internet anyway
  return now.getTime() - new Date(user.lastOnlineAt).getTime() > user.offlineDays * 86_400_000;
}

const registering = new Map<string, ReturnType<typeof register>>();

/** Registers this device for the logged-in person, once, while online. Calls at the same time share one. */
export function registerThisDevice(
  who: { userId: string; name: string; hotelId: string },
  send: typeof fetch = fetch,
  deviceName?: string,
) {
  const key = who.userId;
  let running = registering.get(key);
  if (!running) {
    // Across tabs too: the second tab waits, then finds the device the first one registered.
    const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
    const work = () => register(who, send, deviceName);
    running = (locks ? locks.request(`hms-register-${key}`, work) : work()).finally(() => registering.delete(key));
    registering.set(key, running);
  }
  return running;
}

async function register(
  who: { userId: string; name: string; hotelId: string },
  send: typeof fetch = fetch,
  deviceName = typeof navigator === "undefined" ? "Browser" : navigator.userAgent.slice(0, 80),
): Promise<{ user: VaultUser } | { error: "offline" | "removed" | "refused"; message: string }> {
  const known = await getUser(who.userId);
  if (known && known.hotelId === who.hotelId) return { user: known };
  if (known) {
    // The login now works in another hotel. This device holds one hotel at a time, and never
    // drops changes that are still waiting for the hotel it has.
    if (known.pending > 0) {
      return {
        error: "refused",
        message: `${known.pending} ${known.pending === 1 ? "change" : "changes"} for the other hotel have not synced yet. Switch back to that hotel and wait until nothing is waiting, then switch.`,
      };
    }
    await wipeUser(who.userId);
  }
  // The id and secret are kept before asking the server, so a page reloaded in the middle registers the same device again
  // (the server then knows it) instead of leaving a second, unused device behind with a bill series of its own.
  const pendingKey = `hms-device-${who.userId}-${who.hotelId}`;
  const stored = readPending(pendingKey);
  const deviceId = stored?.deviceId ?? newId();
  const deviceSecret = stored?.deviceSecret ?? toBase64(randomBytes(24));
  if (!stored) writePending(pendingKey, { deviceId, deviceSecret });
  let reply: Response;
  try {
    reply = await send("/api/offline/device", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deviceId, name: deviceName, secret: deviceSecret }),
    });
  } catch {
    return { error: "offline", message: "Log in with the internet on to set this device up for offline use." };
  }
  const body = (await reply.json().catch(() => ({}))) as { error?: string; code?: string; offlineDays?: number };
  if (!reply.ok) {
    if (body.code === "device_removed") writePending(pendingKey, null);
    return { error: body.code === "device_removed" ? "removed" : "refused", message: body.error ?? "This device could not be registered." };
  }
  const user: VaultUser = {
    userId: who.userId, name: who.name, hotelId: who.hotelId, deviceId, deviceSecret,
    wrongTries: 0, lockedUntil: null, lastOnlineAt: new Date().toISOString(), offlineDays: body.offlineDays ?? 7, pending: 0,
  };
  await reg().users.put(user);
  writePending(pendingKey, null);
  changed();
  return { user };
}

function readPending(key: string): { deviceId: string; deviceSecret: string } | null {
  try {
    const found = JSON.parse(globalThis.localStorage?.getItem(key) ?? "null") as { deviceId?: string; deviceSecret?: string } | null;
    return found?.deviceId && found.deviceSecret ? { deviceId: found.deviceId, deviceSecret: found.deviceSecret } : null;
  } catch {
    return null;
  }
}
function writePending(key: string, value: { deviceId: string; deviceSecret: string } | null): void {
  try {
    if (value) globalThis.localStorage?.setItem(key, JSON.stringify(value));
    else globalThis.localStorage?.removeItem(key);
  } catch {
    // Without storage the device simply gets a fresh id each time, as before.
  }
}

/** Sets or replaces the PIN. Replacing needs the internet and loses nothing only if the old data is unlocked. */
export async function setPin(userId: string, pin: string, iterations = PIN_ITERATIONS): Promise<void> {
  if (!PIN_PATTERN.test(pin)) throw new Error(PIN_HELP);
  const user = await getUser(userId);
  if (!user) throw new Error("This device is not set up for you yet.");
  if (user.pin && !open) throw new Error("Unlock with the old PIN first.");
  const salt = randomBytes(16);
  const dataKey = open?.userId === userId ? currentKey : newDataKey();
  const wrapped = wrapDataKey(dataKey, await keyFromPin(pin, salt, iterations));
  await reg().users.put({ ...user, pin: { salt: toBase64(salt), iterations, wrapped }, wrongTries: 0, lockedUntil: null });
  if (open?.userId !== userId) await openFor(userId, dataKey);
}

let currentKey: Uint8Array = new Uint8Array();
async function openFor(userId: string, key: Uint8Array) {
  open?.db.close();
  currentKey = key;
  const db = new LocalDb(dataDbName(userId), key);
  await db.open();
  open = { userId, db };
  changed();
}

/**
 * Opens the person's data without a PIN, for when offline mode is off. The first time, a data key is made and kept
 * beside the person's record. Someone who already set a PIN keeps it until nothing is waiting to sync: then their data is
 * cleared, so that it can be downloaded again without one. Returns false when the PIN is still needed.
 */
export async function openWithoutPin(userId: string): Promise<boolean> {
  let user = await getUser(userId);
  if (!user) return false;
  if (user.pin && !user.plainKey) {
    if (user.pending > 0) return false; // changes protected by the PIN are still waiting
    await wipeUser(userId);
    return false; // registered again by the next page load
  }
  if (!user.plainKey) {
    user = { ...user, plainKey: toBase64(newDataKey()) };
    await reg().users.put(user);
  }
  await openFor(userId, fromBase64(user.plainKey!));
  return true;
}

/** Opens the person's data with their PIN. Counts wrong tries and locks after too many. */
export async function unlock(userId: string, pin: string, now = new Date()): Promise<void> {
  const user = await getUser(userId);
  if (!user?.pin) throw new Error("No PIN has been set for this person on this device.");
  if (user.lockedUntil && new Date(user.lockedUntil) > now) throw new LockedOutError(new Date(user.lockedUntil));
  if (isExpired(user, now)) throw new AccessExpiredError(user.offlineDays);
  let key: Uint8Array;
  try {
    key = unwrapDataKey(user.pin.wrapped, await keyFromPin(pin, fromBase64(user.pin.salt), user.pin.iterations));
  } catch {
    const tries = user.wrongTries + 1;
    const locked = tries >= MAX_WRONG_TRIES;
    await reg().users.put({
      ...user, wrongTries: locked ? 0 : tries,
      lockedUntil: locked ? new Date(now.getTime() + LOCK_MINUTES * 60_000).toISOString() : null,
    });
    changed();
    throw new WrongPinError(locked ? 0 : MAX_WRONG_TRIES - tries);
  }
  await reg().users.put({ ...user, wrongTries: 0, lockedUntil: null });
  await openFor(userId, key);
}

/** Called whenever the server has been reached: offline access runs from this moment. */
export async function markOnline(userId: string, offlineDays?: number, now = new Date()): Promise<void> {
  const user = await getUser(userId);
  if (!user) return;
  await reg().users.put({ ...user, lastOnlineAt: now.toISOString(), ...(offlineDays ? { offlineDays } : {}) });
  changed();
}

export async function setPending(userId: string, pending: number): Promise<void> {
  const user = await getUser(userId);
  if (user && user.pending !== pending) await reg().users.put({ ...user, pending });
}

/** Removes the person's data and keys from this device. */
export async function wipeUser(userId: string): Promise<void> {
  if (open?.userId === userId) lock();
  await Dexie.delete(dataDbName(userId));
  await reg().users.delete(userId);
  try {
    const storage = globalThis.localStorage;
    for (const key of Object.keys(storage ?? {})) if (key.startsWith(`hms-device-${userId}-`)) storage.removeItem(key);
  } catch {
    // no storage: nothing was kept
  }
  changed();
}
