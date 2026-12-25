import "fake-indexeddb/auto";
import Dexie from "dexie";
import { beforeEach, describe, expect, it } from "vitest";
import { Store } from "@/local/store";
import {
  AccessExpiredError, LOCK_MINUTES, LockedOutError, MAX_WRONG_TRIES, WrongPinError, dataDbName, getUser, localDb, lock,
  markOnline, registerThisDevice, setPending, setPin, unlock, unlocked, useRegistryNamed, wipeUser,
} from "@/local/vault";
import type { Snapshot } from "@/shared/offline";

let n = 0;
const T0 = new Date("2027-03-10T06:00:00Z");
const ITER = 1000; // fast for tests; the app uses 310,000
const who = () => ({ userId: `user-${n}`, name: "Asha", hotelId: "h1" });
const snapshot = (): Snapshot => ({
  takenAt: T0.toISOString(), hotel: { id: "h1", name: "Secret Hotel", timeZone: "Asia/Kolkata" },
  user: { id: "u", name: "Asha", role: "owner" }, permissions: [], roomTypes: [], rooms: [{ id: "r1", hotelId: "h1", updatedAt: "x", number: "101" }],
  bookings: [], guests: [], payments: [], roomStatus: [], bills: [], creditNotes: [], prices: [], gstBrackets: [], settings: [],
});
const okFetch = ((_u: unknown, init?: RequestInit) => {
  const body = JSON.parse(String(init?.body));
  return Promise.resolve(Response.json({ registered: true, offlineDays: 7, echo: body.name }));
}) as typeof fetch;

async function setUp(pin = "246810") {
  const registered = await registerThisDevice(who(), okFetch, "Test phone");
  if ("error" in registered) throw new Error(registered.message);
  await markOnline(who().userId, 7, T0); // the test's own clock
  await setPin(who().userId, pin, ITER);
  await new Store(localDb(), () => T0).applySnapshot(snapshot());
  lock();
}

beforeEach(() => {
  n++;
  useRegistryNamed(`vault-${n}`);
  lock();
});

describe("setting up a device", () => {
  it("registers the same device again when the page was reloaded in the middle, so no second device is left behind", async () => {
    const store = new Map<string, string>();
    const real = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), ...{} },
    });
    try {
      const seen: string[] = [];
      const record = ((_u: unknown, init?: RequestInit) => {
        seen.push(JSON.parse(String(init?.body)).deviceId);
        return Promise.resolve(Response.json({ registered: true, offlineDays: 7 }));
      }) as typeof fetch;
      // The first try never finishes on the device: the page was reloaded after the server had the device.
      await registerThisDevice(who(), ((u: unknown, init?: RequestInit) => { record(u as never, init); return Promise.reject(new TypeError("page closed")); }) as never);
      useRegistryNamed(`vault-reload-${n}`);
      const second = await registerThisDevice(who(), record);
      expect(seen).toHaveLength(2);
      expect(seen[1]).toBe(seen[0]);
      expect("user" in second && second.user.deviceId).toBe(seen[0]);
      expect([...store.keys()]).toEqual([]); // nothing left once registered
    } finally {
      if (real) Object.defineProperty(globalThis, "localStorage", real);
      else delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });

  it("registers once, keeps the device id and secret, and needs the internet to do it", async () => {
    const first = await registerThisDevice(who(), okFetch, "Test phone");
    expect("user" in first && first.user.offlineDays).toBe(7);
    const again = await registerThisDevice(who(), (() => { throw new Error("must not call"); }) as never);
    expect("user" in again && again.user.deviceId).toBe("user" in first ? first.user.deviceId : "");
    useRegistryNamed(`vault-offline-${n}`);
    const offline = await registerThisDevice(who(), (() => Promise.reject(new TypeError("down"))) as never);
    expect(offline).toMatchObject({ error: "offline" });
    const removed = await registerThisDevice(who(), (async () => Response.json({ error: "Removed.", code: "device_removed" }, { status: 403 })) as never);
    expect(removed).toMatchObject({ error: "removed", message: "Removed." });
  });

  it("asks for a 6 digit PIN, and opens the data with it", async () => {
    await registerThisDevice(who(), okFetch);
    await expect(setPin(who().userId, "12", ITER)).rejects.toThrow("6 digits");
    await setPin(who().userId, "246810", ITER);
    expect(unlocked()?.userId).toBe(who().userId);
    lock();
    expect(() => localDb()).toThrow("locked");
  });
});

describe("switching hotels", () => {
  it("holds one hotel at a time, and refuses to drop changes still waiting for the other", async () => {
    await setUp();
    await setPending(who().userId, 2);
    const other = { ...who(), hotelId: "h2" };
    const refused = await registerThisDevice(other, okFetch);
    expect(refused).toMatchObject({ error: "refused", message: expect.stringContaining("2 changes for the other hotel") });
    expect((await getUser(who().userId))?.hotelId).toBe("h1"); // still the first hotel's data
    await setPending(who().userId, 0);
    const moved = await registerThisDevice(other, okFetch); // needs the internet: it registers anew
    expect("user" in moved && moved.user.hotelId).toBe("h2");
    expect(await Dexie.exists(dataDbName(who().userId))).toBe(false); // the first hotel's data is gone
  });
});

describe("unlocking with the PIN", () => {
  it("opens the data with the right PIN, and keeps it closed with a wrong one", async () => {
    await setUp();
    await expect(unlock(who().userId, "000000", T0)).rejects.toBeInstanceOf(WrongPinError);
    expect(unlocked()).toBeNull();
    await unlock(who().userId, "246810", T0);
    expect((await new Store(localDb(), () => T0).list("rooms"))[0]).toMatchObject({ number: "101" });
  });

  it("allows 5 wrong tries, then locks for 15 minutes, even for the right PIN", async () => {
    await setUp();
    const tries: string[] = [];
    for (let i = 1; i <= MAX_WRONG_TRIES; i++) {
      await unlock(who().userId, "111111", T0).catch((e: WrongPinError) => tries.push(e.message));
    }
    expect(tries[0]).toContain("4 tries left");
    expect(tries.at(-1)).toContain(`Locked for ${LOCK_MINUTES} minutes`);
    await expect(unlock(who().userId, "246810", T0)).rejects.toBeInstanceOf(LockedOutError);
    const later = new Date(T0.getTime() + (LOCK_MINUTES * 60 + 1) * 1000);
    await unlock(who().userId, "246810", later);
    expect(unlocked()).not.toBeNull();
  });

  it("counts wrong tries across closing the app, and a right PIN clears the count", async () => {
    await setUp();
    await unlock(who().userId, "111111", T0).catch(() => {});
    await unlock(who().userId, "111111", T0).catch(() => {});
    expect((await getUser(who().userId))?.wrongTries).toBe(2);
    await unlock(who().userId, "246810", T0);
    expect((await getUser(who().userId))?.wrongTries).toBe(0);
  });

  it("keeps each person's data apart, with their own PIN", async () => {
    await setUp();
    const other = { userId: `other-${n}`, name: "Ravi", hotelId: "h1" };
    await registerThisDevice(other, okFetch);
    await markOnline(other.userId, 7, T0);
    await setPin(other.userId, "135790", ITER);
    expect(await new Store(localDb(), () => T0).list("rooms")).toEqual([]); // not Asha's data
    lock();
    await expect(unlock(who().userId, "135790", T0)).rejects.toBeInstanceOf(WrongPinError);
  });
});

describe("offline access ends", () => {
  it("after 7 days without a sync, and starts again after a sync", async () => {
    await setUp();
    await markOnline(who().userId, 7, T0);
    const day = 86_400_000;
    await unlock(who().userId, "246810", new Date(T0.getTime() + 7 * day - 1000));
    lock();
    const late = new Date(T0.getTime() + 7 * day + 1000);
    await expect(unlock(who().userId, "246810", late)).rejects.toBeInstanceOf(AccessExpiredError);
    await markOnline(who().userId, 7, late);
    await unlock(who().userId, "246810", late);
    expect(unlocked()).not.toBeNull();
  });

  it("can be set to another number of days by the server", async () => {
    await setUp();
    await markOnline(who().userId, 2, T0);
    await expect(unlock(who().userId, "246810", new Date(T0.getTime() + 3 * 86_400_000))).rejects.toBeInstanceOf(AccessExpiredError);
  });
});

describe("clearing a device", () => {
  it("deletes the person's data and keys, so nothing is left to unlock", async () => {
    await setUp();
    await wipeUser(who().userId);
    expect(await getUser(who().userId)).toBeUndefined();
    expect(await Dexie.exists(dataDbName(who().userId))).toBe(false);
    await expect(unlock(who().userId, "246810", T0)).rejects.toThrow("No PIN");
  });
});
