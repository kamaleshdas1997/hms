"use client";

import { Store } from "./store";
import { getUser, localDb, markOnline, unlocked, wipeUser } from "./vault";
import { checkStorage } from "./storage";
import type { Snapshot } from "@/shared/offline";

/** Downloads the hotel's working data into the device's database. False when it could not. */
export async function refreshLocalData(): Promise<boolean> {
  const who = unlocked();
  if (!who || !navigator.onLine) return false;
  try {
    const user = await getUser(who.userId);
    if (!user) return false;
    const reply = await fetch("/api/offline/snapshot", { cache: "no-store", headers: { "x-device-id": user.deviceId } });
    if (!reply.ok) {
      // The owner removed this device: its data goes, at the first connection.
      const problem = (await reply.json().catch(() => null)) as { code?: string } | null;
      if (reply.status === 403 && problem?.code === "device_removed") await wipeUser(who.userId);
      return false;
    }
    const snapshot = (await reply.json()) as Snapshot;
    await new Store(localDb()).applySnapshot(snapshot);
    await markOnline(who.userId, snapshot.offlineDays);
    await fetch("/desk"); // the service worker keeps this page
    await checkStorage();
    return true;
  } catch {
    return false; // offline or busy: the copy already on the device is used
  }
}
