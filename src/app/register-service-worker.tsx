"use client";

import { useEffect } from "react";

/** Saves the app's files on the device. Off in development, where it would keep old pages. */
export function RegisterServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {
        // The app works without it. It only cannot open offline.
      });
    }
  }, []);
  return null;
}
