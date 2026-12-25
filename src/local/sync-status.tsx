"use client";

import { liveQuery } from "dexie";
import Link from "next/link";
import { useEffect, useState } from "react";
import { localDb } from "./vault";

export interface SyncView {
  waiting: number;
  refused: number;
  lastSyncAt: string | null;
  error: string | null;
  clockSkewSeconds: number;
}

/** What every logged-in screen shows: online or offline, changes waiting, and the last sync. */
export function useSyncView(): { view: SyncView | null; online: boolean } {
  const [view, setView] = useState<SyncView | null>(null);
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    const db = localDb();
    const sub = liveQuery(async (): Promise<SyncView> => ({
      waiting: await db.outbox.count(),
      refused: await db.refused.count(),
      lastSyncAt: ((await db.meta.get("lastSyncAt"))?.value as string | undefined) ?? null,
      error: ((await db.meta.get("syncError"))?.value as string | null | undefined) ?? null,
      clockSkewSeconds: ((await db.meta.get("clockSkewSeconds"))?.value as number | undefined) ?? 0,
    })).subscribe({ next: setView, error: () => setView(null) });
    return () => {
      sub.unsubscribe();
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return { view, online };
}

export function SyncStatus() {
  const { view, online } = useSyncView();
  const last = view?.lastSyncAt ? new Date(view.lastSyncAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "not yet";
  return (
    <div className={`sync-status ${online ? "online" : "offline"}`} role="status" aria-label="Connection and sync">
      <strong data-testid="sync-connection">{online ? "Online" : "Offline"}</strong>
      <span data-testid="sync-waiting">{view?.waiting ?? 0} waiting</span>
      <span>Synced {last}</span>
      {view && view.refused > 0 && <Link href="/desk#needs-attention">{view.refused} to check</Link>}
    </div>
  );
}
