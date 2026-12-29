"use client";

import { useEffect, useState, type ReactNode } from "react";
import { startSync } from "./runner";
import { refreshLocalData } from "./prime";
import { SyncStatus } from "./sync-status";
import { useOffline, type Who } from "./use-offline";
import { unlocked } from "./vault";
import { AuthPage, Button, Notice } from "@/components/ui";
import { SHOW_OFFLINE } from "@/shared/features";

/** The PIN forms. Used on every logged-in page (with `who`) and on the front desk page (without). */
export function PinPanel({ who, children }: { who?: Who; children?: ReactNode }) {
  const offline = useOffline(who);
  const [pin, setPin] = useState("");
  const [again, setAgain] = useState("");
  const userId = offline.user?.userId;

  // While unlocked: keep a copy of the hotel's data and send the device's changes.
  const open = unlocked();
  useEffect(() => {
    if (offline.phase !== "unlocked" || !open) return;
    void refreshLocalData();
    return startSync(open.userId);
  }, [offline.phase, open]);

  if (offline.phase === "unlocked") return <>{children}</>;
  if (offline.phase === "loading") return null;
  // OFFLINE MODE IS OFF: the PIN forms are not shown. The device opens by itself (use-offline.ts). The forms only appear
  // for someone whose changes are still waiting behind a PIN they set earlier.
  if (!SHOW_OFFLINE && (offline.phase === "needs-pin" || (offline.phase === "locked" && !(offline.user?.pin && !offline.user.plainKey && offline.user.pending > 0)))) return null;

  const message = offline.message && (
    <Notice role="alert" data-testid="pin-message">
      {offline.message}
    </Notice>
  );
  const form = (onSubmit: () => void, fields: ReactNode, label: string) => (
    <form
      className="pin-form"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
        setPin("");
        setAgain("");
      }}
    >
      {fields}
      <Button type="submit">{label}</Button>
    </form>
  );
  const pinField = (label: string, value: string, set: (v: string) => void) => (
    <label>
      {label}
      <input
        type="password" inputMode="numeric" autoComplete="off" pattern="\d{6}" maxLength={6}
        value={value} onChange={(e) => set(e.target.value)}
      />
    </label>
  );

  const wrap = (node: ReactNode) =>
    who ? node : <AuthPage><h1>Front desk</h1>{node}</AuthPage>;
  return wrap(
    <section className="pin-panel" aria-label="Offline access">
      {offline.phase === "removed" && <p role="alert">The hotel owner removed this device. Its data was cleared.</p>}
      {offline.phase === "needs-internet" && (
        <p>To use this device offline, log in once with the internet on. Then set a PIN.</p>
      )}
      {offline.phase === "needs-pin" &&
        form(
          () => void offline.createPin(pin, again),
          <>
            <p>
              <strong>Set a PIN for offline use.</strong> It protects the hotel&apos;s data kept on this device. If you forget it,
              log in online again: anything not yet synced on this device is lost.
            </p>
            {pinField("New PIN (6 digits)", pin, setPin)}
            {pinField("Repeat PIN", again, setAgain)}
          </>,
          "Save PIN",
        )}
      {offline.phase === "locked" && (
        <>
          {!offline.user && offline.users.length > 1 && (
            <p>
              Who is working?{" "}
              {offline.users.map((u) => (
                <Button variant="secondary" key={u.userId} type="button" onClick={() => offline.choose(u.userId)}>
                  {u.name}
                </Button>
              ))}
            </p>
          )}
          {!offline.user && offline.users.length === 0 && <p>This device has no hotel data yet. Log in once with the internet on.</p>}
          {offline.user &&
            form(
              () => void offline.unlock(pin),
              <>
                <p>
                  <strong>{offline.user.name}</strong>: enter your PIN to open the data on this device.
                </p>
                {pinField("PIN", pin, setPin)}
              </>,
              "Unlock",
            )}
        </>
      )}
      {offline.phase === "expired" && (
        <p role="alert">
          This device has not synced for {offline.user?.offlineDays} days, so offline access has ended. Log in with the internet on.
          {userId && <Button variant="secondary" type="button" onClick={() => void offline.forget()}>Clear this device</Button>}
        </p>
      )}
      {message}
    </section>,
  );
}

/** The bar under the header on logged-in pages: PIN forms, then sync status and a Lock button. */
export function OfflineAccess({ who }: { who: Who }) {
  return (
    <PinPanel who={who}>
      {SHOW_OFFLINE && <SyncStatus />}
    </PinPanel>
  );
}
