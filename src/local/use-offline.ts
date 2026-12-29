"use client";

import { SHOW_OFFLINE } from "@/shared/features";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import {
  AccessExpiredError, LockedOutError, PIN_PATTERN, PIN_HELP, WrongPinError, getUser, isExpired, listUsers,
  lock, openWithoutPin, registerThisDevice, setPin, subscribeVault, unlock, unlocked, vaultVersion, wipeUser, type VaultUser,
} from "./vault";

export type Phase =
  | "loading"
  | "needs-internet" // never set up here, and offline
  | "needs-pin" // set up, no PIN yet
  | "locked"
  | "unlocked"
  | "expired" // too long without a sync
  | "removed"; // the owner removed this device

export interface Who {
  userId: string;
  name: string;
  hotelId: string;
}

/**
 * Where offline access stands for the person. With `who` (a logged-in page) the device is registered
 * at once. Without it (the front desk page, which can open offline) people are chosen from those
 * already set up on this device.
 */
export function useOffline(who?: Who) {
  const version = useSyncExternalStore(subscribeVault, vaultVersion, () => 0);
  const [users, setUsers] = useState<VaultUser[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [removed, setRemoved] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      if (who && navigator.onLine) {
        const result = await registerThisDevice(who);
        if ("error" in result && live) {
          setMessage(result.message);
          if (result.error === "removed") setRemoved(true);
        }
      }
      const all = await listUsers();
      if (live) setUsers(all);
    })();
    return () => {
      live = false;
    };
  }, [who?.userId, who?.hotelId, version]); // eslint-disable-line react-hooks/exhaustive-deps

  const open = unlocked();
  const userId = who?.userId ?? picked ?? (users?.length === 1 ? users[0]!.userId : null);
  const user = users?.find((u) => u.userId === userId) ?? null;
  const [now] = useState(() => new Date());

  let phase: Phase = "loading";
  if (removed) phase = "removed";
  else if (open && (!userId || open.userId === userId)) phase = "unlocked";
  else if (users) {
    if (!user) phase = users.length || !who ? "locked" : "needs-internet";
    else if (!user.pin) phase = "needs-pin";
    else if (isExpired(user, now)) phase = "expired";
    else phase = "locked";
  }

  // OFFLINE MODE IS OFF: no PIN. Once the device is set up for the person, its data opens by itself.
  // (With offline mode on, the PIN forms in offline-access.tsx are used instead.)
  const needsPinStep = phase === "needs-pin" || phase === "locked";
  useEffect(() => {
    if (SHOW_OFFLINE || !needsPinStep || !userId || !user) return;
    void openWithoutPin(userId);
  }, [needsPinStep, userId, user]);

  // Offline access also ends while the page is open.
  useEffect(() => {
    if (phase !== "unlocked" || !open) return;
    const timer = setInterval(async () => {
      const current = await getUser(open.userId);
      if (current && isExpired(current)) lock();
    }, 60_000);
    return () => clearInterval(timer);
  }, [phase, open]);

  const run = useCallback(async (action: () => Promise<void>) => {
    setMessage(null);
    try {
      await action();
    } catch (error) {
      if (error instanceof WrongPinError || error instanceof LockedOutError || error instanceof AccessExpiredError || error instanceof Error) {
        setMessage(error.message);
      }
    }
  }, []);

  return {
    phase, users: users ?? [], user, message,
    choose: setPicked,
    createPin: (pin: string, again: string) =>
      run(async () => {
        if (!PIN_PATTERN.test(pin)) throw new Error(PIN_HELP);
        if (pin !== again) throw new Error("The two PINs are not the same.");
        await setPin(userId!, pin);
      }),
    unlock: (pin: string) => run(() => unlock(userId!, pin)),
    lock,
    forget: async () => {
      if (userId) await wipeUser(userId);
    },
  };
}
