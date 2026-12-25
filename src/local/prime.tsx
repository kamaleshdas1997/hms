"use client";

import { useEffect } from "react";
import { localDb } from "./db";
import { Store } from "./store";
import { checkStorage } from "./storage";
import type { Snapshot } from "@/shared/offline";

/** Downloads the hotel's working data into the device's database. False when it could not. */
export async function refreshLocalData(): Promise<boolean> {
  if (!navigator.onLine) return false;
  try {
    const reply = await fetch("/api/offline/snapshot", { cache: "no-store" });
    if (!reply.ok) return false;
    await new Store(localDb()).applySnapshot((await reply.json()) as Snapshot);
    await fetch("/desk"); // the service worker keeps this page
    await checkStorage();
    return true;
  } catch {
    return false; // offline or busy: the copy already on the device is used
  }
}

/**
 * Sits in the logged-in pages. While the device is online it keeps a copy of the hotel's
 * working data and the front desk page, so they open without the internet.
 */
export function PrimeOfflineData() {
  useEffect(() => {
    const refresh = () => void refreshLocalData();
    refresh();
    window.addEventListener("online", refresh);
    return () => window.removeEventListener("online", refresh);
  }, []);
  return null;
}
