"use client";

import { SHOW_OFFLINE } from "@/shared/features";
import { Store } from "./store";
import { getUser, localDb, markOnline, unlocked, wipeUser } from "./vault";
import { checkStorage } from "./storage";
import type { Snapshot } from "@/shared/offline";

/** Even when the hotel's data version has not moved, the whole snapshot is downloaded after this long. It covers what the version does not see (the plans, the retention setting). */
export const FULL_REFRESH_MS = 30 * 60_000;

/**
 * Brings the device's copy of the hotel's data up to date. False when it could not.
 *
 * First it asks the server for the hotel's data version, which is one small read. If that is the version the device already
 * has, and the copy is not old, nothing is downloaded. `force` skips the question, as the Refresh button does.
 */
export async function refreshLocalData({ force = false }: { force?: boolean } = {}): Promise<boolean> {
  const who = unlocked();
  if (!who || !navigator.onLine) return false;
  try {
    const user = await getUser(who.userId);
    if (!user) return false;
    const headers = { "x-device-id": user.deviceId };
    if (!force) {
      const store = new Store(localDb());
      const [have, syncedAt] = await Promise.all([store.meta<number | null>("dataVersion"), store.meta<string>("syncedAt")]);
      const fresh = syncedAt !== undefined && Date.now() - Date.parse(syncedAt) < FULL_REFRESH_MS;
      if (typeof have === "number" && fresh) {
        const asked = await fetch("/api/offline/version", { cache: "no-store", headers });
        if (asked.ok && ((await asked.json()) as { version?: number }).version === have) {
          // Nothing changed: the copy is as current as it ever was.
          await localDb().meta.put({ key: "syncedAt", value: new Date().toISOString() });
          await markOnline(who.userId);
          return true;
        }
        // A changed number, or no answer: download the snapshot below.
      }
    }
    const reply = await fetch("/api/offline/snapshot", { cache: "no-store", headers });
    if (!reply.ok) {
      // The owner removed this device: its data goes, at the first connection.
      const problem = (await reply.json().catch(() => null)) as { code?: string } | null;
      if (reply.status === 403 && problem?.code === "device_removed") await wipeUser(who.userId);
      return false;
    }
    const snapshot = (await reply.json()) as Snapshot;
    await new Store(localDb()).applySnapshot(snapshot);
    await markOnline(who.userId, snapshot.offlineDays);
    // With offline mode on the service worker keeps the front desk page, and this fetch makes it keep the newest one.
    if (SHOW_OFFLINE) await fetch("/desk");
    await checkStorage();
    return true;
  } catch {
    return false; // offline or busy: the copy already on the device is used
  }
}
