"use client";

import { useEffect } from "react";
import { SHOW_OFFLINE } from "@/shared/features";

/**
 * Saves the app's files on the device. Off in development, where it would keep old pages.
 *
 * OFFLINE MODE IS OFF: nothing is saved, and a service worker left by an earlier version is removed together with what
 * it kept, so that no old page is served. Switch offline mode on (src/shared/features.ts) to register it again.
 */
export function RegisterServiceWorker() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    if (SHOW_OFFLINE) {
      if (process.env.NODE_ENV === "production") {
        navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {
          // The app works without it. It only cannot open offline.
        });
      }
      return;
    }
    void navigator.serviceWorker.getRegistrations().then((all) => all.forEach((r) => void r.unregister())).catch(() => {});
    void caches?.keys().then((names) => names.filter((n) => n.startsWith("hms-")).forEach((n) => void caches.delete(n))).catch(() => {});
  }, []);
  return null;
}
