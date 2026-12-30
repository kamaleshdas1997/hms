"use client";

import { useSyncExternalStore } from "react";

/** The browser's install prompt (Chrome, Edge, Android). It is not in the standard type list. */
interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export type InstallState =
  | { kind: "none" } // already installed
  | { kind: "prompt"; install: () => Promise<void> } // the browser shows its own install box
  | { kind: "ios" } // iPhone and iPad: only "Add to Home Screen" from the Share menu
  | { kind: "manual" }; // the browser gave no prompt (yet): the person uses the browser's own menu

let deferred: InstallPrompt | null = null;
let installed = false;
let snapshot: InstallState = { kind: "none" };
const listeners = new Set<() => void>();

function publish(next: InstallState) {
  snapshot = next;
  listeners.forEach((l) => l());
}

const isStandalone = () =>
  window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

function compute(): InstallState {
  if (installed || isStandalone()) return { kind: "none" };
  if (deferred) return { kind: "prompt", install };
  // Chrome fires no prompt before it judges the app installable (HTTPS, and sometimes a service worker), so the
  // button stays and explains where the browser's own install entry is.
  return isIos() ? { kind: "ios" } : { kind: "manual" };
}

async function install() {
  const event = deferred;
  if (!event) return;
  await event.prompt();
  const { outcome } = await event.userChoice;
  deferred = null; // a prompt can be used once
  if (outcome === "accepted") installed = true;
  publish(compute());
}

let listening = false;
function listen() {
  if (listening || typeof window === "undefined") return;
  listening = true;
  // The browser fires this once, early. It is kept here so a menu opened later still has it.
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferred = event as InstallPrompt;
    publish(compute());
  });
  window.addEventListener("appinstalled", () => {
    installed = true;
    deferred = null;
    publish(compute());
  });
  publish(compute());
}

const subscribe = (onChange: () => void) => {
  listen();
  listeners.add(onChange);
  return () => void listeners.delete(onChange);
};

const NONE: InstallState = { kind: "none" };

/** Whether this device can install the app, and how. */
export function useInstall(): InstallState {
  return useSyncExternalStore(subscribe, () => snapshot, () => NONE);
}
